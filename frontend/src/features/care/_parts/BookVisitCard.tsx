import { useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { get, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Alert, Button, Card, CardHeader, Checkbox, Field, Input, Select, Textarea } from '@/components/ui';
import { FormError, normaliseIndianMobile } from '@/features/public/_parts/forms';

interface Department { id: string; name: string; specialty_code: string; is_active: boolean }

const isoDay = (offset: number) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

const schema = z.object({
  department_id: z.string(),
  visit_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  session: z.enum(['MORNING', 'AFTERNOON']),
  reason: z.string().max(500),
  contact_phone: z.string().refine((v) => !v.trim() || normaliseIndianMobile(v) !== null, 'Enter a 10-digit Indian mobile number'),
  consent: z.boolean().refine((v) => v, 'You must agree to share these details with the hospital'),
});
type Values = z.infer<typeof schema>;

function newKey() {
  const c = globalThis.crypto as Crypto | undefined;
  return c?.randomUUID ? c.randomUUID().replace(/-/g, '') : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

/** OPD visit request (the platform version of the old clinic booking). The hospital confirms it with a token. */
export function BookVisitCard({ hospitalId, hospitalName }: { hospitalId: string; hospitalName: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const key = useRef(newKey());
  const depts = useQuery({
    queryKey: ['departments', hospitalId],
    queryFn: () => get<Department[]>(`/hospitals/${hospitalId}/departments`, { auth: false }),
  });
  const { register, handleSubmit, setError, formState: { errors } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { department_id: '', visit_date: isoDay(1), session: 'MORNING', reason: '', contact_phone: '', consent: false },
  });
  const book = useMutation({
    mutationFn: (v: Values) => post('/appointments', {
      hospital_id: hospitalId, department_id: v.department_id || null, visit_date: v.visit_date, session: v.session,
      reason: v.reason.trim() || null, contact_phone: v.contact_phone.trim() ? normaliseIndianMobile(v.contact_phone) : null,
      share_consent: v.consent, client_request_id: key.current,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['appointments'] }); navigate('/care/records'); },
  });
  const active = (depts.data ?? []).filter((d) => d.is_active);

  return (
    <Card>
      <CardHeader title={<span className="inline-flex items-center gap-2"><CalendarPlus className="size-4" aria-hidden />Book an OPD visit</span>}
        subtitle="For check-ups and non-urgent problems. The hospital confirms your visit and gives you a token number." />
      <form noValidate className="space-y-4 p-5" onSubmit={handleSubmit((v) => {
        if (!user?.phone && !v.contact_phone.trim()) { setError('contact_phone', { message: 'Enter a phone number the hospital can call' }); return; }
        book.mutate(v);
      })}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Department" htmlFor="visit-dept">
            <Select id="visit-dept" {...register('department_id')} disabled={depts.isPending}>
              <option value="">General OPD</option>
              {active.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Date" htmlFor="visit-date" required error={errors.visit_date?.message}>
            <Input id="visit-date" type="date" min={isoDay(0)} max={isoDay(30)} {...register('visit_date')} />
          </Field>
          <Field label="Session" htmlFor="visit-session">
            <Select id="visit-session" {...register('session')}>
              <option value="MORNING">Morning</option>
              <option value="AFTERNOON">Afternoon</option>
            </Select>
          </Field>
        </div>
        <Field label="Reason for the visit (optional)" htmlFor="visit-reason" error={errors.reason?.message}>
          <Textarea id="visit-reason" rows={2} maxLength={500} {...register('reason')} />
        </Field>
        {!user?.phone && (
          <Field label="Phone number the hospital should call" htmlFor="visit-phone" required error={errors.contact_phone?.message}
            hint="You signed in with email, so the hospital will see this number as not verified.">
            <Input id="visit-phone" type="tel" inputMode="tel" {...register('contact_phone')} />
          </Field>
        )}
        <div>
          <Checkbox {...register('consent')} label={<>I agree to share my name, age, phone number and reason with <strong>{hospitalName}</strong> for this visit.</>} />
          {errors.consent && <p role="alert" className="mt-1 pl-6 text-xs text-[var(--critical-ink)]">{errors.consent.message}</p>}
        </div>
        <Alert tone="info">Not confirmed until the hospital replies. For anything urgent, use <Link to="/care?mode=emergency" className="font-medium underline">Emergency</Link> or call 108.</Alert>
        <div aria-live="polite">{book.error && <FormError error={book.error} />}</div>
        <Button type="submit" loading={book.isPending} icon={<CalendarPlus className="size-4" aria-hidden />}>Request visit</Button>
      </form>
    </Card>
  );
}
