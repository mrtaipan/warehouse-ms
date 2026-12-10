-- Keep Stock Replenishment current when a loan is requested, edited, or issued.
begin;

drop trigger if exists warehouse_loan_restock_broadcast on public.warehouse_loans;
create trigger warehouse_loan_restock_broadcast
after insert or update or delete on public.warehouse_loans
for each statement execute function public.broadcast_warehouse_ms_change('warehouse:restock');

drop trigger if exists warehouse_loan_item_restock_broadcast on public.warehouse_loan_items;
create trigger warehouse_loan_item_restock_broadcast
after insert or update or delete on public.warehouse_loan_items
for each statement execute function public.broadcast_warehouse_ms_change('warehouse:restock');

commit;
