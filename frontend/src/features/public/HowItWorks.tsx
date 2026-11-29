import { Link } from 'react-router-dom';
import { useDocumentTitle } from '@/lib/hooks';
import type { AvailabilityStatus } from '@/lib/types';
import { Badge, StatusChip } from '@/components/ui';
import { btn, ContentPage, Section, Steps } from './_parts/content';

const STATUSES: { s: AvailabilityStatus; text: string }[] = [
  { s: 'AVAILABLE', text: 'The hospital’s latest report, within its update interval, shows at least one free unit. It is a report, not a reservation.' },
  { s: 'OCCUPIED', text: 'All units in service were reported as occupied.' },
  { s: 'RESERVED', text: 'Free units exist but the hospital has reserved them (for example for an incoming transfer).' },
  { s: 'OUT_OF_SERVICE', text: 'The hospital reports every unit as out of service, for example under maintenance.' },
  { s: 'STALE', text: 'The last report is older than the hospital’s update interval for this resource. Treat it as unknown and call ahead.' },
  { s: 'UNKNOWN', text: 'The hospital tracks this resource but has not reported a figure.' },
];

export default function HowItWorks() {
  useDocumentTitle('How it works');
  return (
    <ContentPage eyebrow="How it works" title="From a hospital’s report to a patient’s decision"
      intro="Prana AI does not guess or diagnose. It collects what hospitals report, labels how reliable each figure is, and uses published rules to help people choose where to go — then lets the hospital confirm.">

      <Section id="patients" title="For patients and families">
        <Steps items={[
          { title: 'Check for an emergency', body: 'As you describe the problem, your device checks it against a list of warning signs (in English, Hindi and Hinglish). If one matches, emergency guidance with 112 and 108 appears straight away — before any search.' },
          { title: 'Tell us where you are and what you need', body: 'Share your location for that search only, or pick your district. Choose a type of care, or describe it in your own words.' },
          { title: 'Compare suggested hospitals', body: 'You see verified hospitals that offer what is needed, with reported availability, its age and source, the estimated travel time, whether a specialist is on duty, and the reasons each one was suggested.' },
          { title: 'Ask a hospital to confirm', body: 'Sign in with your mobile number and send a short request. You choose whether to share your name, phone and note with that hospital. Staff reply in the app, and by SMS if you allow it.' },
          { title: 'Go — and keep your reference', body: 'A confirmation means the hospital expects it can receive you. It is not a bed booking: the hospital assesses you on arrival.' },
        ]} />
      </Section>
      <div><Link to="/care" className={btn('primary')}>Find care</Link></div>

      <Section id="labels" title="What the availability labels mean">
        <p>Every figure shows who reported it and how long ago — for example “Updated 12 minutes ago · hospital staff”. Each resource has an update interval (an emergency bed is expected to be updated more often than a general ward bed). Hospitals can tighten the interval but the label is applied automatically.</p>
        <ul className="list-none! pl-0! space-y-3">
          {STATUSES.map(({ s, text }) => (
            <li key={s} className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-4">
              <span className="w-44 shrink-0"><StatusChip status={s} available={s === 'AVAILABLE' ? 3 : undefined} /></span>
              <span>{text}</span>
            </li>
          ))}
        </ul>
        <p>Doctors are shown as <Badge tone="success">On duty · confirmed by hospital</Badge> only when hospital staff have confirmed the shift is actually staffed. Otherwise the published roster appears as <Badge tone="warning">Scheduled · not confirmed</Badge>.</p>
      </Section>

      <Section id="ranking" title="How suggestions are ranked">
        <p>Matching uses fixed, published rules — there is no machine-learning model or chatbot in the decision, and no hospital can pay for a better position.</p>
        <ul>
          <li><strong>Need to capability.</strong> Each type of need maps to the services, beds or equipment it requires (for example, a suspected stroke needs an emergency department, imaging and a CT scanner).</li>
          <li><strong>Hard filters.</strong> Hospitals that do not offer a required service, or do not track a required resource, are left out — and we tell you how many were left out.</li>
          <li><strong>Weighted score.</strong> The remaining hospitals are scored on capability, reported availability (stale data counts for less), estimated travel time, specialist on duty, and whether they are open 24×7 with an emergency line. Distance alone never decides.</li>
          <li><strong>Shown in full.</strong> Every result lists the reasons in plain words and the score for each factor.</li>
        </ul>
        <p>Travel times are estimates from straight-line distance adjusted for hill roads. They do not account for traffic, weather or road closures.</p>
        <p>The emergency warning signs and the weighting are deliberately cautious and are <strong>pending review by a clinical advisor</strong>. They may suggest emergency care more often than strictly needed.</p>
      </Section>

      <Section id="requests" title="What happens to a request">
        <ul>
          <li><strong>Sent</strong> — the hospital has been notified.</li>
          <li><strong>Being reviewed</strong> — staff have opened it.</li>
          <li><strong>Hospital can receive you</strong> or <strong>cannot receive you</strong> — the hospital’s answer, with an optional message and reason.</li>
          <li><strong>Expired</strong> — no answer in time. Emergency requests expire after 30 minutes; others after a set period, normally two hours. You can cancel an open request at any time.</li>
        </ul>
      </Section>

      <Section id="hospitals" title="For hospitals">
        <Steps items={[
          { title: 'Apply and get verified', body: <>Submit the <Link to="/register-hospital">registration form</Link>. The onboarding team verifies the facility and the applicant before anything is shown to patients.</> },
          { title: 'Secure your team', body: 'The administrator is invited by email, sets a password and turns on two-step verification, then invites staff with the access they need.' },
          { title: 'Report what you have', body: 'Update beds and equipment in the portal, upload a file, or connect your hospital information system through the API or connector. Conflicting or out-of-order updates are detected and recorded, never silently overwritten.' },
          { title: 'Publish services and duty rosters', body: 'Declare departments and services, list doctors and their shifts, and confirm shifts when they are actually staffed.' },
          { title: 'Answer patient requests', body: 'See incoming requests with the patient’s shared details, acknowledge them, and confirm or decline with a reason.' },
        ]} />
      </Section>

      <Section id="authorities" title="For district and state authorities">
        <p>Authority accounts are created by invitation and scoped to a district or to the state. They provide:</p>
        <ul>
          <li>Capacity by district and facility, with the share of figures that are current versus stale.</li>
          <li>Shortage views for critical resources such as ICU beds, ventilators and oxygen.</li>
          <li>Reporting health — which facilities have stopped updating — so gaps in data are visible rather than hidden.</li>
        </ul>
        <p>Every change to hospital data and every administrative action is written to a tamper-evident audit log.</p>
      </Section>

      <Section id="limits" title="What Prana AI does not do">
        <ul>
          <li>It does not diagnose, triage clinically or give medical advice.</li>
          <li>It does not book or reserve beds, and it does not dispatch ambulances — call 112 or 108.</li>
          <li>It cannot guarantee that hospital-reported figures are accurate or current.</li>
        </ul>
      </Section>
    </ContentPage>
  );
}
