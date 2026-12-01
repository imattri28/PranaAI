import { FamilyContacts } from './_parts/FamilyContacts';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, LogOut, ShieldCheck } from 'lucide-react';
import { get, patch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCatalogue, useDocumentTitle } from '@/lib/hooks';
import { Alert, Button, Card, CardHeader, Dialog, ErrorState, Field, Input, PageHeader, Select, Spinner } from '@/components/ui';
import { applyServerErrors, FormError, normaliseIndianMobile } from '@/features/public/_parts/forms';
import { displayPhone } from '@/features/public/_parts/labels';

interface Profile {
  full_name: string;
  year_of_birth: number | null;
  gender: 'FEMALE' | 'MALE' | 'OTHER' | 'UNDISCLOSED' | null;
  preferred_language: string;
  home_district_id: string | null;
  emergency_contact_phone: string | null;
}

const thisYear = new Date().getFullYear();
const schema = z.object({
  full_name: z.string().trim().min(2, 'Enter your name').max(160),
  year_of_birth: z.string().trim().refine((v) => !v || (/^\d{4}$/.test(v) && +v >= 1900 && +v <= thisYear), `Enter a year between 1900 and ${thisYear}`),
  gender: z.enum(['', 'FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED']),
  preferred_language: z.enum(['en', 'hi', 'ur']),
  home_district_code: z.string(),
  emergency_contact_phone: z.string().refine((v) => !v.trim() || normaliseIndianMobile(v) !== null, 'Enter a 10-digit Indian mobile number'),
});
type FormValues = z.infer<typeof schema>;
const FIELDS = ['full_name', 'year_of_birth', 'gender', 'preferred_language', 'home_district_code', 'emergency_contact_phone'] as const;

