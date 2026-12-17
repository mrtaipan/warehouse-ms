-- Run after the Arkline reject source and Other source scripts.
-- Preserve the installed function and its permissions; remove only the untracked branch.
do $patch$
declare
  v_function regprocedure := 'public.register_arkline_rejection_storage_item(text,text,text,text,uuid,integer,date,text,text,text,bigint,uuid)'::regprocedure;
  v_definition text;
  v_start integer;
  v_end integer;
begin
  select pg_get_functiondef(v_function) into v_definition;
  if strpos(v_definition, 'Register the matching SKU and size in Shelving first') > 0 then
    return;
  end if;

  v_start := strpos(v_definition, '    if p_source_warehouse_storage_id is null then');
  if v_start = 0 then raise exception 'Unexpected Arkline reject function: source check not found'; end if;
  v_end := strpos(substr(v_definition, v_start), E'    else\n      select * into v_storage');
  if v_end = 0 then raise exception 'Unexpected Arkline reject function: source branch not found'; end if;

  v_definition := left(v_definition, v_start - 1)
    || E'    if p_source_warehouse_storage_id is null then\n      raise exception ''Register the matching SKU and size in Shelving first'';\n'
    || substr(v_definition, v_start + v_end - 1);
  execute v_definition;
end;
$patch$;
