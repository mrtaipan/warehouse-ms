begin;

do $migration$
declare
  v_signature text;
  v_definition text;
  v_old_role text := 'profile.role = ''qc_coordinator''';
  v_new_role text := 'profile.role in (''qc_coordinator'', ''admin'')';
  v_old_message text := 'Authorized Issue only by QC Coordinator';
  v_new_message text := 'Authorized Issue only by QC Coordinator or Admin';
begin
  foreach v_signature in array array[
    'public.issue_warehouse_loan_item_reject(uuid, uuid[], integer)',
    'public.complete_arkline_restock_from_reject(uuid, uuid[], integer, text, text)'
  ] loop
    select pg_catalog.pg_get_functiondef(v_signature::regprocedure) into v_definition;
    v_definition := pg_catalog.replace(v_definition, v_old_role, v_new_role);
    v_definition := pg_catalog.replace(v_definition, v_old_message, v_new_message);
    if pg_catalog.strpos(v_definition, v_new_role) = 0 or pg_catalog.strpos(v_definition, v_new_message) = 0 then
      raise exception 'Admin authorization update did not apply to %', v_signature;
    end if;
    execute v_definition;
  end loop;
end;
$migration$;

notify pgrst, 'reload schema';
commit;
