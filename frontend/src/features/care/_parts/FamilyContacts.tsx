import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, UserPlus, Users } from 'lucide-react';
import { del, get, post } from '@/lib/api';
import { Button, Card, CardHeader, ErrorState, Field, Input, Spinner } from '@/components/ui';
import { FormError, normaliseIndianMobile } from '@/features/public/_parts/forms';

export interface FamilyContact { id: string; name: string; phone: string; relation: string | null }

export function useFamily() {
  return useQuery({ queryKey: ['family'], queryFn: () => get<{ items: FamilyContact[]; max: number }>('/patients/me/family') });
}

const schema = z.object({
  name: z.string().trim().min(2, 'Enter a name').max(120),
  phone: z.string().refine((v) => normaliseIndianMobile(v) !== null, 'Enter a 10-digit Indian mobile number'),
  relation: z.string().trim().max(40),
});
type Values = z.infer<typeof schema>;

/** The platform version of the old "family circle": people to text when you send an urgent request (only if you ask). */
export function FamilyContacts() {
  const qc = useQueryClient();
  const q = useFamily();
  const { register, handleSubmit, reset, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', phone: '', relation: '' } });
  const add = useMutation({
    mutationFn: (v: Values) => post('/patients/me/family', { name: v.name.trim(), phone: normaliseIndianMobile(v.phone), relation: v.relation.trim() || null }),
    onSuccess: () => { reset(); qc.invalidateQueries({ queryKey: ['family'] }); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/patients/me/family/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['family'] }),
  });
  const full = !!q.data && q.data.items.length >= q.data.max;

  return (
    <Card>
      <CardHeader title={<span className="inline-flex items-center gap-2"><Users className="size-4" aria-hidden />Family contacts</span>}
        subtitle="When you send an urgent or emergency request you can choose to text them the hospital name and reference. Nothing is sent otherwise." />
      {q.isPending ? <Spinner /> : q.isError ? <div className="p-5"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div> : (
        <div className="space-y-4 p-5">
          {q.data.items.length > 0 ? (
            <ul className="divide-y divide-[var(--border)] rounded-[var(--radius-sm)] border border-[var(--border)]">
              {q.data.items.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span><span className="font-medium">{c.name}</span>{c.relation ? ` (${c.relation})` : ''} · {c.phone}</span>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${c.name}`} loading={remove.isPending && remove.variables === c.id}
                    onClick={() => remove.mutate(c.id)} icon={<Trash2 className="size-4" aria-hidden />}>Remove</Button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-[var(--text-muted)]">No family contacts yet.</p>}
          {!full ? (
            <form noValidate className="grid gap-3 sm:grid-cols-[1fr_1fr_8rem_auto] sm:items-end" onSubmit={handleSubmit((v) => add.mutate(v))}>
              <Field label="Name" htmlFor="fam-name" error={errors.name?.message}><Input id="fam-name" {...register('name')} /></Field>
              <Field label="Mobile" htmlFor="fam-phone" error={errors.phone?.message}><Input id="fam-phone" type="tel" inputMode="tel" {...register('phone')} /></Field>
              <Field label="Relation" htmlFor="fam-rel"><Input id="fam-rel" placeholder="e.g. son" {...register('relation')} /></Field>
              <Button type="submit" loading={add.isPending} icon={<UserPlus className="size-4" aria-hidden />}>Add</Button>
            </form>
          ) : <p className="text-xs text-[var(--text-faint)]">You have added the maximum of {q.data.max} contacts.</p>}
          {(add.error || remove.error) && <FormError error={add.error ?? remove.error} />}
          <p className="text-xs text-[var(--text-faint)]">Only add people who agree to receive these messages.</p>
        </div>
      )}
    </Card>
  );
}
