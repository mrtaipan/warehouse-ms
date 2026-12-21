begin;

alter table public.shopee_order_cache
  add column finance_gross numeric(20, 2),
  add column finance_fees numeric(20, 2),
  add column finance_estimated numeric(20, 2),
  add column finance_checked_at timestamptz;

create table public.shopee_finance_releases (
  environment text not null,
  shop_id text not null,
  order_sn text not null,
  released_amount numeric(20, 2) not null,
  released_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (environment, shop_id, order_sn),
  foreign key (environment, shop_id)
    references public.shopee_connections (environment, shop_id) on delete cascade
);

create table public.shopee_finance_release_coverage (
  environment text not null,
  shop_id text not null,
  day date not null,
  completed_at timestamptz not null default now(),
  primary key (environment, shop_id, day),
  foreign key (environment, shop_id)
    references public.shopee_connections (environment, shop_id) on delete cascade
);

alter table public.shopee_finance_releases enable row level security;
alter table public.shopee_finance_release_coverage enable row level security;
revoke all on public.shopee_finance_releases from anon, authenticated;
revoke all on public.shopee_finance_release_coverage from anon, authenticated;
grant select, insert, update on public.shopee_finance_releases to service_role;
grant select, insert, update on public.shopee_finance_release_coverage to service_role;

create policy shopee_finance_releases_service_role
  on public.shopee_finance_releases for all to service_role
  using (true) with check (true);
create policy shopee_finance_release_coverage_service_role
  on public.shopee_finance_release_coverage for all to service_role
  using (true) with check (true);

create function public.shopee_finance_snapshot(
  p_environment text, p_shop_id text, p_from date, p_to date
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with daily as (
    select (o.created_at at time zone 'Asia/Jakarta')::date as day,
      coalesce(sum(o.finance_gross), 0)::numeric as gross,
      coalesce(sum(o.finance_fees), 0)::numeric as fees,
      coalesce(sum(r.released_amount), 0)::numeric as released,
      coalesce(sum(o.finance_estimated) filter (where r.order_sn is null), 0)::numeric as potential,
      count(*) filter (where o.finance_checked_at is null)::integer as awaiting_details,
      count(*) filter (where o.finance_checked_at is not null and o.finance_gross is null)::integer as unavailable_details
    from public.shopee_order_cache o
    left join public.shopee_finance_releases r
      on r.environment = o.environment and r.shop_id = o.shop_id and r.order_sn = o.order_sn
    where o.environment = p_environment and o.shop_id = p_shop_id
      and o.status not in ('CANCELLED', 'UNPAID')
      and o.created_at >= (p_from::timestamp at time zone 'Asia/Jakarta')
      and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Jakarta')
    group by 1
  ), points as (
    select d.day::date as day, coalesce(a.gross, 0) as gross,
      coalesce(a.fees, 0) as fees, coalesce(a.released, 0) as released,
      coalesce(a.potential, 0) as potential,
      coalesce(a.awaiting_details, 0) as awaiting_details,
      coalesce(a.unavailable_details, 0) as unavailable_details
    from generate_series(p_from, p_to, interval '1 day') as d(day)
    left join daily a on a.day = d.day::date
  )
  select jsonb_build_object(
    'days', coalesce((select jsonb_agg(jsonb_build_object(
      'date', day::text, 'gross', gross, 'fees', fees,
      'released', released, 'potential', potential
    ) order by day) from points), '[]'::jsonb),
    'totals', jsonb_build_object(
      'gross', coalesce((select sum(gross) from points), 0),
      'fees', coalesce((select sum(fees) from points), 0),
      'released', coalesce((select sum(released) from points), 0),
      'potential', coalesce((select sum(potential) from points), 0)
    ),
    'awaitingDetails', coalesce((select sum(awaiting_details) from points), 0),
    'unavailableDetails', coalesce((select sum(unavailable_details) from points), 0)
  );
$$;

revoke all on function public.shopee_finance_snapshot(text, text, date, date)
  from public, anon, authenticated;
grant execute on function public.shopee_finance_snapshot(text, text, date, date)
  to service_role;

create function public.shopee_finance_store_details(
  p_environment text, p_shop_id text, p_rows jsonb
) returns integer language sql security invoker set search_path = '' as $$
  with changed as (
    update public.shopee_order_cache o
    set finance_gross = r.gross,
      finance_fees = r.fees,
      finance_estimated = r.estimated,
      finance_checked_at = now()
    from jsonb_to_recordset(p_rows) as r(
      "orderSn" text, gross numeric, fees numeric, estimated numeric
    )
    where o.environment = p_environment and o.shop_id = p_shop_id
      and o.order_sn = r."orderSn"
    returning 1
  )
  select count(*)::integer from changed;
$$;

revoke all on function public.shopee_finance_store_details(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.shopee_finance_store_details(text, text, jsonb)
  to service_role;

commit;
