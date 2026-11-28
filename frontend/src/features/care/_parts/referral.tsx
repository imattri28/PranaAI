import { CheckCircle2, CircleSlash, Clock, Eye, Send, TimerOff, XCircle } from 'lucide-react';
import type { Referral, ReferralStatus } from '@/lib/types';
import { Badge } from '@/components/ui';

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'primary';

export const REFERRAL_STATUS: Record<ReferralStatus, { label: string; tone: Tone; Icon: typeof Clock; explain: string }> = {
  SUBMITTED: { label: 'Sent', tone: 'info', Icon: Send, explain: 'Your request has been sent. The hospital has not opened it yet.' },
  ACKNOWLEDGED: { label: 'Being reviewed', tone: 'primary', Icon: Eye, explain: 'Hospital staff have opened your request and are checking whether they can receive you.' },
  CONFIRMED: { label: 'Hospital can receive you', tone: 'success', Icon: CheckCircle2, explain: 'The hospital says it can receive you. This is not a bed booking — the hospital decides on arrival. Take this reference with you.' },
  DECLINED: { label: 'Hospital cannot receive you', tone: 'danger', Icon: XCircle, explain: 'The hospital says it cannot receive you right now. Please look for another hospital or call 112 / 108 if it is an emergency.' },
  EXPIRED: { label: 'Expired', tone: 'neutral', Icon: TimerOff, explain: 'The hospital did not respond in time. Try another hospital, or call the hospital directly.' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', Icon: CircleSlash, explain: 'This request was cancelled and is no longer visible to the hospital as an open request.' },
};

export function ReferralStatusBadge({ status }: { status: ReferralStatus }) {
  const m = REFERRAL_STATUS[status];
  return <Badge tone={m.tone} icon={<m.Icon className="size-3.5" aria-hidden />}>{m.label}</Badge>;
}

export const URGENCY_LABEL: Record<Referral['urgency'], string> = {
  ROUTINE: 'Routine', URGENT: 'Urgent', EMERGENCY: 'Emergency',
};

export function UrgencyBadge({ urgency }: { urgency: Referral['urgency'] }) {
  const tone: Tone = urgency === 'EMERGENCY' ? 'danger' : urgency === 'URGENT' ? 'warning' : 'neutral';
  return <Badge tone={tone}>{URGENCY_LABEL[urgency]}</Badge>;
}

export const isOpen = (s: ReferralStatus) => s === 'SUBMITTED' || s === 'ACKNOWLEDGED';

export const DECLINE_REASON: Record<string, string> = {
  NO_BED: 'No suitable bed available',
  NO_SPECIALIST: 'No specialist available',
  NO_EQUIPMENT: 'Required equipment not available',
  NOT_APPROPRIATE: 'This hospital is not the right place for this need',
  REFER_ELSEWHERE: 'The hospital recommends another facility',
  OTHER: 'Other reason',
};