export default function ProfilePage() {
  useDocumentTitle('Profile');
  const { user, logout, reloadUser } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const catalogue = useCatalogue();
  const [saved, setSaved] = useState(false);
  const [extraErrors, setExtraErrors] = useState<string[]>([]);
  const [confirmEverywhere, setConfirmEverywhere] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const q = useQuery({ queryKey: ['patient-profile'], queryFn: () => get<Profile>('/patients/me') });

  const { register, handleSubmit, reset, setError, formState: { errors, isDirty } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: '', year_of_birth: '', gender: '', preferred_language: 'en', home_district_code: '', emergency_contact_phone: '' },
  });

  const toForm = (p: Profile): FormValues => ({
    full_name: p.full_name,
    year_of_birth: p.year_of_birth ? String(p.year_of_birth) : '',
    gender: p.gender ?? '',
    preferred_language: (['en', 'hi', 'ur'].includes(p.preferred_language) ? p.preferred_language : 'en') as FormValues['preferred_language'],
    home_district_code: catalogue.data?.districts.find((d) => d.id === p.home_district_id)?.code ?? '',
    emergency_contact_phone: p.emergency_contact_phone ?? '',
  });

  // Populate once both the profile and the district list are available.
  useEffect(() => {
    if (q.data && (catalogue.data || catalogue.isError || !q.data.home_district_id)) reset(toForm(q.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, catalogue.data, catalogue.isError, reset]);

  const save = useMutation({
    mutationFn: (v: FormValues) => patch<Profile>('/patients/me', {
      full_name: v.full_name.trim(),
      year_of_birth: v.year_of_birth ? Number(v.year_of_birth) : null,
      gender: v.gender || null,
      preferred_language: v.preferred_language,
      home_district_code: v.home_district_code || null,
      emergency_contact_phone: v.emergency_contact_phone.trim() ? normaliseIndianMobile(v.emergency_contact_phone) : null,
    }),
    onMutate: () => { setSaved(false); setExtraErrors([]); },
    onSuccess: async (p) => {
      qc.setQueryData(['patient-profile'], p);
      reset(toForm(p));
      setSaved(true);
      await reloadUser().catch(() => undefined);
    },
    onError: (err) => setExtraErrors(applyServerErrors(err, setError, FIELDS)),
  });

  const signOut = async (everywhere: boolean) => {
    setSigningOut(true);
    await logout(everywhere);
    qc.clear();
    navigate('/care', { replace: true });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="Your profile" description="Only your name is required. Everything else is optional and is shared with a hospital only when you send it a request." />

      <Card>
        <CardHeader title="Personal details" subtitle={user?.phone ? `Signed in with ${displayPhone(user.phone)}` : undefined} />
        {q.isPending ? <Spinner label="Loading your profile" />
          : q.isError ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
            : (
              <form className="grid gap-4 p-5 sm:grid-cols-2" noValidate onSubmit={handleSubmit((v) => save.mutate(v))}>
                <div className="sm:col-span-2">
                  <Field label="Full name" htmlFor="full_name" required error={errors.full_name?.message}>
                    <Input id="full_name" autoComplete="name" aria-invalid={!!errors.full_name} {...register('full_name')} />
                  </Field>
                </div>
                <Field label="Year of birth" htmlFor="yob" error={errors.year_of_birth?.message} hint="Helps hospitals with age-appropriate care.">
                  <Input id="yob" inputMode="numeric" maxLength={4} placeholder="e.g. 1985" aria-invalid={!!errors.year_of_birth} {...register('year_of_birth')} />
                </Field>
                <Field label="Gender" htmlFor="gender">
                  <Select id="gender" {...register('gender')}>
                    <option value="">Not set</option>
                    <option value="FEMALE">Female</option>
                    <option value="MALE">Male</option>
                    <option value="OTHER">Other</option>
                    <option value="UNDISCLOSED">Prefer not to say</option>
                  </Select>
                </Field>
                <Field label="Preferred language" htmlFor="lang" hint="Used for SMS and future translations.">
                  <Select id="lang" {...register('preferred_language')}>
                    <option value="en">English</option>
                    <option value="hi">हिन्दी (Hindi)</option>
                    <option value="ur">اردو (Urdu)</option>
                  </Select>
                </Field>
                <Field label="Home district" htmlFor="district">
                  <Select id="district" {...register('home_district_code')} disabled={catalogue.isPending}>
                    <option value="">Not set</option>
                    {(catalogue.data?.districts ?? []).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
                  </Select>
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Emergency contact phone" htmlFor="ecp" error={errors.emergency_contact_phone?.message} hint="Someone the hospital can call if they cannot reach you.">
                    <Input id="ecp" type="tel" inputMode="tel" aria-invalid={!!errors.emergency_contact_phone} {...register('emergency_contact_phone')} />
                  </Field>
                </div>
                <div className="space-y-3 sm:col-span-2" aria-live="polite">
                  {save.error && <FormError error={save.error} extra={extraErrors} />}
                  {saved && !isDirty && <Alert tone="success">Your profile has been saved.</Alert>}
                </div>
                <div className="sm:col-span-2">
                  <Button type="submit" loading={save.isPending} disabled={!isDirty}>Save changes</Button>
                </div>
              </form>
            )}
      </Card>

      <Card as="div">
        <Link to="/care/consent" className="flex items-center gap-3 px-5 py-4 hover:bg-[var(--bg-card-subtle)]">
          <ShieldCheck className="size-5 text-[var(--primary)]" aria-hidden />
          <div className="flex-1">
            <p className="font-medium text-[var(--text-main)]">Consent &amp; privacy</p>
            <p className="text-sm text-[var(--text-muted)]">See and change what you have agreed to share.</p>
          </div>
          <ChevronRight className="size-4 text-[var(--text-faint)]" aria-hidden />
        </Link>
      </Card>

      <Card>
        <CardHeader title="Sign out" />
        <div className="flex flex-wrap gap-2 p-5">
          <Button variant="secondary" loading={signingOut} onClick={() => signOut(false)} icon={<LogOut className="size-4" aria-hidden />}>Sign out on this device</Button>
          <Button variant="ghost" onClick={() => setConfirmEverywhere(true)}>Sign out on all devices</Button>
        </div>
      </Card>

      <FamilyContacts />

      <Dialog open={confirmEverywhere} onClose={() => setConfirmEverywhere(false)} title="Sign out on all devices?"
        footer={<>
          <Button variant="secondary" onClick={() => setConfirmEverywhere(false)}>Cancel</Button>
          <Button variant="danger" loading={signingOut} onClick={() => signOut(true)}>Sign out everywhere</Button>
        </>}>
        <p className="text-sm text-[var(--text-muted)]">Every phone and browser signed in to your account will be signed out. Your requests and settings are kept.</p>
      </Dialog>
    </div>
  );
}
