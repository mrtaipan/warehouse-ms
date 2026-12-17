-- Product-loan fallback for Arkline reject storage. Apply after
-- warehouse_loans.sql, warehouse_loan_other_source.sql, and reject_storage_outbound.sql.

alter table public.warehouse_loan_items
  add column if not exists source_arkline_reject_line_id uuid
    references public.arkline_qc_rejection_storage_lines(id) on delete restrict;

create index if not exists warehouse_loan_items_reject_issue_idx
  on public.warehouse_loan_items (source_arkline_reject_line_id)
  where event_type = 'ISSUE' and source_arkline_reject_line_id is not null;

alter table public.warehouse_loan_items
  drop constraint if exists warehouse_loan_items_source_type_check;

alter table public.warehouse_loan_items
  add constraint warehouse_loan_items_source_type_check
  check (source_type in ('STORAGE', 'PL_QUEUE', 'OTHER', 'REJECT_KOLI'));

create or replace function public.list_warehouse_loan_reject_sources(p_item_id uuid)
returns table (
  koli_number text,
  source_ids uuid[],
  available_qty bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_request public.warehouse_loan_items%rowtype;
begin
  if (select auth.uid()) is null or not public.warehouse_loan_can_manage() then
    raise exception 'Not allowed to view loan sources';
  end if;

  select * into v_request
  from public.warehouse_loan_items
  where id = p_item_id and event_type = 'REQUEST';
  if not found then raise exception 'Loan item not found'; end if;

  return query
  with line_balances as (
    select
      line.id,
      batch.storage_number,
      greatest(line.qty::bigint - coalesce(released.qty, 0), 0) as available
    from public.arkline_qc_rejection_storage_lines line
    join public.arkline_qc_rejection_storage_batches batch
      on batch.id = line.storage_batch_id
    left join lateral (
      select sum(outbound.qty)::bigint as qty
      from public.warehouse_reject_storage_outbounds outbound
      where outbound.arkline_line_id = line.id
    ) released on true
    where batch.status = 'STORED'
      and upper(pg_catalog.regexp_replace(coalesce(batch.sku_induk, ''), '[^A-Z0-9]', '', 'g')) =
        upper(pg_catalog.regexp_replace(coalesce(v_request.sku_id, ''), '[^A-Z0-9]', '', 'g'))
      and public.warehouse_sizes_match(line.size, v_request.size, null)
  ), koli_balances as (
    select
      balance.storage_number,
      array_agg(balance.id order by balance.id) as ids,
      sum(balance.available)::bigint as qty
    from line_balances balance
    where balance.available > 0
    group by balance.storage_number
  )
  select balance.storage_number, balance.ids, balance.qty
  from koli_balances balance
  order by
    case when coalesce((substring(balance.storage_number from '([0-9]+)[[:space:]]*$'))::bigint, -1) = 48 then 0 else 1 end,
    coalesce((substring(balance.storage_number from '([0-9]+)[[:space:]]*$'))::bigint, -1) desc,
    balance.storage_number desc;
end;
$$;

revoke all on function public.list_warehouse_loan_reject_sources(uuid) from public, anon;
grant execute on function public.list_warehouse_loan_reject_sources(uuid) to authenticated;

create or replace function public.issue_warehouse_loan_item_reject(
  p_item_id uuid,
  p_source_ids uuid[],
  p_qty integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.warehouse_loan_items%rowtype;
  v_loan public.warehouse_loans%rowtype;
  v_source_ids uuid[];
  v_source record;
  v_issued integer;
  v_cancelled integer;
  v_available bigint;
  v_remaining integer := p_qty;
  v_take integer;
  v_koli_number text;
  v_source_label text;
  v_email text := coalesce(nullif((select auth.jwt()) ->> 'email', ''), (select auth.uid())::text);
  v_issue_id uuid;
  v_first_issue_id uuid;
begin
  if (select auth.uid()) is null or not exists (
    select 1
    from public.dir_user_profiles profile
    where profile.authenticated_id = (select auth.uid())
      and profile.role in ('qc_coordinator', 'admin')
  ) then
    raise exception 'Authorized Issue only by QC Coordinator';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Qty must be positive'; end if;
  if p_source_ids is null or cardinality(p_source_ids) = 0 then
    raise exception 'Choose a reject koli source';
  end if;

  select array_agg(source_id order by source_id) into v_source_ids
  from (select distinct unnest(p_source_ids) as source_id) selected;

  select * into v_request
  from public.warehouse_loan_items
  where id = p_item_id and event_type = 'REQUEST'
  for update;
  if not found then raise exception 'Loan item not found'; end if;

  select * into v_loan
  from public.warehouse_loans
  where id = v_request.loan_id
  for update;

  select
    coalesce(sum(qty) filter (where event_type = 'ISSUE'), 0),
    coalesce(sum(qty) filter (where event_type = 'CANCEL_REQUEST'), 0)
  into v_issued, v_cancelled
  from public.warehouse_loan_items
  where request_item_id = p_item_id;

  if v_issued + v_cancelled + p_qty > v_request.qty then
    raise exception 'Qty exceeds requested amount';
  end if;

  perform line.id
  from public.arkline_qc_rejection_storage_lines line
  where line.id = any(v_source_ids)
  order by line.id
  for update;

  if (select count(*) from public.arkline_qc_rejection_storage_lines line where line.id = any(v_source_ids)) <> cardinality(v_source_ids) then
    raise exception 'Reject storage source was not found';
  end if;

  if exists (
    select 1
    from public.arkline_qc_rejection_storage_lines line
    join public.arkline_qc_rejection_storage_batches batch on batch.id = line.storage_batch_id
    where line.id = any(v_source_ids)
      and (
        batch.status <> 'STORED'
        or upper(pg_catalog.regexp_replace(coalesce(batch.sku_induk, ''), '[^A-Z0-9]', '', 'g')) <>
          upper(pg_catalog.regexp_replace(coalesce(v_request.sku_id, ''), '[^A-Z0-9]', '', 'g'))
        or not public.warehouse_sizes_match(line.size, v_request.size, null)
      )
  ) then
    raise exception 'Reject source product or size differs from request';
  end if;

  select min(batch.storage_number), count(distinct batch.storage_number)
  into v_koli_number, v_issued
  from public.arkline_qc_rejection_storage_lines line
  join public.arkline_qc_rejection_storage_batches batch on batch.id = line.storage_batch_id
  where line.id = any(v_source_ids);
  if v_issued <> 1 then raise exception 'Choose sources from one reject koli'; end if;

  select coalesce(sum(greatest(line.qty::bigint - coalesce(released.qty, 0), 0)), 0)
  into v_available
  from public.arkline_qc_rejection_storage_lines line
  left join lateral (
    select sum(outbound.qty)::bigint as qty
    from public.warehouse_reject_storage_outbounds outbound
    where outbound.arkline_line_id = line.id
  ) released on true
  where line.id = any(v_source_ids);
  if v_available < p_qty then
    raise exception 'Only % unit(s) remain in the selected reject koli', v_available;
  end if;

  v_source_label := 'Reject Storage / ' ||
    case when v_koli_number ~* '^koli([[:space:]]|$)' then v_koli_number else 'Koli ' || v_koli_number end;

  for v_source in
    select
      line.id,
      greatest(line.qty - coalesce(released.qty, 0), 0)::integer as available
    from public.arkline_qc_rejection_storage_lines line
    left join lateral (
      select sum(outbound.qty)::integer as qty
      from public.warehouse_reject_storage_outbounds outbound
      where outbound.arkline_line_id = line.id
    ) released on true
    where line.id = any(v_source_ids)
    order by line.id
  loop
    exit when v_remaining = 0;
    v_take := least(v_remaining, v_source.available);
    if v_take > 0 then
      insert into public.warehouse_reject_storage_outbounds
        (arkline_line_id, qty, reason, destination, released_by)
      values
        (v_source.id, v_take, 'Product loan issue', 'Product Loan ' || left(v_loan.id::text, 8), v_email);

      insert into public.warehouse_loan_items (
        loan_id, request_item_id, event_type, sku_id, item_name, size,
        category_id, brand_code, qty, source_type, source_arkline_reject_line_id,
        source_label, actor_id, actor_email
      ) values (
        v_loan.id, p_item_id, 'ISSUE', v_request.sku_id, v_request.item_name, v_request.size,
        v_request.category_id, v_request.brand_code, v_take, 'REJECT_KOLI', v_source.id,
        v_source_label, (select auth.uid()), v_email
      ) returning id into v_issue_id;

      v_first_issue_id := coalesce(v_first_issue_id, v_issue_id);
      v_remaining := v_remaining - v_take;
    end if;
  end loop;

  if v_remaining > 0 then
    raise exception 'Reject koli balance changed; refresh and try again';
  end if;

  perform public.warehouse_loan_refresh_status(v_loan.id);
  return v_first_issue_id;
end;
$$;

revoke all on function public.issue_warehouse_loan_item_reject(uuid, uuid[], integer) from public, anon;
grant execute on function public.issue_warehouse_loan_item_reject(uuid, uuid[], integer) to authenticated;

notify pgrst, 'reload schema';
