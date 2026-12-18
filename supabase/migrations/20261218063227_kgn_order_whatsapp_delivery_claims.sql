-- Deliveries are claimed outside the order/payment transaction.
alter table private.kgn_order_whatsapp_outbox
  add column dispatch_state text not null default 'queued'
    check (dispatch_state in ('queued','sending','accepted','review','rejected')),
  add column dispatch_claim uuid,
  add column claimed_at timestamptz,
  add column next_attempt_at timestamptz not null default now(),
  add column attempts smallint not null default 0,
  add column last_http_status smallint;

create index kgn_whatsapp_outbox_ready
on private.kgn_order_whatsapp_outbox (next_attempt_at, queued_at)
where dispatch_state = 'queued' and submitted_at is null;

create table private.kgn_whatsapp_dispatch_clock (
  singleton boolean primary key default true check (singleton),
  last_dispatch bigint not null default 0
);
alter table private.kgn_whatsapp_dispatch_clock enable row level security;
revoke all on private.kgn_whatsapp_dispatch_clock from public, anon, authenticated;
insert into private.kgn_whatsapp_dispatch_clock default values;

create function public.kgn_claim_order_whatsapp(p_timestamp bigint,p_signature text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  key_text text;
  expected text;
begin
  if p_timestamp is null or abs(extract(epoch from clock_timestamp()) - p_timestamp::numeric) > 90
     or p_signature is null or p_signature !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '28000', message = 'Invalid dispatch request';
  end if;
  select decrypted_secret into key_text
    from vault.decrypted_secrets where name = 'kgn_whatsapp_order_cron';
  expected := encode(extensions.hmac('kgn-order-whatsapp:v1:' || p_timestamp, key_text, 'sha256'),'hex');
  if expected is null or expected <> p_signature then
    raise exception using errcode = '28000', message = 'Invalid dispatch request';
  end if;

  update private.kgn_whatsapp_dispatch_clock
    set last_dispatch = p_timestamp where singleton and last_dispatch < p_timestamp;
  if not found then return '[]'::jsonb; end if;

  -- A timed-out claim may already have been handed to WhatsApp. Do not resend it by assumption.
  update private.kgn_order_whatsapp_outbox set dispatch_state = 'review', dispatch_claim = null
  where dispatch_state = 'sending' and claimed_at < now() - interval '10 minutes';

  return (
    with routes as materialized (
      select replace(name,'kgn_whatsapp_order_','') as audience, decrypted_secret::jsonb as route
      from vault.decrypted_secrets
      where name in ('kgn_whatsapp_order_customer','kgn_whatsapp_order_staff')
    ), ready as (
      select j.order_id, j.audience, r.route,
        case when j.audience = 'staff' then r.route->>'recipient' else '91' || o.phone end as phone,
        case when j.audience = 'staff' then o.subtotal_paise
          else o.subtotal_paise + o.shipping_paise end as amount_paise
      from private.kgn_order_whatsapp_outbox j
      join public.kgn_orders o on o.id = j.order_id
      join routes r on r.audience = j.audience
      left join public.kgn_retailers dealer on dealer.user_id = o.retailer_user_id
      where o.payment_status = 'paid' and o.status <> 'cancelled'
        and j.dispatch_state = 'queued' and j.submitted_at is null and j.next_attempt_at <= now()
        and r.route->>'enabled' = 'true'
        and (
          (j.audience = 'staff' and (r.route->>'recipient') ~ '^91[6-9][0-9]{9}$')
          or (j.audience = 'customer' and o.whatsapp_receipt_consent_at is not null
            and o.phone = right(regexp_replace(dealer.phone,'[^0-9]','','g'),10))
        )
      order by j.next_attempt_at, j.queued_at, j.order_id, j.audience
      limit 8 for update of j skip locked
    ), claimed as (
      update private.kgn_order_whatsapp_outbox j
         set dispatch_state = 'sending', dispatch_claim = gen_random_uuid(),
             attempts = j.attempts + 1, claimed_at = now()
        from ready
       where j.order_id = ready.order_id and j.audience = ready.audience
      returning j.order_id, j.audience, j.dispatch_claim, ready.phone, ready.amount_paise, ready.route
    )
    select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) from claimed
  );
end
$$;

create function public.kgn_finish_order_whatsapp(
  p_order_id uuid, p_audience text, p_claim uuid, p_result text, p_http_status smallint
)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_result is null or p_result not in ('accepted','review','rejected','retry') then
    raise exception 'Invalid dispatch result';
  end if;
  update private.kgn_order_whatsapp_outbox j
  set dispatch_state = case when p_result = 'retry' and j.attempts < 3 then 'queued'
        when p_result = 'retry' then 'rejected' else p_result end,
      dispatch_claim = null,
      last_http_status = p_http_status,
      submitted_at = case when p_result = 'accepted' then now() else null end,
      next_attempt_at = case when p_result = 'retry' then now() + j.attempts * interval '2 minutes'
        else j.next_attempt_at end
  where j.order_id = p_order_id and j.audience = p_audience
    and j.dispatch_claim = p_claim and j.dispatch_state = 'sending';
  return found;
end
$$;

revoke all on function public.kgn_claim_order_whatsapp(bigint,text) from public, anon, authenticated;
revoke all on function public.kgn_finish_order_whatsapp(uuid,text,uuid,text,smallint) from public, anon, authenticated;
grant execute on function public.kgn_claim_order_whatsapp(bigint,text) to service_role;
grant execute on function public.kgn_finish_order_whatsapp(uuid,text,uuid,text,smallint) to service_role;
