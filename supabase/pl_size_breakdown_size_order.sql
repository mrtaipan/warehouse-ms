-- Preserve the staff-defined size sequence within each PL model variation.
alter table public.pl_size_breakdown
  add column if not exists size_order integer;

with ordered_sizes as (
  select
    id,
    row_number() over (
      partition by inbound_id, product_model_variant_id, pl_detail_seq
      order by id
    ) as position
  from public.pl_size_breakdown
)
update public.pl_size_breakdown as breakdown
set size_order = ordered_sizes.position
from ordered_sizes
where breakdown.id = ordered_sizes.id
  and breakdown.size_order is null;

alter table public.pl_size_breakdown
  drop constraint if exists pl_size_breakdown_size_order_check;

alter table public.pl_size_breakdown
  add constraint pl_size_breakdown_size_order_check
  check (size_order is null or size_order >= 1);

comment on column public.pl_size_breakdown.size_order is
  'Display order of sizes within one PL model variation; independent of detail_order.';
