alter table public.roundsai_live_settings
  drop constraint roundsai_live_settings_workflow_check,
  add constraint roundsai_live_settings_workflow_check check (
    workflow in ('hpi','progress','consult','admission','icu','discharge','summary','presentation','headsup','learning')
    or (workflow ~ '^custom-[0-9a-f]{32}$'
        and (
          (revision = 0 and config = '{}'::jsonb)
          or ((config->>'baseType' in ('progress','admission','icu','consult')
                and char_length(btrim(config->>'name')) between 1 and 80) is true)
        ))
  );

create or replace function public.roundsai_admin_document_write(p_id text, p_payload jsonb, p_revision integer)
returns boolean
language plpgsql
set search_path = public
as $function$
declare changed integer;
begin
  if p_id !~ '^(profile:(hpi|progress|consult|admission|icu|discharge|summary|presentation|headsup|learning|custom-[0-9a-f]{32})|event:[a-f0-9-]{36})$'
     or octet_length(p_payload::text)>1000000 or p_revision<0 then
    raise exception 'Invalid document';
  end if;
  if p_revision=0 then
    insert into public.roundsai_admin_documents(id,payload) values(p_id,p_payload) on conflict do nothing;
  else
    update public.roundsai_admin_documents
    set payload=p_payload,revision=revision+1,updated_at=now() where id=p_id and revision=p_revision;
  end if;
  get diagnostics changed=row_count;
  return changed=1;
end;
$function$;
