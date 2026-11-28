import { Link } from 'react-router-dom';
import { useDocumentTitle } from '@/lib/hooks';
import { Alert } from '@/components/ui';
import { ContentPage, Section } from './_parts/content';

export default function Terms() {
  useDocumentTitle('Terms of use');
  return (
    <ContentPage eyebrow="Legal" title="Terms of use" updated="Version 2026-11 · draft"
      intro="These terms explain what Prana AI provides, its limits, and what we ask of everyone who uses it.">

      <Alert tone="warning" title="Pending legal review">
        These terms are a working draft pending legal review. They describe how the service is designed to be used and may change before any live pilot.
      </Alert>

      <Section id="emergency" title="1. Emergencies">
        <p><strong>Prana AI is not an emergency service.</strong> If you think someone’s life may be at risk, call <a href="tel:112">112</a> or <a href="tel:108">108</a> immediately, or go to the nearest emergency department. Do not wait for a hospital to reply to a request in the app.</p>
      </Section>

      <Section id="service" title="2. What the service is">
        <ul>
          <li>Prana AI shows information that hospitals report about their resources, services and doctors on duty, with the time and source of each report.</li>
          <li>It suggests hospitals using published, deterministic rules and explains each suggestion. These rules are pending clinical review.</li>
          <li>It lets a signed-in patient ask a hospital to confirm whether it can receive them.</li>
        </ul>
      </Section>

      <Section id="limits" title="3. What the service is not">
        <ul>
          <li>It does not diagnose, provide medical advice or replace assessment by a qualified health professional.</li>
          <li><strong>Availability is not a booking.</strong> A figure shown as available, or a hospital’s confirmation of a request, does not reserve a bed, equipment or a doctor. The hospital decides on arrival.</li>
          <li>Information is reported by hospitals and may be incomplete, out of date or wrong. Travel times are estimates.</li>
          <li>Some environments show clearly labelled demo data for fictional facilities. Do not rely on demo data.</li>
        </ul>
      </Section>

      <Section id="patients" title="4. Using Prana AI as a patient or family member">
        <ul>
          <li>Give accurate information in requests, and cancel a request you no longer need so the hospital is not kept waiting.</li>
          <li>Send requests only for real care needs. Do not send repeated or misleading requests; we limit how many requests can be open at once.</li>
          <li>Keep your phone secure — anyone with access to it can receive your sign-in codes.</li>
        </ul>
      </Section>

      <Section id="hospitals" title="5. Hospitals and staff">
        <ul>
          <li>Only people authorised by a facility may register it or report on its behalf.</li>
          <li>Hospitals agree to report information honestly and keep it up to date, and to respond to patient requests promptly.</li>
          <li>Staff must keep their credentials and authenticator app private, use patient details only to respond to the request they were shared for, and follow their organisation’s policies.</li>
          <li>We may suspend a facility or account that reports misleading information, misuses patient data or puts the service at risk.</li>
        </ul>
      </Section>

      <Section id="acceptable-use" title="6. Acceptable use">
        <p>Do not attempt to access accounts or data you are not authorised for, interfere with the service, overload it with automated requests, or use it to harass anyone. Activity is logged for security.</p>
      </Section>

      <Section id="privacy" title="7. Privacy">
        <p>How we handle personal data is explained in the <Link to="/privacy">Privacy policy</Link>. You can review and change your consent choices at any time in <Link to="/care/consent">Consent settings</Link>.</p>
      </Section>

      <Section id="changes" title="8. Changes and availability">
        <p>The service may change, and may sometimes be unavailable, for example during maintenance or network problems in your area. Keep the emergency numbers 112 and 108 to hand rather than relying on any app. We will show material changes to these terms before they apply to you.</p>
      </Section>

      <Section id="contact" title="9. Questions">
        <p>See the <Link to="/contact">Contact page</Link>.</p>
      </Section>
    </ContentPage>
  );
}
