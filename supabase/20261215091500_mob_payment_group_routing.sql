begin;

drop policy if exists "mob_payment_insert" on public.mob_payment;
create policy "mob_payment_insert"
on public.mob_payment
for insert to authenticated
with check (
  public.mob_payment_is_hrga()
  or (
    employee_authenticated_id = auth.uid()
    and exists (
      select 1
      from public.dir_user_profiles profile
      where (
          profile.authenticated_id = auth.uid()
          or lower(coalesce(profile.email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
        )
        and upper(btrim(coalesce(profile."group", ''))) not like '%ARK%'
    )
  )
);

commit;
