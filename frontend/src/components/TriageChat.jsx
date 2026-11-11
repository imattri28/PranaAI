import React, { useState, useEffect, useRef } from 'react';
import { Send, MessageSquare, Bot, User, X, RefreshCw, AlertCircle, CheckCircle } from 'lucide-react';
import { API, fetchJSON } from '../api';

export default function TriageChat({ onTriageComplete, onToast }) {
  const [sessionId] = useState(() => `chat-${Date.now()}-${Math.random().toString(36).slice(2,9)}`);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [triageResult, setTriageResult] = useState(null);
  const [error, setError] = useState(null);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => { scrollToBottom(); }, [messages]);

  const addMessage = (role, content) => {
    setMessages(prev => [...prev, { role, content, ts: new Date().toISOString() }]);
  };

  const startChat = async (initialText = '') => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchJSON(`${API}/api/triage/chat/start`, {
        method: 'POST',
        body: JSON.stringify({ session_id: sessionId, initial_text: initialText })
      });
      if (!res || typeof res !== 'object' || Array.isArray(res)) {
        throw new Error('Invalid server response');
      }
      if (res.completed) {
        handleComplete(res);
      } else if (res.response) {
        addMessage('assistant', res.response);
      }
    } catch (err) {
      setError(err.message);
      addMessage('assistant', 'I\'m having trouble connecting. Let me try a simpler approach.');
      setTimeout(() => fallbackTriage(initialText), 1000);
    } finally {
      setLoading(false);
    }
  };

  const sendMessage = async (e) => {
    e?.preventDefault();
    if (!input.trim() || loading || completed) return;
    
    const text = input.trim();
    setInput('');
    addMessage('user', text);
    setLoading(true);
    
    try {
      const res = await fetchJSON(`${API}/api/triage/chat/message`, {
        method: 'POST',
        body: JSON.stringify({
          session_id: sessionId,
          message: text
        })
      });
      if (!res || typeof res !== 'object' || Array.isArray(res)) {
        throw new Error('Invalid server response');
      }
      if (res.completed) {
        handleComplete(res);
      } else if (res.response) {
        addMessage('assistant', res.response);
      }
    } catch (err) {
      setError(err.message);
      addMessage('assistant', 'Sorry, something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleComplete = (res) => {
    setCompleted(true);
    setTriageResult(res.triage_result);
    if (res.triage_result) {
      addMessage('assistant', `âœ… Triage Complete: ESI ${res.triage_result.esi_level} (${res.triage_result.mode}) â€” ${res.triage_result.advice}`);
      onTriageComplete?.(res.triage_result);
    }
  };

  const fallbackTriage = async (text) => {
    if (!text) return;
    try {
      const res = await fetchJSON(`${API}/api/triage`, {
        method: 'POST',
        body: JSON.stringify({ text })
      });
      setCompleted(true);
      setTriageResult(res);
      addMessage('assistant', `ðŸ“‹ Fallback triage: ESI ${res.esi_level} (${res.mode}) â€” ${res.advice}`);
      onTriageComplete?.(res);
    } catch (err) {
      addMessage('assistant', 'Unable to complete triage. Please try the standard form.');
    }
  };

  const restart = () => {
    setMessages([]);
    setInput('');
    setCompleted(false);
    setTriageResult(null);
    setError(null);
    startChat();
  };

  // Auto-start on mount
  useEffect(() => {
    startChat();
  }, []);

  if (completed && triageResult) {
    return (
      <div className="space-y-4">
        <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
          <div className="flex items-center gap-2 mb-2">
            <CheckCircle className="w-5 h-5 text-emerald-400" />
            <h3 className="font-bold text-emerald-400">Triage Complete</h3>
            <span className={`px-2 py-0.5 rounded text-xs font-bold ${triageResult.mode === 'RED' ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300'}`}>
              ESI {triageResult.esi_level} â€¢ {triageResult.mode}
            </span>
          </div>
          <p className="text-sm text-[var(--text-muted)]">{triageResult.advice}</p>
          {triageResult.required_infrastructure?.length && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="text-xs text-[var(--text-muted)]">Required:</span>
              {triageResult.required_infrastructure.map((inf, i) => (
                <span key={i} className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)] text-[11px] font-mono border border-[var(--border)]">
                  {inf}
                </span>
              ))}
            </div>
          )}
        </div>
        <button onClick={restart} className="w-full py-2 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[var(--text-main)] font-semibold border border-[var(--border)] transition-colors flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4" />
          Start New Assessment
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[500px] bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-[var(--border)] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-[var(--text-main)]">AI Conversational Triage</h3>
            <p className="text-xs text-[var(--text-muted)]">Guided multi-turn assessment â€” more accurate than single-form entry</p>
          </div>
        </div>
        {completed && (
          <span className="px-2 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
            Complete
          </span>
        )}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4" ref={messagesEndRef}>
        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] p-3 rounded-2xl ${msg.role === 'user' 
              ? 'bg-emerald-500 text-slate-950 rounded-br-md' 
              : 'bg-slate-100 dark:bg-slate-800 text-[var(--text-main)] rounded-bl-md'
            }`}>
              <p className="text-sm leading-relaxed">{msg.content}</p>
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="bg-slate-100 dark:bg-slate-800 p-3 rounded-2xl rounded-bl-md animate-pulse">
              <div className="flex gap-1">
                <div className="w-2 h-2 rounded-full bg-emerald-400" style={{animationDelay: '0ms'}} />
                <div className="w-2 h-2 rounded-full bg-emerald-400" style={{animationDelay: '150ms'}} />
                <div className="w-2 h-2 rounded-full bg-emerald-400" style={{animationDelay: '300ms'}} />
              </div>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {error && (
        <div className="px-4 py-2 border-b border-[var(--border)] bg-rose-500/10 text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4" />
          <span>{error} â€” using fallback triage</span>
        </div>
      )}

      {/* Input */}
      {!completed && (
        <form onSubmit={sendMessage} className="p-4 border-t border-[var(--border)] flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Describe symptoms, answer questions, or add details..."
            className="flex-1 bg-slate-50 border border-[var(--border)] dark:bg-slate-950 dark:border-[var(--border)] rounded-xl px-4 py-2.5 text-sm text-[var(--text-main)] placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            disabled={loading}
            autoFocus
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="p-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-slate-950 transition-colors"
            aria-label="Send message"
          >
            <Send className="w-5 h-5" />
          </button>
        </form>
      )}
    </div>
  );
}

