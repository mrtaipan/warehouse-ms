-- Run in a test database or SQL Editor. All test records and stock tasks roll back.
begin;
do $$
declare actor uuid; sku text; courier text; vt uuid; cat bigint;
 rid uuid:=gen_random_uuid(); draft jsonb; items jsonb; result jsonb; pid bigint;
begin
 select authenticated_id into actor from public.dir_user_profiles where role='admin' and authenticated_id is not null limit 1;
 if actor is null then raise exception 'Test requires an admin profile'; end if;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 select id into vt from public.arkline_dir_deliverables where code='VT';
 select id into cat from public.dir_reimbursement_categories where upper(replace(name,' ',''))='KOL/ENDORSE' limit 1;
 select sku_induk into sku from public.arkline_dir_products where is_active is distinct from false limit 1;
 select nama into courier from public.delivery_courier where is_active is distinct from false limit 1;
 draft:=jsonb_build_object('recipient','ROLLBACK TEST','username','payment-link-test','phone','+62800000000','address','TEST','courier',courier,'fee','1000','createPayment',false,'deliverableQuantities',jsonb_build_array(jsonb_build_object('deliverable_id',vt,'qty',1)));
 items:=jsonb_build_array(jsonb_build_object('sku',sku,'size','M','qty','1','productValue','100'));
 result:=public.submit_arkline_endorsement(rid,draft,items);
 if not exists(select 1 from public.list_arkline_endorsement_payment_options() where id=rid and remaining_amount=1000) then raise exception 'New endorsement missing'; end if;
 insert into public.arkline_payment(endorsement_id,payment_basis,invoice_number,category_id,amount,account_name,bank_name,account_number,status)
 values(rid,'NON_PO_BASED',null,cat,300,'TEST','TEST','123','SUBMITTED') returning id into pid;
 if not exists(select 1 from public.list_arkline_endorsement_payment_options() where id=rid and remaining_amount=700) then raise exception 'Submitted DP not counted'; end if;
 if not exists(select 1 from public.list_arkline_endorsement_payment_options(pid) where id=rid and remaining_amount=1000) then raise exception 'Edit did not exclude own payment'; end if;
 insert into public.arkline_payment(endorsement_id,payment_basis,invoice_number,category_id,amount,account_name,bank_name,account_number,status)
 values(rid,'NON_PO_BASED',null,cat,700,'TEST','TEST','123','APPROVED');
 if exists(select 1 from public.list_arkline_endorsement_payment_options() where id=rid) then raise exception 'Fully submitted endorsement still offered'; end if;
 begin
   insert into public.arkline_payment(endorsement_id,payment_basis,invoice_number,category_id,amount,account_name,bank_name,account_number,status)
   values(rid,'NON_PO_BASED',null,cat,1,'TEST','TEST','123','SUBMITTED');
   raise exception 'Over-submission accepted';
 exception when others then if sqlerrm not like 'Payment exceeds remaining endorsement fee.%' then raise; end if;
 end;
 update public.arkline_payment set status='PAID' where id=pid;
 if exists(select 1 from public.list_arkline_endorsement_payment_options() where id=rid) then raise exception 'Paid payment freed budget'; end if;
 update public.arkline_payment set status='NEED_REVISION' where id=pid;
 if not exists(select 1 from public.list_arkline_endorsement_payment_options() where id=rid and remaining_amount=300) then raise exception 'Revision did not release reservation'; end if;
end $$;
rollback;
