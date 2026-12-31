begin;
lock table public.arkline_payment in share row exclusive mode;

create table if not exists public.arkline_payment_invoice_counters (
  prefix text primary key,
  last_number bigint not null check (last_number >= 0)
);
alter table public.arkline_payment_invoice_counters enable row level security;
-- Only the owner-run trigger accesses counters; no client role needs privileges.
revoke all on public.arkline_payment_invoice_counters from public, anon, authenticated;

insert into public.arkline_payment_invoice_counters(prefix, last_number)
select regexp_replace(invoice_number, '-[0-9]+$', ''),
       max(substring(invoice_number from '-([0-9]+)$')::bigint)
from public.arkline_payment
where invoice_number ~ '^INV-[IVX]+[0-9]{2}-[0-9]+$'
group by 1
on conflict (prefix) do update
set last_number = greatest(arkline_payment_invoice_counters.last_number, excluded.last_number);

create unique index if not exists arkline_payment_internal_invoice_unique
on public.arkline_payment(invoice_number)
where invoice_number ~ '^INV-[IVX]+[0-9]{2}-[0-9]+$';

create or replace function public.assign_arkline_payment_internal_invoice()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  local_date date := (statement_timestamp() at time zone 'Asia/Jakarta')::date;
  invoice_prefix text;
  next_number bigint;
begin
  if new.invoice_number is null or btrim(new.invoice_number) = '' then
    if tg_op <> 'INSERT' or new.payment_basis <> 'NON_PO_BASED' then
      raise exception 'Invoice number is required';
    end if;
    invoice_prefix := 'INV-' ||
      (array['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'])[extract(month from local_date)::integer] ||
      to_char(local_date, 'YY');
    insert into public.arkline_payment_invoice_counters(prefix, last_number)
    values (invoice_prefix, 1)
    on conflict (prefix) do update
      set last_number = arkline_payment_invoice_counters.last_number + 1
    returning last_number into next_number;
    new.invoice_number := invoice_prefix || '-' ||
      lpad(next_number::text, greatest(3, length(next_number::text)), '0');
  elsif new.invoice_number ~ '^INV-[IVX]+[0-9]{2}-[0-9]+$' then
    -- Keep the counter ahead of manually entered internal-format numbers too.
    invoice_prefix := regexp_replace(new.invoice_number, '-[0-9]+$', '');
    next_number := substring(new.invoice_number from '-([0-9]+)$')::bigint;
    insert into public.arkline_payment_invoice_counters(prefix, last_number)
    values (invoice_prefix, next_number)
    on conflict (prefix) do update
      set last_number = greatest(arkline_payment_invoice_counters.last_number, excluded.last_number);
  end if;
  return new;
end;
$$;
revoke all on function public.assign_arkline_payment_internal_invoice() from public, anon, authenticated;
drop trigger if exists arkline_payment_internal_invoice on public.arkline_payment;
create trigger arkline_payment_internal_invoice
before insert or update of invoice_number on public.arkline_payment
for each row execute function public.assign_arkline_payment_internal_invoice();
commit;
