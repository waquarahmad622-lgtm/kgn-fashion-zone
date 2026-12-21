-- Retain Botbiz's accepted workflow execution ID for later reconciliation.
-- This is not a WhatsApp message ID or evidence of delivered/read status.
-- The default preserves existing callers that still supply five arguments.
drop function public.kgn_finish_order_whatsapp(uuid,text,uuid,text,smallint);

create function public.kgn_finish_order_whatsapp(
  p_order_id uuid, p_audience text, p_claim uuid, p_result text, p_http_status smallint,
  p_provider_reference text default null
)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_result is null or p_result not in ('accepted','review','rejected','retry') then
    raise exception 'Invalid dispatch result';
  end if;
  if p_provider_reference is not null and (
    p_result <> 'accepted' or
    p_provider_reference !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  ) then
    raise exception 'Invalid provider reference';
  end if;
  update private.kgn_order_whatsapp_outbox j
  set dispatch_state = case when p_result = 'retry' and j.attempts < 3 then 'queued'
        when p_result = 'retry' then 'rejected' else p_result end,
      dispatch_claim = null,
      last_http_status = p_http_status,
      submitted_at = case when p_result = 'accepted' then now() else null end,
      provider_reference = case when p_result = 'accepted'
        then coalesce(p_provider_reference, j.provider_reference) else j.provider_reference end,
      next_attempt_at = case when p_result = 'retry' then now() + j.attempts * interval '2 minutes'
        else j.next_attempt_at end
  where j.order_id = p_order_id and j.audience = p_audience
    and j.dispatch_claim = p_claim and j.dispatch_state = 'sending';
  return found;
end
$$;

revoke all on function public.kgn_finish_order_whatsapp(uuid,text,uuid,text,smallint,text)
  from public, anon, authenticated;
grant execute on function public.kgn_finish_order_whatsapp(uuid,text,uuid,text,smallint,text)
  to service_role;
