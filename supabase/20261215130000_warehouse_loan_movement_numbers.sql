create or replace function public.warehouse_loan_movement_number()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_label text;
  v_loan_id text;
  v_loan_number text;
begin
  if new.movement_type not in ('LOAN_OUT', 'LOAN_RETURN') then
    return new;
  end if;

  v_label := case when new.movement_type = 'LOAN_OUT'
    then new.to_location_label else new.from_location_label end;
  v_loan_id := substring(v_label from '^Peminjaman ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if v_loan_id is null then
    return new;
  end if;

  select loan_number into v_loan_number
  from public.warehouse_loans
  where id = v_loan_id::uuid;

  if v_loan_number is not null then
    if new.movement_type = 'LOAN_OUT' then
      new.to_location_label := 'Peminjaman ' || v_loan_number;
    else
      new.from_location_label := 'Peminjaman ' || v_loan_number;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists warehouse_loan_movement_number_trigger on public.warehouse_storage_movements;
create trigger warehouse_loan_movement_number_trigger
before insert or update of from_location_label, to_location_label
on public.warehouse_storage_movements
for each row execute function public.warehouse_loan_movement_number();

update public.warehouse_storage_movements movement
set to_location_label = 'Peminjaman ' || loan.loan_number
from public.warehouse_loans loan
where movement.movement_type = 'LOAN_OUT'
  and movement.to_location_label = 'Peminjaman ' || loan.id::text;

update public.warehouse_storage_movements movement
set from_location_label = 'Peminjaman ' || loan.loan_number
from public.warehouse_loans loan
where movement.movement_type = 'LOAN_RETURN'
  and movement.from_location_label = 'Peminjaman ' || loan.id::text;
