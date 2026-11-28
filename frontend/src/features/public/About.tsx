import { Link } from 'react-router-dom';
import { useDocumentTitle } from '@/lib/hooks';
import { btn, ContentPage, Section } from './_parts/content';

export default function About() {
  useDocumentTitle('About');
  return (
    <ContentPage eyebrow="About Prana AI" title="Making hospital capacity in Jammu & Kashmir visible — honestly"
      intro={<p>Prana AI is a healthcare resource-intelligence platform for Jammu &amp; Kashmir. It brings together what hospitals report about their beds, equipment, services and doctors on duty, so that patients can choose where to go, hospitals can coordinate, and health authorities can see where capacity is short.</p>}>

      <Section title="Why it exists">
        <p>In hill districts, a wrong turn can cost hours. Families often travel to a hospital only to find that the bed, scanner or specialist they need is not available, and authorities rarely have a current view of capacity across districts. Prana AI is built to shorten that search by making reported capacity, and how reliable it is, visible in one place.</p>
      </Section>

      <Section title="What it is — and what it is not">
        <ul>
          <li><strong>It is</strong> a shared view of hospital-reported resources, each labelled with its age and source.</li>
          <li><strong>It is</strong> a transparent matching tool that explains why each hospital is suggested.</li>
          <li><strong>It is</strong> a way to ask a hospital to confirm it can receive a patient before they travel.</li>
          <li><strong>It is not</strong> a diagnosis, a clinical triage service, a bed-booking system or an ambulance dispatcher. In an emergency, call 112 or 108.</li>
        </ul>
      </Section>

      <Section title="How we approach safety">
        <ul>
          <li><strong>Emergencies first.</strong> Emergency guidance is shown as soon as warning signs are detected, and the 112 / 108 numbers are on every page.</li>
          <li><strong>Uncertainty is shown, not hidden.</strong> Figures past their update interval are marked out of date. Doctor rosters distinguish “scheduled” from “confirmed by hospital”.</li>
          <li><strong>Deterministic, reviewable rules.</strong> Matching and emergency detection use published rules, not an opaque model. They are deliberately cautious and are pending review by a clinical advisor before any live pilot.</li>
          <li><strong>No paid placement.</strong> Ranking cannot be bought.</li>
        </ul>
      </Section>

      <Section title="How we handle data">
        <p>We collect the minimum needed. Patients sign in with a mobile number; everything else in a profile is optional. A hospital sees a patient’s details only when the patient sends that hospital a request and agrees to share them. Staff and authority access is by invitation, role-scoped and protected by two-step verification, and administrative actions are written to a tamper-evident audit log. Read the <Link to="/privacy">Privacy policy</Link> for the details.</p>
      </Section>

      <Section title="Current status">
        <p>Prana AI is being prepared for a pilot. Some environments, including public demonstrations, use clearly marked <strong>demo data</strong> for fictional facilities. Clinical rules, legal terms and the privacy policy are pending formal review. We would rather tell you this than overstate what the platform can do.</p>
      </Section>

      <div className="flex flex-wrap gap-3">
        <Link to="/how-it-works" className={btn('primary')}>How it works</Link>
        <Link to="/register-hospital" className={btn('secondary')}>Register a facility</Link>
        <Link to="/contact" className={btn('ghost')}>Contact</Link>
      </div>
    </ContentPage>
  );
}
