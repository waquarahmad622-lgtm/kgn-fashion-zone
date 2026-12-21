-- Give each order a readable reference while retaining the UUID used by payment and fulfilment.
create sequence public.kgn_order_number_seq as bigint minvalue 10000 maxvalue 999999999999999 start with 10000;
alter table public.kgn_orders add column order_number bigint;
alter sequence public.kgn_order_number_seq owned by public.kgn_orders.order_number;

revoke all on sequence public.kgn_order_number_seq from public, anon, authenticated, service_role;
grant usage on sequence public.kgn_order_number_seq to service_role;

with numbered as (
  select id, 9999 + row_number() over (order by created_at, id) as number
  from public.kgn_orders
)
update public.kgn_orders o set order_number = n.number
from numbered n where n.id = o.id;

select setval('public.kgn_order_number_seq', coalesce(max(order_number), 10000), count(*) > 0)
from public.kgn_orders;

alter table public.kgn_orders
  alter column order_number set default nextval('public.kgn_order_number_seq'),
  alter column order_number set not null,
  add constraint kgn_orders_order_number_key unique (order_number);

CREATE OR REPLACE FUNCTION public.kgn_track_order(p_id uuid, p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.kgn_orders; events jsonb;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Order ID or secure key is incorrect'; end if;
 select * into o from public.kgn_orders where id=p_id and tracking_hash=sha256(convert_to(p_token,'UTF8'));
 if not found then raise exception 'Order ID or secure key is incorrect'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('status',status,'at',created_at) order by id),'[]') into events from public.kgn_order_events where order_id=o.id;
 return jsonb_build_object('id',o.id,'order_number',o.order_number,'checkout_mode',o.checkout_mode,'delivery_payment',o.delivery_payment,'checkout_expires_at',o.checkout_expires_at,'payment_link_state',o.payment_link_state,'items',o.items,'subtotal_paise',o.subtotal_paise,'shipping_paise',o.shipping_paise,'status',o.status,'payment_method',o.payment_method,'payment_status',o.payment_status,'payment_url',case when o.status in('confirmed','packed') and o.payment_status='unpaid' and (o.checkout_mode<>'direct' or o.checkout_expires_at>now()) then o.payment_url else null end,'courier',o.courier,'awb',o.awb,'tracking_url',o.tracking_url,'delivered_at',o.delivered_at,'closed_at',o.closed_at,'retention_hold',o.retention_hold,'retention_enabled',(select order_retention_enabled from public.kgn_commerce_settings where id=1),'created_at',o.created_at,'events',events);
end $function$;

