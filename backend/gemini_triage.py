"""Gemini-powered conversational triage with multi-turn dialogue and guardrails.

Implements Phase 2: AI chatbot that asks follow-up questions, validates against
rule engine (never trusts AI to downgrade severity), falls back to rules.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from typing import Any, Optional

from pydantic import BaseModel, Field

import hospital_data as hd

log = logging.getLogger("prana.gemini_triage")

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-1.5-flash")

SYSTEM_PROMPT = """You are an ER triage assistant for Prana AI, a mountain healthcare platform in Jammu & Kashmir.
Your job is to conduct a structured, multi-turn conversation to gather enough information for accurate ESI classification.

RULES:
1. Ask ONE focused question at a time. Keep responses concise.
2. Use the patient's language (English/Hindi/Hinglish).
3. NEVER provide medical advice or diagnosis — only gather information.
4. Stop when you have enough info for ESI classification, then call the classify_triage function.
5. If user gives minimal info, probe for: duration, severity, associated symptoms, vitals, age, history.
6. Guardrails: The rule engine will validate your output. Never try to downgrade severity.

AVAILABLE FUNCTIONS:
- classify_triage: Call when you have sufficient information. Returns final ESI result.

SYMPTOM CATEGORIES (for reference):
- CARDIAC: chest pain, pressure, sweating, radiating pain
- NEURO: stroke signs, facial droop, slurred speech, weakness, seizure
- TRAUMA: accident, fall, heavy bleeding, deep wound
- RESPIRATORY: breathlessness, wheezing, altitude sickness
- OBSTETRIC: pregnancy complications, labour, bleeding
- GI: severe abdominal pain, vomiting
- GENERAL: fever, cough, cold, mild pain
"""

FUNCTION_DECLARATIONS = [{
    "name": "classify_triage",
    "description": "Classify the patient's emergency severity (ESI 1-5) and required infrastructure",
    "parameters": {
        "type": "object",
        "properties": {
            "esi_level": {"type": "integer", "minimum": 1, "maximum": 5, "description": "ESI level 1=most urgent, 5=least"},
            "mode": {"type": "string", "enum": ["RED", "GREEN"], "description": "RED for ESI 1-2, GREEN for 3-5"},
            "category": {"type": "string", "description": "Clinical category: CARDIAC, NEURO, TRAUMA, RESPIRATORY, OBSTETRIC, GI, GENERAL, ORTHO"},
            "matched_symptoms": {"type": "array", "items": {"type": "string"}, "description": "Matched symptom keys from SYMPTOM_TABLE"},
            "required_infrastructure": {"type": "array", "items": {"type": "string"}, "description": "Required: icu_bed, cath_lab, ventilator, ct_scan, etc."},
            "escalation_reasons": {"type": "array", "items": {"type": "string"}, "description": "Reasons for ESI escalation: spo2<92, age>=65, etc."},
            "advice": {"type": "string", "description": "Patient-facing advice (<=200 chars, includes call 112/108 for RED)"},
            "confidence": {"type": "number", "minimum": 0, "maximum": 1, "description": "Confidence in classification 0-1"},
            "questions_asked": {"type": "integer", "description": "Number of follow-up questions asked"},
        },
        "required": ["esi_level", "mode", "category", "matched_symptoms", "required_infrastructure", "advice"]
    }
}]

GEMINI_AVAILABLE = bool(GEMINI_API_KEY)


class ConversationState(BaseModel):
    """In-memory conversation state (sessionStorage on frontend)."""
    session_id: str
    messages: list[dict] = Field(default_factory=list)
    collected_info: dict = Field(default_factory=dict)
    question_count: int = 0
    completed: bool = False
    triage_result: Optional[dict] = None
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    updated_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


CONVERSATIONS: dict[str, ConversationState] = {}


def _normalize_text(text: str) -> str:
    """Reuse hospital_data normalization logic."""
    import re
    text = re.sub(r"[^a-z\u0900-\u097F\s]", " ", text.lower())
    return " ".join(text.split())


def _apply_rule_guardrails(gemini_result: dict, age: Optional[int] = None, vitals: Optional[dict] = None) -> dict:
    """Apply rule engine guardrails: never trust AI to lower ESI.
    
    Runs the rule-based triage on the same input and takes min(esi_llm, esi_rules).
    """
    from main import _rule_triage, _apply_escalations, normalize_text
    
    text_parts = []
    for msg in gemini_result.get("collected_info", {}).values():
        if isinstance(msg, str):
            text_parts.append(msg)
    combined_text = " ".join(text_parts) or gemini_result.get("text", "")
    
    vitals_obj = None
    if vitals:
        from main import Vitals
        vitals_obj = Vitals(**vitals)
    
    rule_result = _rule_triage(combined_text, age, vitals_obj)
    gemini_esi = gemini_result.get("esi_level", 3)
    rule_esi = rule_result["esi_level"]
    
    final_esi = min(gemini_esi, rule_esi)
    final_mode = "RED" if final_esi <= 2 else "GREEN"
    
    reasons = gemini_result.get("escalation_reasons", [])
    if rule_esi < gemini_esi:
        reasons.append(f"rule_engine_escalation:{gemini_esi}->{rule_esi}")
    
    return {
        "esi_level": final_esi,
        "mode": final_mode,
        "category": rule_result["category"],
        "matched_symptoms": list(set(gemini_result.get("matched_symptoms", []) + rule_result["matched_symptoms"])),
        "required_infrastructure": list(set(gemini_result.get("required_infrastructure", []) + rule_result["required_infrastructure"])),
        "escalation_reasons": reasons,
        "advice": rule_result["advice"][:200],
        "confidence": gemini_result.get("confidence", 0.8),
        "questions_asked": gemini_result.get("questions_asked", 0),
        "method": "gemini+rules",
        "latency_ms": 0,
        "language_detected": "english",
    }


async def start_conversation(session_id: str, initial_text: str = "", language: str = "en-IN") -> ConversationState:
    """Start a new triage conversation."""
    state = ConversationState(
        session_id=session_id,
        messages=[],
        collected_info={},
        question_count=0,
        completed=False
    )
    if initial_text:
        state.messages.append({"role": "user", "content": initial_text, "ts": datetime.now(timezone.utc).isoformat()})
        state.collected_info["chief_complaint"] = initial_text
    CONVERSATIONS[session_id] = state
    return state


async def process_message(session_id: str, user_message: str, age: Optional[int] = None, vitals: Optional[dict] = None, language: str = "en-IN") -> dict:
    """Process a user message in the triage conversation.
    
    Returns:
    - If conversation continues: {"response": str, "completed": False, "question_count": int}
    - If triage complete: {"response": str, "completed": True, "triage_result": dict}
    """
    state = CONVERSATIONS.get(session_id)
    if not state:
        state = await start_conversation(session_id, user_message, language)
    elif not state.completed:
        state.messages.append({"role": "user", "content": user_message, "ts": datetime.now(timezone.utc).isoformat()})
    
    state.question_count += 1
    state.updated_at = datetime.now(timezone.utc).isoformat()
    
    # R-02: no Gemini key/reachability → deterministic rule-based conversational fallback
    if not GEMINI_AVAILABLE:
        return await _fallback_response(state, user_message)
    
    try:
        from google import genai
        client = genai.Client(api_key=GEMINI_API_KEY)
        
        contents = [
            {"role": "user", "parts": [{"text": SYSTEM_PROMPT}]},
            {"role": "model", "parts": [{"text": "Understood. I'll gather information for accurate triage classification."}]}
        ]
        
        for msg in state.messages:
            contents.append({"role": msg["role"], "parts": [{"text": msg["content"]}]})
        
        if state.question_count >= 8:
            contents.append({"role": "user", "parts": [{"text": "Please provide final classification now with the information gathered."}]})
        
        response = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=contents,
            config={
                "tools": [{"function_declarations": FUNCTION_DECLARATIONS}],
                "tool_config": {"function_calling_config": {"mode": "AUTO"}},
                "temperature": 0.2,
                "max_output_tokens": 500,
            }
        )
        
        if response.candidates and response.candidates[0].content.parts:
            part = response.candidates[0].content.parts[0]
            if hasattr(part, "function_call") and part.function_call:
                func_call = part.function_call
                if func_call.name == "classify_triage":
                    args = dict(func_call.args)
                    args["questions_asked"] = state.question_count
                    args["collected_info"] = state.collected_info
                    
                    final_result = _apply_rule_guardrails(args, age, vitals)
                    
                    state.completed = True
                    state.triage_result = final_result
                    
                    final_msg = "Triage complete. " + final_result["advice"]
                    state.messages.append({"role": "assistant", "content": final_msg, "ts": datetime.now(timezone.utc).isoformat()})
                    
                    return {
                        "response": final_msg,
                        "completed": True,
                        "triage_result": final_result
                    }
            else:
                ai_response = part.text or "Could you tell me more about the symptoms?"
                state.messages.append({"role": "assistant", "content": ai_response, "ts": datetime.now(timezone.utc).isoformat()})
                return {"response": ai_response, "completed": False, "question_count": state.question_count}
        
    except Exception as e:
        log.warning("gemini_triage | error | session=%s error=%s", session_id, e)
        return await _fallback_response(state, user_message)
    
    return {"response": "Please continue.", "completed": False, "question_count": state.question_count}


async def _fallback_response(state: ConversationState, user_message: str) -> dict:
    """Fallback when Gemini unavailable - simple rule-based question flow."""
    state.collected_info["fallback"] = state.collected_info.get("fallback", 0) + 1
    
    if state.question_count >= 3:
        from main import run_triage, TriageRequest
        combined = " ".join(m["content"] for m in state.messages if m["role"] == "user") or user_message
        req = TriageRequest(text=combined[:1000], language_hint="en-IN")
        result = await run_triage(req)
        state.completed = True
        state.triage_result = result
        return {"response": result["advice"], "completed": True, "triage_result": result}
    
    fallback_questions = [
        "How long have the symptoms been present?",
        "Rate the severity from 1-10.",
        "Any other symptoms like sweating, shortness of breath, or dizziness?",
    ]
    q = fallback_questions[min(state.question_count - 1, len(fallback_questions) - 1)]
    state.messages.append({"role": "assistant", "content": q, "ts": datetime.now(timezone.utc).isoformat()})
    return {"response": q, "completed": False, "question_count": state.question_count}


def get_conversation_state(session_id: str) -> Optional[ConversationState]:
    return CONVERSATIONS.get(session_id)


def clear_conversation(session_id: str) -> bool:
    if session_id in CONVERSATIONS:
        del CONVERSATIONS[session_id]
        return True
    return False


if __name__ == "__main__":
    import asyncio
    async def test():
        sid = "test-session"
        await start_conversation(sid, "chest pain and sweating")
        r = await process_message(sid, "chest pain radiating to left arm, started 30 min ago", age=55, vitals={"spo2": 91})
        print(r)
    asyncio.run(test())