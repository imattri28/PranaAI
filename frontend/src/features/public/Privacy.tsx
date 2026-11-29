import { Link } from 'react-router-dom';
import { useDocumentTitle } from '@/lib/hooks';
import { Alert } from '@/components/ui';
import { ContentPage, Section } from './_parts/content';

export default function Privacy() {
  useDocumentTitle('Privacy policy');
  return (
    <ContentPage eyebrow="Legal" title="Privacy policy" updated="Policy version 2026-11 · draft"
      intro="This page explains what personal data Prana AI collects, why, who can see it, and the choices you have. We have written it in plain language and describe what the software actually does.">

      <Alert tone="warning" title="Pending legal review">
        This policy is a working draft that is pending legal review under India’s Digital Personal Data Protection Act, 2023 (DPDP Act) and its rules. It may change before Prana AI is used in a live pilot. Material changes will be shown to you before they apply.
      </Alert>

      <Section id="summary" title="In short">
        <ul>
          <li>Patients sign in with a mobile number. Only your name is required; every other profile field is optional.</li>
          <li>A hospital sees your details only when you send that hospital a request and tick the box agreeing to share them.</li>
          <li>Your location is used for a search only when you choose to share it, and is not saved to your profile.</li>
          <li>We do not sell data, show advertising, or use advertising or analytics trackers.</li>
        </ul>
      </Section>

      <Section id="patients" title="What we collect from patients">
        <ul>
          <li><strong>Mobile number</strong> — to sign you in with a one-time code sent by SMS. Codes are stored only in a scrambled (hashed) form and expire within minutes.</li>
          <li><strong>Name</strong> — required when you first create an account, so a hospital knows who is asking.</li>
          <li><strong>Optional profile details</strong> — year of birth, gender, preferred language, home district and an emergency contact phone number. You can add, change or remove these at any time in your profile.</li>
          <li><strong>Requests to hospitals</strong> — the hospital you chose, the type of care, urgency, the note you wrote, the phone number to call, and the history of the request (sent, reviewed, answered, cancelled or expired).</li>
          <li><strong>Consent records</strong> — what you agreed to, which version of the policy applied, and when you agreed or withdrew. We keep this ledger so we can show that sharing was authorised.</li>
          <li><strong>Notifications</strong> — the in-app messages we send you about your requests.</li>
        </ul>
        <p><strong>Searches.</strong> When you search for care, your location (or the district you chose), the type of care and any symptoms you type are sent to our server to rank hospitals. The warning-sign check runs on your own device first. Search details are used to produce results; they are not added to your profile or shared with hospitals.</p>
      </Section>

      <Section id="staff" title="What we collect from hospital, authority and platform staff">
        <ul>
          <li>Name, work email address, role and the hospital or district you work for.</li>
          <li>A password, stored only as a secure hash, and the secret for your authenticator app, stored encrypted.</li>
          <li>Records of sign-ins and active sessions (time, and the browser or device description), so sessions can be reviewed and revoked.</li>
          <li>The changes you make — for example bed counts, duty shifts and responses to patient requests.</li>
        </ul>
        <p>People who apply to register a facility provide their name, work email, phone and role so that the onboarding team can verify the application.</p>
      </Section>

      <Section id="sharing" title="Who can see your data">
        <ul>
          <li><strong>A hospital you send a request to</strong> sees your name, the contact phone you gave, your note, and — if you added them — your year of birth and gender. Only staff of that hospital with access to patient requests can see it, and only for requests you sent them.</li>
          <li><strong>District and state authorities</strong> see capacity and reporting figures. They do not see individual patients’ details.</li>
          <li><strong>Platform administrators</strong> can access records where needed to operate, secure and support the service. Their actions are recorded in the audit log.</li>
          <li><strong>Service providers</strong> that help us run the service, such as the SMS provider that delivers sign-in codes and (if you allow it) request updates. Maps on this site load tiles from OpenStreetMap servers, which receive your device’s network address as part of loading the map.</li>
        </ul>
        <p>We may disclose information where required by law. We do not sell personal data.</p>
      </Section>

      <Section id="consent" title="Your choices and consent">
        <ul>
          <li><strong>Terms of use</strong> — accepted when you create an account; needed to use it.</li>
          <li><strong>Sharing with a hospital</strong> — given each time you send a hospital a request. You can withdraw it in <Link to="/care/consent">Consent settings</Link>; doing so cancels any open requests to that hospital.</li>
          <li><strong>SMS updates</strong> — optional. When off, updates appear only in the app. Sign-in codes are always sent by SMS because they are needed to sign in.</li>
          <li><strong>Using your location for searches</strong> — optional. Your browser also asks for permission separately, and you can always pick a district instead.</li>
        </ul>
      </Section>

      <Section id="cookies" title="Cookies and storage">
        <p>Prana AI uses only the cookies needed to keep you signed in securely:</p>
        <ul>
          <li><strong>A sign-in refresh cookie</strong> — marked HttpOnly (page scripts cannot read it), restricted to our sign-in endpoints and sent only to this site.</li>
          <li><strong>A security (CSRF) cookie</strong> — a random value that our pages send back to prove a request came from this site.</li>
        </ul>
        <p>Your short-lived access token is kept in memory only and is cleared when you close the tab. The app may store its own files on your device so that it loads quickly; it does not store your health or request data there. There are no advertising, social-media or analytics trackers.</p>
      </Section>

      <Section id="security" title="Security and audit">
        <p>Staff and authority accounts are invitation-only, limited to the hospital or district they work for, and protected with two-step verification. Sensitive secrets are encrypted at rest. Changes to hospital data and administrative actions are written to an audit log designed to reveal tampering. The audit log records who acted, what changed and when, along with technical details such as network address.</p>
      </Section>

      <Section id="rights" title="Your rights">
        <p>You can see and correct your profile in the app, and see and withdraw optional consents at any time. Subject to the DPDP Act, you may also ask for a summary of the data we hold about you, ask us to erase it, or raise a grievance. Use the <Link to="/contact">Contact page</Link> to reach the operator of this deployment. Some records — such as audit entries and requests already answered by a hospital — may need to be kept for a period for safety and legal reasons; retention periods are being finalised as part of the legal review.</p>
      </Section>

      <Section id="children" title="Children">
        <p>A parent or guardian should use their own account when looking for care for a child.</p>
      </Section>
    </ContentPage>
  );
}
