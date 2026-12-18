-- Store routing choices separately from signing keys in Vault.
create table private.kgn_whatsapp_order_targets (
  audience text primary key check (audience in ('staff','customer')),
  workflow_id uuid not null unique,
  enabled boolean not null default false,
  recipient_phone text check (recipient_phone is null or recipient_phone ~ '^91[6-9][0-9]{9}$'),
  recipient_name text,
  check (audience <> 'staff' or (recipient_phone is not null and nullif(btrim(recipient_name),'') is not null))
);
alter table private.kgn_whatsapp_order_targets enable row level security;
revoke all on private.kgn_whatsapp_order_targets from public, anon, authenticated;

create or replace function public.kgn_claim_order_whatsapp(p_timestamp bigint,p_signature text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  key_text text;
  expected text;
  jobs jsonb;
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

    with routes as materialized (
      select target.audience, jsonb_build_object(
        'id', target.workflow_id, 'key', secret.decrypted_secret::jsonb->>'key',
        'enabled', target.enabled, 'recipient', target.recipient_phone, 'recipient_name', target.recipient_name
      ) as route
      from private.kgn_whatsapp_order_targets target
      join vault.decrypted_secrets secret on secret.name = 'kgn_whatsapp_order_' || target.audience
      where target.enabled
    ), ready as (
      select j.order_id, j.audience, r.route,
        case when j.audience = 'staff' then r.route->>'recipient' else '91' || o.phone end as phone,
        case when j.audience = 'staff' then nullif(btrim(r.route->>'recipient_name'),'')
          else coalesce(nullif(btrim(dealer.contact_name),''),nullif(btrim(o.buyer_name),'')) end as recipient_name,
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
          (j.audience = 'staff' and (r.route->>'recipient') ~ '^91[6-9][0-9]{9}$'
            and nullif(btrim(r.route->>'recipient_name'),'') is not null)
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
      returning j.order_id, j.audience, j.dispatch_claim, ready.phone, ready.recipient_name, ready.amount_paise, ready.route
    )
    select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into jobs from claimed;
  return jobs;
end
$$;


-- Wake the server-side sender only for pending work after a route is enabled.
create or replace function private.kgn_tick_order_whatsapp_dispatch()
returns void
language plpgsql
set search_path = ''
as $$
declare
  stamp bigint;
  dispatch_secret text;
begin
  if not exists (
    select 1 from private.kgn_whatsapp_order_targets where enabled
  ) or not exists (
    select 1 from private.kgn_order_whatsapp_outbox
    where (dispatch_state = 'queued' and submitted_at is null and next_attempt_at <= now())
      or (dispatch_state = 'sending' and claimed_at < now() - interval '10 minutes')
  ) then return; end if;

  select decrypted_secret into dispatch_secret
  from vault.decrypted_secrets where name = 'kgn_whatsapp_order_cron';
  if dispatch_secret is null then return; end if;

  stamp := floor(extract(epoch from clock_timestamp()))::bigint;
  perform net.http_post(
    'https://vmvyubzpuncasirgjptn.supabase.co/functions/v1/kgn-order-whatsapp-dispatch',
    '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'x-kgn-dispatch-time',stamp::text,
      'x-kgn-dispatch-signature',encode(extensions.hmac('kgn-order-whatsapp:v1:' || stamp,dispatch_secret,'sha256'),'hex')
    ),
    timeout_milliseconds := 25000
  );
end
$$;

revoke all on function private.kgn_tick_order_whatsapp_dispatch() from public, anon, authenticated;
