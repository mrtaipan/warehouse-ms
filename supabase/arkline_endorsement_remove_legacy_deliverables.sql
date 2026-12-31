begin;
CREATE OR REPLACE FUNCTION public.submit_arkline_endorsement(p_id uuid, p_draft jsonb, p_items jsonb, p_files jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 payment_amount numeric;
 create_payment boolean:=coalesce((p_draft->>'createPayment')::boolean,false);
 actor uuid:=auth.uid(); actor_email text; existing public.arkline_endorsements%rowtype;
 deliverable_entry jsonb; deliverable_master public.arkline_dir_deliverables%rowtype; sow_text text:='';
 entry jsonb; attachment jsonb; product text; qty_value integer; unit_value numeric;
 waybill bigint; payment bigint; invoice text; resi text; prefix text; seq bigint;
 item_description text:=''; package_value numeric:=0; category bigint;
 local_date date:=(now() at time zone 'Asia/Jakarta')::date;
begin
 select email into actor_email from public.dir_user_profiles where authenticated_id=actor and role='admin';
 if actor is null or actor_email is null then raise exception 'Admin access required'; end if;
 if p_id is null then raise exception 'Registration ID required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into existing from public.arkline_endorsements where id=p_id;
 if found then
   if existing.created_by<>actor then raise exception 'Registration belongs to another user'; end if;
   return jsonb_build_object('id',existing.id,'payment_id',existing.payment_id,'waybill_id',existing.waybill_id);
 end if;
 if p_draft->'deliverableQuantities' is null or jsonb_typeof(p_draft->'deliverableQuantities')<>'array' then
   raise exception 'Add structured deliverable quantities';
 end if;
 if jsonb_array_length(p_draft->'deliverableQuantities')=0 or jsonb_array_length(p_draft->'deliverableQuantities')>100 then raise exception 'Add between 1 and 100 deliverable types'; end if;
 if (select count(*)<>count(distinct value->>'deliverable_id') from jsonb_array_elements(p_draft->'deliverableQuantities')) then raise exception 'Duplicate deliverable type'; end if;
 for deliverable_entry in select value from jsonb_array_elements(p_draft->'deliverableQuantities') loop
   if coalesce(deliverable_entry->>'qty','') !~ '^[0-9]+$' or (deliverable_entry->>'qty')::integer<=0 then raise exception 'Deliverable quantity must be a positive whole number'; end if;
   select * into deliverable_master from public.arkline_dir_deliverables where id=(deliverable_entry->>'deliverable_id')::uuid and is_active for share;
   if not found then raise exception 'Deliverable type is unavailable'; end if;
   sow_text:=sow_text || case when sow_text='' then '' else E'\n' end || deliverable_master.code || ' - ' || deliverable_master.name || ': ' || (deliverable_entry->>'qty');
 end loop;
 p_draft:=jsonb_set(p_draft,'{sow}',to_jsonb(sow_text));
 foreach product in array array['recipient','username','phone','address','sow','courier'] loop
   if nullif(btrim(p_draft->>product),'') is null then raise exception 'Required field: %',product; end if;
 end loop;

 if coalesce(p_draft->>'fee','') !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception 'Invalid endorsement fee'; end if;
 if create_payment then
   foreach product in array array['account','bank','accountNumber'] loop
     if nullif(btrim(p_draft->>product),'') is null then raise exception 'Required payment field: %',product; end if;
   end loop;
   if (p_draft->>'fee')::numeric<=0 then raise exception 'Endorsement fee must be greater than zero'; end if;
   if coalesce(p_draft->>'paymentAmount',p_draft->>'fee','') !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception 'Invalid payment amount'; end if;
   payment_amount:=coalesce(p_draft->>'paymentAmount',p_draft->>'fee')::numeric;
   if payment_amount<=0 or payment_amount>(p_draft->>'fee')::numeric then raise exception 'Payment amount must be positive and not exceed endorsement fee'; end if;
 if not coalesce((p_draft->>'autoInvoice')::boolean,false) and nullif(btrim(p_draft->>'invoice'),'') is null then raise exception 'Invoice number required'; end if;
 select id into category from public.dir_reimbursement_categories where is_active and upper(replace(name,' ','')) in ('KOL/ENDORSE','KOL/ENDORSED') order by id limit 1;
 if category is null then raise exception 'KOL/ENDORSE category is unavailable'; end if;
 end if;
 if not exists(select 1 from public.delivery_courier where nama=p_draft->>'courier' and is_active is distinct from false) then raise exception 'Invalid courier'; end if;
 if nullif(p_draft->>'service','') is not null and not exists(select 1 from public.delivery_courier_subclass where courier_name=p_draft->>'courier' and courier_service=p_draft->>'service' and is_active is distinct from false) then raise exception 'Invalid courier service'; end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 or jsonb_array_length(p_items)>100 then raise exception 'Add between 1 and 100 product lines'; end if;
 for entry in select value from jsonb_array_elements(p_items) loop
   select nama_produk into product from public.arkline_dir_products where sku_induk=entry->>'sku' and is_active is distinct from false limit 1;
   if product is null then raise exception 'Invalid product SKU'; end if;
   if coalesce(entry->>'size','') not in ('XS','S','M','L','XL','XXL','One Size') then raise exception 'Invalid size'; end if;
   if coalesce(entry->>'qty','') !~ '^[0-9]+$' then raise exception 'Invalid quantity'; end if;
   qty_value:=(entry->>'qty')::integer;
   if coalesce(entry->>'productValue','') !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception 'Product value is required'; end if;
   unit_value:=nullif(entry->>'productValue','')::numeric;
   if qty_value<=0 or unit_value is null or unit_value<0 then raise exception 'Qty and product value are required'; end if;
   package_value:=package_value+qty_value*unit_value;
   item_description:=item_description || case when item_description='' then '' else E'\n' end || (entry->>'sku') || ' | ' || product || ' | ' || (entry->>'size') || ' x ' || qty_value;
 end loop;
 -- Serialize numbering with existing manual-waybill inserts.
 lock table public.delivery_resi_manual in share row exclusive mode;
 prefix:='AMAN'||(array['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'])[extract(month from local_date)::integer]||extract(year from local_date)::text||'-';
 select coalesce(max(substring(resi_manual from length(prefix)+1)::bigint),0)+1 into seq
 from public.delivery_resi_manual where left(resi_manual,length(prefix))=prefix and substring(resi_manual from length(prefix)+1) ~ '^[0-9]+$';
 resi:=prefix||seq;
 insert into public.delivery_resi_manual(resi_manual,nama,no_hp,alamat,barang,harga_paket,nama_courier,layanan_courier,keterangan)
 values(resi,p_draft->>'recipient',p_draft->>'phone',p_draft->>'address',item_description,package_value::text,p_draft->>'courier',nullif(p_draft->>'service',''),'ARKLINE • ENDORSEMENT • '||(p_draft->>'username'))
 returning id into waybill;
 insert into public.arkline_endorsements(id,recipient_name,username,phone,address,notes,endorsement_fee,waybill_id,payment_id,created_by,created_at)
 values(p_id,p_draft->>'recipient',p_draft->>'username',p_draft->>'phone',p_draft->>'address',p_draft->>'notes',(p_draft->>'fee')::numeric,waybill,null,actor,now());
 if create_payment then
 insert into public.arkline_payment(payment_basis,invoice_number,category_id,amount,notes,account_name,bank_name,account_number,status,created_by,endorsement_id)
 values('NON_PO_BASED',case when coalesce((p_draft->>'autoInvoice')::boolean,false) then null else upper(btrim(p_draft->>'invoice')) end,
 category,payment_amount,'Endorsement: '||(p_draft->>'username')||E'\nSoW: '||(p_draft->>'sow')||E'\n'||coalesce(p_draft->>'notes',''),
 upper(p_draft->>'account'),upper(p_draft->>'bank'),p_draft->>'accountNumber','SUBMITTED',actor_email,p_id)
 returning id,invoice_number into payment,invoice;
 end if;
 if create_payment then update public.arkline_endorsements set payment_id=payment where id=p_id; end if;
 insert into public.arkline_endorsement_deliverables(endorsement_id,deliverable_id,qty)
 select p_id,(value->>'deliverable_id')::uuid,(value->>'qty')::integer
 from jsonb_array_elements(p_draft->'deliverableQuantities');
 for entry in select value from jsonb_array_elements(p_items) loop
   select nama_produk into product from public.arkline_dir_products where sku_induk=entry->>'sku' limit 1;
   insert into public.arkline_endorsement_items(endorsement_id,sku,product_name,size,qty,unit_value)
   values(p_id,entry->>'sku',product,entry->>'size',(entry->>'qty')::integer,(entry->>'productValue')::numeric);
 end loop;
 if p_files is null or jsonb_typeof(p_files)<>'array' then raise exception 'Invalid attachments'; end if;
 if not create_payment and jsonb_array_length(p_files)>0 then raise exception 'Attachments require a payment request'; end if;
 for attachment in select value from jsonb_array_elements(p_files) loop
   if attachment->>'path' is null or left(attachment->>'path',length('endorsements/'||actor||'/'||p_id||'/')) <> 'endorsements/'||actor||'/'||p_id||'/' then raise exception 'Invalid attachment path'; end if;
   if not exists(select 1 from storage.objects where bucket_id='arkline-payments' and name=attachment->>'path') then raise exception 'Attachment not uploaded'; end if;
   insert into public.arkline_payment_attachments(payment_id,storage_bucket,storage_path,file_name,mime_type,file_size,uploaded_by)
   values(payment,'arkline-payments',attachment->>'path',attachment->>'name',attachment->>'type',(attachment->>'size')::bigint,actor_email);
 end loop;
 return jsonb_build_object('id',p_id,'payment_id',payment,'waybill_id',waybill,'invoice_number',invoice,'waybill_number',resi);
end; $function$;
alter table public.arkline_endorsements drop column deliverables;
commit;
