import { Link } from 'react-router-dom';
import { Building2, ClipboardList, KeyRound, Mail, Phone, ShieldQuestion } from 'lucide-react';
import { useDocumentTitle } from '@/lib/hooks';
import { btn, ContentPage, FeatureCard } from './_parts/content';

const CONTACT_EMAIL = (import.meta.env.VITE_CONTACT_EMAIL as string | undefined)?.trim() || null;

export default function Contact() {
  useDocumentTitle('Contact');
  return (
    <ContentPage eyebrow="Contact" title="Get the right help, quickly"
      intro="Prana AI is not staffed to give medical advice or to answer emergencies. Use the guidance below to reach the right people.">

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-md)] border-2 border-[var(--critical)] bg-[var(--critical-soft)] p-5 text-[var(--critical-ink)]" role="note">
        <div className="flex items-start gap-3">
          <Phone className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">Medical emergency</p>
            <p className="text-sm">Call 112 (emergency) or 108 (ambulance). For mental-health support, call Tele-MANAS on 14416.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href="tel:112" className={btn('emergency')}>Call 112</a>
          <a href="tel:108" className={btn('emergency')}>Call 108</a>
          <a href="tel:14416" className={btn('secondary')}>14416</a>
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <FeatureCard icon={<ClipboardList className="size-5" aria-hidden />} title="About a request you sent">
          Open the request in <Link to="/care/referrals" className="font-medium text-[var(--primary)] hover:underline">My requests</Link> and use the hospital’s phone number shown there. Hospitals make their own admission decisions.
        </FeatureCard>
        <FeatureCard icon={<Building2 className="size-5" aria-hidden />} title="Hospitals wanting to join">
          Apply with the <Link to="/register-hospital" className="font-medium text-[var(--primary)] hover:underline">registration form</Link>. The onboarding team will contact the applicant by email.
        </FeatureCard>
        <FeatureCard icon={<KeyRound className="size-5" aria-hidden />} title="Hospital or authority staff">
          For sign-in problems, lost authenticator apps or access to another facility, ask your hospital administrator. Administrators can contact the Prana AI operations team.
        </FeatureCard>
        <FeatureCard icon={<ShieldQuestion className="size-5" aria-hidden />} title="Privacy and your data">
          You can change consent at any time in <Link to="/care/consent" className="font-medium text-[var(--primary)] hover:underline">Consent settings</Link>. See the <Link to="/privacy" className="font-medium text-[var(--primary)] hover:underline">Privacy policy</Link> for how to ask for a copy or deletion of your data.
        </FeatureCard>
      </div>

      {CONTACT_EMAIL ? (
        <div className="flex flex-wrap items-center gap-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-card)] p-5">
          <Mail className="size-5 text-[var(--primary)]" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-[var(--text-main)]">Everything else</p>
            <p className="text-sm text-[var(--text-muted)]">Write to the Prana AI team. Please do not send medical information by email.</p>
          </div>
          <a href={`mailto:${CONTACT_EMAIL}`} className={btn('secondary')}>{CONTACT_EMAIL}</a>
        </div>
      ) : (
        <p className="text-sm text-[var(--text-muted)]">For other questions, contact the organisation that operates this Prana AI deployment. Please do not send medical information by email.</p>
      )}
    </ContentPage>
  );
}