create function public.kgn_track_order_number(p_order_number text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare target_id uuid;
begin
  if p_order_number is null or p_order_number !~ '^[1-9][0-9]{4,14}$' then
    raise exception 'Order ID or secure key is incorrect';
  end if;

  select id into target_id from public.kgn_orders
    where order_number = p_order_number::bigint;
  return public.kgn_track_order(target_id, p_token);
end;
$$;

revoke all on function public.kgn_track_order_number(text,text) from public, anon, authenticated;
grant execute on function public.kgn_track_order_number(text,text) to anon, authenticated, service_role;

drop function public.kgn_my_app_orders(timestamptz,uuid);

CREATE OR REPLACE FUNCTION public.kgn_my_app_orders(p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, status text, payment_status text, courier text, awb text, tracking_url text, receipt_available boolean, order_number bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.id, o.created_at, o.status, o.payment_status,
    o.courier, o.awb, o.tracking_url,
    o.payment_method = 'online' and o.payment_status = 'paid'
      and o.payment_link_id is not null and o.payment_reference is not null
      and exists (
        select 1 from public.kgn_order_events e
        where e.order_id = o.id and e.status = 'payment_verified'
      ), o.order_number
  from public.kgn_orders o
  where o.checkout_mode = 'direct'
    and o.retailer_user_id = (select auth.uid())
    and ((p_before_at is null and p_before_id is null)
      or (o.created_at, o.id) < (p_before_at, p_before_id))
  order by o.created_at desc, o.id desc
  limit 21;
$function$;

revoke all on function public.kgn_my_app_orders(timestamptz,uuid) from public, anon, authenticated;
grant execute on function public.kgn_my_app_orders(timestamptz,uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.kgn_app_payment_receipt(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'items', o.items, 'subtotal_paise', o.subtotal_paise,
    'shipping_paise', o.shipping_paise, 'delivery_payment', o.delivery_payment,
    'paid_at', (
      select min(e.created_at) from public.kgn_order_events e
      where e.order_id = o.id and e.status = 'payment_verified'
    )
  )
  from public.kgn_orders o
  where o.id = p_id and o.retailer_user_id = auth.uid()
    and o.checkout_mode = 'direct' and o.payment_method = 'online'
    and o.payment_status = 'paid'
    and o.payment_link_id is not null and o.payment_reference is not null
    and exists (
      select 1 from public.kgn_order_events e
      where e.order_id = o.id and e.status = 'payment_verified'
    );
$function$;

CREATE OR REPLACE FUNCTION public.kgn_place_order(p_buyer jsonb, p_lines jsonb, p_payment text, p_token text, p_policy text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare phone_verified timestamptz; phone_user uuid; cfg public.kgn_commerce_settings; oid uuid; public_number bigint; prior public.kgn_orders; l jsonb;p public.products;ss text;pack int;pcs int;bundles int;qty int;r numeric;subtotal bigint:=0;snapshot jsonb:='[]';ph text;line_count int;
begin
 if not private.kgn_catalog_access() then raise exception 'Retailer approval required'; end if;
 select * into cfg from public.kgn_commerce_settings where id=1;
 if not coalesce(cfg.orders_enabled,false) then raise exception 'Online ordering is not available yet'; end if;
 if p_policy is distinct from cfg.policy_version then raise exception 'Please review the current order privacy notice'; end if;
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid secure order key'; end if;
 if (p_payment='online' and not cfg.online_enabled) or (p_payment='cod' and not cfg.cod_enabled) or p_payment not in ('online','cod') then raise exception 'Payment method unavailable'; end if;
 ph:=trim(p_buyer->>'phone');
 if ph is null or ph !~ '^[6-9][0-9]{9}$' or length(trim(p_buyer->>'name')) not between 2 and 100 or length(trim(p_buyer->>'address')) not between 10 and 500 or length(trim(p_buyer->>'city')) not between 2 and 100 or (p_buyer->>'pincode') !~ '^[1-9][0-9]{5}$' then raise exception 'Check contact and delivery address'; end if;
 if cfg.phone_verification_required then
  phone_user:=auth.uid();
  select phone_confirmed_at into phone_verified from auth.users where id=phone_user and phone='91'||ph and phone_confirmed_at is not null;
  if phone_verified is null then raise exception 'Verify your mobile OTP before payment'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(ph,34));
 select * into prior from public.kgn_orders where tracking_hash=sha256(convert_to(p_token,'UTF8')) limit 1;
 if found then return jsonb_build_object('id',prior.id,'order_number',prior.order_number,'subtotal_paise',prior.subtotal_paise,'status',prior.status); end if;
 if (select count(*) from public.kgn_orders where phone=ph and created_at>now()-interval '1 hour')>=5 then raise exception 'Too many requests. Please contact the store'; end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines) not between 1 and 30 then raise exception 'Choose 1 to 30 items'; end if;
 if (select count(*) from jsonb_array_elements(p_lines))<>(select count(distinct (x->>'id',x->>'size',x->>'pack',x->>'pieces')) from jsonb_array_elements(p_lines)x) then raise exception 'Combine duplicate items'; end if;
 for l in select value from jsonb_array_elements(p_lines) order by value->>'id',value->>'size' loop
  select * into p from public.products where id=(l->>'id')::uuid and published=true for share;
  if not found then raise exception 'A product is no longer available'; end if;
  ss:=l->>'size';pack:=(l->>'pack')::int;pcs:=(l->>'pieces')::int;bundles:=(l->>'bundles')::int;
  if p.unit<>'piece' then raise exception 'Contact store for products priced by set or dozen'; end if;
  if ss is null or not coalesce(ss=any(p.size_options),false) or pack is null or not coalesce(pack=any(p.pack_options),false) or pack not in(3,4,5,6) or bundles is null or bundles not between 1 and 999 then raise exception 'Invalid size or bundle'; end if;
  if (ss in('20-30','22-32') and (pack<>6 or pcs<>6)) or (ss in('32-40','28-32') and (pack<>5 or pcs<>5)) or (ss in('0-0','16-18','20-20','20-24','26-30','32-34','32-36','38-40','32-32') and (pack not in(3,6) or pcs not in(3,6) or pcs>pack)) or (ss in('S','M','L','XL','XXL','XXXL','4XL') and (pack not in(3,4,6) or (pack=6 and pcs not in(3,6)) or (pack<>6 and pcs<>pack))) or (ss not in('20-30','22-32','32-40','28-32','0-0','16-18','20-20','20-24','26-30','32-34','32-36','38-40','32-32','S','M','L','XL','XXL','XXXL','4XL') and pcs<>pack) or pcs is null then raise exception 'Invalid piece count for size'; end if;
  qty:=pcs*bundles;r:=(p.size_rates->>ss)::numeric;
  if r is null or r<=0 or r>99999999 or round(r,2)<>r then raise exception 'Price unavailable. Contact the store'; end if;
  if p.stock_qty is not null and p.stock_qty<qty then raise exception 'Requested quantity exceeds current stock'; end if;
  subtotal:=subtotal+(r*100)::bigint*qty;
  if subtotal>100000000 then raise exception 'For orders above ₹10 lakh please contact the store'; end if;
  snapshot:=snapshot||jsonb_build_array(jsonb_build_object('id',p.id,'sku',p.sku,'name',p.name_en,'name_hi',p.name_hi,'name_ur',p.name_ur,'size',ss,'pack',pack,'pieces',pcs,'bundles',bundles,'quantity',qty,'rate_paise',(r*100)::bigint));
 end loop;
 -- Check combined sizes of the same product too.
 for l in select jsonb_build_object('id',x->>'id','qty',sum((x->>'quantity')::int)) from jsonb_array_elements(snapshot)x group by x->>'id' loop
  select * into p from public.products where id=(l->>'id')::uuid;
  if p.stock_qty is not null and p.stock_qty<(l->>'qty')::int then raise exception 'Combined quantity exceeds stock'; end if;
 end loop;
 insert into public.kgn_orders(tracking_hash,buyer_name,phone,address,city,pincode,items,subtotal_paise,payment_method,policy_version,phone_verified_at,phone_user_id)
 values(sha256(convert_to(p_token,'UTF8')),trim(p_buyer->>'name'),ph,trim(p_buyer->>'address'),trim(p_buyer->>'city'),p_buyer->>'pincode',snapshot,subtotal,p_payment,p_policy,phone_verified,phone_user) returning id, order_number into oid, public_number;
 insert into public.kgn_order_events(order_id,status) values(oid,'requested');
 return jsonb_build_object('id',oid,'order_number',public_number,'subtotal_paise',subtotal,'status','requested');
end $function$;

CREATE OR REPLACE FUNCTION public.kgn_claim_checkout_payment(p_id uuid, p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.kgn_orders;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Order ID or secure key is incorrect'; end if;
 select * into o from public.kgn_orders where id=p_id and tracking_hash=sha256(convert_to(p_token,'UTF8')) for update;
 if not found or o.checkout_mode<>'direct' then raise exception 'Order ID or secure key is incorrect'; end if;
 if o.payment_status='paid' then return jsonb_build_object('paid',true,'order_number',o.order_number); end if;
 if o.status<>'confirmed' or o.checkout_expires_at<=now() then raise exception 'Checkout expired. Start a new checkout'; end if;
 if not exists(select 1 from public.kgn_commerce_settings where id=1 and orders_enabled and online_enabled and direct_checkout_enabled) then raise exception 'Online checkout is not available'; end if;
 if o.payment_method<>'online' or o.shipping_paise is distinct from 0 or o.delivery_payment<>'courier_collect' then raise exception 'Checkout amount needs store verification'; end if;
 if o.payment_link_state='ready' and o.payment_url is not null then return jsonb_build_object('existing',true,'order_number',o.order_number,'url',o.payment_url,'amount',o.subtotal_paise); end if;
 if o.payment_link_state<>'none' then raise exception 'Payment setup needs store verification. Keep your Order ID'; end if;
 o.checkout_expires_at:=now()+interval '30 minutes';
 update public.kgn_orders set payment_link_state='creating',checkout_expires_at=o.checkout_expires_at,updated_at=now() where id=o.id;
 return jsonb_build_object('existing',false,'order_number',o.order_number,'amount',o.subtotal_paise,'reference',o.id,'expire_by',floor(extract(epoch from o.checkout_expires_at))::bigint);
end $function$;

CREATE OR REPLACE FUNCTION public.kgn_set_whatsapp_delivery(p_retailer uuid, p_sender text, p_order_suffix text, p_address text, p_city text, p_pin text, p_delivery_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare ids uuid[]; selected_id uuid; public_number bigint;
begin
  if p_sender is null or p_sender !~ '^[6-9][0-9]{9}$' or not exists (
    select 1 from public.kgn_retailers where user_id=p_retailer and phone=p_sender and status='approved'
  ) then return jsonb_build_object('status','approval_required'); end if;
  if p_order_suffix is not null and p_order_suffix !~ '^([a-f0-9-]{8}|[1-9][0-9]{4,14})$'
    or p_address is null or length(btrim(p_address)) not between 10 and 450
    or p_city is null or length(btrim(p_city)) not between 2 and 100
    or p_pin is null or p_pin !~ '^[1-9][0-9]{5}$'
    or p_delivery_phone is null or p_delivery_phone !~ '^[6-9][0-9]{9}$' then
      return jsonb_build_object('status','invalid');
  end if;
  select array(
    select o.id from public.kgn_orders o
    where o.retailer_user_id=p_retailer and o.phone=p_sender and o.payment_status='paid'
      and o.status='confirmed' and (o.whatsapp_delivery_pending or (p_order_suffix is not null and o.delivery_phone is not null))
      and (p_order_suffix is null or o.order_number::text=p_order_suffix or right(o.id::text,8)=p_order_suffix)
    order by o.created_at desc, o.id limit 2 for update
  ) into ids;
  if cardinality(ids)=0 then return jsonb_build_object('status','no_paid_order'); end if;
  if cardinality(ids)>1 then return jsonb_build_object('status','choose_order'); end if;
  selected_id:=ids[1];
  update public.kgn_orders set address=btrim(p_address)||chr(10)||'डिलीवरी मोबाइल '||p_delivery_phone,
    city=btrim(p_city),pincode=p_pin,delivery_phone=p_delivery_phone,whatsapp_delivery_pending=false,updated_at=clock_timestamp()
  where id=selected_id returning order_number into public_number;
  return jsonb_build_object('status','delivery_saved','order',public_number);
end;
$function$;

CREATE OR REPLACE FUNCTION public.kgn_claim_order_whatsapp(p_timestamp bigint, p_signature text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      select j.order_id, o.order_number, j.audience, r.route,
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
      returning j.order_id, ready.order_number, j.audience, j.dispatch_claim, ready.phone, ready.recipient_name, ready.amount_paise, ready.route
    )
    select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into jobs from claimed;
  return jobs;
end
$function$;


