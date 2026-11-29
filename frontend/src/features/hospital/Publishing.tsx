import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Lock, Save } from 'lucide-react';
import { get, put } from '@/lib/api';
import { useDocumentTitle } from '@/lib/hooks';
import { Alert, Badge, Button, Card, CardHeader, Checkbox, ErrorState, PageHeader, Spinner, StatusChip } from '@/components/ui';
import { useHospital } from './context';
import { ServerError } from './_parts/ui';

const schema = z.object({
  availability_detail: z.enum(['counts', 'status_only']),
  show_equipment: z.boolean(),
  roster: z.enum(['names', 'specialties_only', 'hidden']),
  show_email: z.boolean(),
  show_website: z.boolean(),
});
type Settings = z.infer<typeof schema>;
interface PublicationResponse { settings: Settings; always_public: string[] }

function Choice<T extends string>({ name, value, current, label, hint, register }: {
  name: string; value: T; current: T; label: string; hint: string; register: object;
}) {
  return (
    <label className={`flex cursor-pointer gap-3 rounded-[var(--radius-sm)] border p-3 text-sm ${current === value
      ? 'border-[var(--primary)] bg-[var(--primary-light)]' : 'border-[var(--border)] hover:border-[var(--border-hover)]'}`}>
      <input type="radio" value={value} className="mt-0.5 size-4 accent-[var(--primary)]" name={name} {...register} />
      <span><span className="block font-medium text-[var(--text-main)]">{label}</span><span className="text-[var(--text-muted)]">{hint}</span></span>
    </label>
  );
}

/** Hospital admins choose what the public sees. The server enforces it on every public page and API. */
export default function Publishing() {
  const { hospital } = useHospital();
  useDocumentTitle('Public listing');
  const qc = useQueryClient();
  const key = ['hospital', hospital.id, 'publication'];
  const q = useQuery({ queryKey: key, queryFn: () => get<PublicationResponse>(`/hospitals/${hospital.id}/publication`) });
  const { register, handleSubmit, reset, watch, formState: { isDirty } } = useForm<Settings>({ resolver: zodResolver(schema) });
  useEffect(() => { if (q.data) reset(q.data.settings); }, [q.data, reset]);
  const save = useMutation({
    mutationFn: (v: Settings) => put<PublicationResponse>(`/hospitals/${hospital.id}/publication`, v),
    onSuccess: (r) => { qc.setQueryData(key, r); reset(r.settings); },
  });
  const v = watch();

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={hospital.name} title="Public listing"
        description="Choose what patients and the public see about your hospital. Your staff always see everything. Changes apply immediately and are recorded in the audit log."
        actions={<Link to={`/hospitals/${hospital.id}`} target="_blank" className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--primary)] hover:underline"><Eye className="size-4" aria-hidden />View public page</Link>} />

      {q.isPending ? <Spinner label="Loading settings" /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <form noValidate onSubmit={handleSubmit((s) => save.mutate(s))} className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <Card>
              <CardHeader title="Beds and equipment" subtitle="Status and the last-updated time are always shown, so patients know what is current." />
              <fieldset className="space-y-2 p-5">
                <legend className="sr-only">How much availability detail to publish</legend>
                <Choice name="availability_detail" value="counts" current={v.availability_detail} register={register('availability_detail')}
                  label="Numbers and status" hint="For example “4 reported available”. Most useful to patients and ambulance crews." />
                <Choice name="availability_detail" value="status_only" current={v.availability_detail} register={register('availability_detail')}
                  label="Status only" hint="“Available”, “Full” or “Out of date”, without numbers. Ranking still uses your real figures." />
                <div className="pt-2"><Checkbox {...register('show_equipment')} label="Also publish equipment (ventilators, CT, dialysis machines…)" /></div>
              </fieldset>
            </Card>
            <Card>
              <CardHeader title="Doctors" subtitle="Contact details and registration numbers are never published." />
              <fieldset className="space-y-2 p-5">
                <legend className="sr-only">How to publish the doctor roster</legend>
                <Choice name="roster" value="names" current={v.roster} register={register('roster')}
                  label="Names, specialty and qualification" hint="Patients can see who is on duty now (scheduled or confirmed)." />
                <Choice name="roster" value="specialties_only" current={v.roster} register={register('roster')}
                  label="Specialties only" hint="“Cardiology — on duty now”, without names." />
                <Choice name="roster" value="hidden" current={v.roster} register={register('roster')}
                  label="Do not publish" hint="Patients are asked to call the hospital. Discovery still knows whether a specialist is on duty." />
              </fieldset>
            </Card>
            <Card>
              <CardHeader title="Contact details" subtitle="Your main and emergency phone numbers are always shown." />
              <div className="space-y-3 p-5">
                <Checkbox {...register('show_email')} label="Publish the hospital email address" />
                <Checkbox {...register('show_website')} label="Publish the hospital website" />
              </div>
            </Card>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" loading={save.isPending} disabled={!isDirty} icon={<Save className="size-4" aria-hidden />}>Save</Button>
              {save.isSuccess && !isDirty && <Badge tone="success">Saved — live now</Badge>}
              <ServerError error={save.error} title="Could not save" />
            </div>
          </div>
          <div className="space-y-6">
            <Card>
              <CardHeader title={<span className="inline-flex items-center gap-2"><Lock className="size-4" aria-hidden />Always public</span>} />
              <ul className="list-disc space-y-1 px-9 py-4 text-sm text-[var(--text-muted)]">
                {q.data.always_public.map((x) => <li key={x}>{x}</li>)}
              </ul>
              <p className="border-t border-[var(--border)] px-5 py-3 text-xs text-[var(--text-faint)]">Platform policy: patients must be able to reach you and see whether information is current, especially in an emergency.</p>
            </Card>
            <Card>
              <CardHeader title="Preview: an ICU bed figure" />
              <div className="flex flex-wrap items-center gap-2 p-5">
                <StatusChip status="AVAILABLE" available={v.availability_detail === 'counts' ? 4 : null} />
                <span className="text-xs text-[var(--text-faint)]">Updated 12 min ago · hospital staff</span>
              </div>
            </Card>
            <Alert tone="info">Never published, whatever you choose: patient requests and symptoms, internal notes, staff accounts, integration keys.</Alert>
          </div>
        </form>
      )}
    </div>
  );
}
