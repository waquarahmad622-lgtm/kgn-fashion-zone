CREATE OR REPLACE FUNCTION public.kgn_manage_order(p_id uuid, p_status text, p_shipping_paise bigint, p_courier text DEFAULT ''::text, p_awb text DEFAULT ''::text, p_tracking_url text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.kgn_orders; l record;p public.products;reserved bigint;path text[]:=array['requested','confirmed','packed','shipped','out_for_delivery','delivered'];
begin
 if not exists(select 1 from public.admin_users where user_id=auth.uid()) then raise exception 'Admin access required'; end if;
 select * into o from public.kgn_orders where id=p_id for update;if not found then raise exception 'Order not found'; end if;
 if p_status=o.status and p_courier=o.courier and p_awb=o.awb and p_tracking_url=o.tracking_url and p_shipping_paise is not distinct from o.shipping_paise then return; end if;
 if o.status in('cancelled','delivered') then raise exception 'Order is closed'; end if;
 if p_status='cancelled' then
  if o.payment_status='paid' or o.payment_link_id is not null or o.payment_link_state<>'none' or o.status in('shipped','out_for_delivery') then raise exception 'Cancel the gateway payment link or handle paid/shipped returns with the store before cancelling'; end if;
 elsif array_position(path,p_status) is null or array_position(path,p_status)<>array_position(path,o.status)+1 then raise exception 'Move to the next order stage'; end if;
 if p_status='confirmed' then
  if p_shipping_paise is null or p_shipping_paise not between 0 and 10000000 then raise exception 'Set final shipping charge'; end if;
  -- Product locks serialize confirmation and stock reservations.
  for l in select (x->>'id')::uuid as product_id,sum((x->>'quantity')::int)::int as qty from jsonb_array_elements(o.items)x group by x->>'id' order by x->>'id' loop
   select * into p from public.products where id=l.product_id for update;
   if not found or not p.published or p.stock_qty is null then raise exception 'Verify product availability and opening stock before confirming'; end if;
   select coalesce(sum((x->>'quantity')::int),0) into reserved from public.kgn_orders z cross join lateral jsonb_array_elements(z.items)x where z.status in('confirmed','packed') and z.id<>o.id and x->>'id'=l.product_id::text;
   if p.stock_qty-reserved<l.qty then raise exception 'Not enough unreserved stock'; end if;
  end loop;
 end if;
 if p_status in('packed','shipped','out_for_delivery','delivered') and o.payment_method='online' and o.payment_status<>'paid' then raise exception 'Verified payment is required first'; end if;
 if o.whatsapp_delivery_pending and p_status in('packed','shipped','out_for_delivery','delivered') then
  raise exception 'Save the WhatsApp delivery address before packing this order';
 end if;
 if p_status='shipped' then
  if length(trim(p_courier)) not between 2 and 80 or length(trim(p_awb)) not between 2 and 100 then raise exception 'Enter courier and tracking number'; end if;
  if p_tracking_url<>'' and (p_tracking_url !~ '^https://[A-Za-z0-9.-]+(:443)?(/[^[:space:]]*)?$' or length(p_tracking_url)>500) then raise exception 'Use a valid HTTPS courier tracking URL'; end if;
  for l in select (x->>'id')::uuid as product_id,sum((x->>'quantity')::int)::int as qty from jsonb_array_elements(o.items)x group by x->>'id' order by x->>'id' loop
   perform public.kgn_stock_action(l.product_id,'sale',l.qty,'Order dispatch '||o.id::text);
  end loop;
 end if;
 update public.kgn_orders set status=p_status,shipping_paise=case when p_status='confirmed' then p_shipping_paise else shipping_paise end,courier=case when p_status='shipped' then trim(p_courier) else courier end,awb=case when p_status='shipped' then trim(p_awb) else awb end,tracking_url=case when p_status='shipped' then p_tracking_url else tracking_url end,updated_at=now() where id=o.id;
 insert into public.kgn_order_events(order_id,status) values(o.id,p_status);
end $function$;
-- Run the existing expiry worker independently of incoming customer checkouts.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'kgn_checkout_reconcile_cron') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'kgn_checkout_reconcile_cron',
      'Signs the server-only checkout reconciliation request'
    );
  end if;
end;
$$;

create function public.kgn_allow_checkout_reconcile(p_timestamp bigint, p_signature text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  signing_secret text;
begin
  if p_timestamp is null or abs(extract(epoch from clock_timestamp()) - p_timestamp::numeric) > 90
    or p_signature is null or p_signature !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  select decrypted_secret into signing_secret
  from vault.decrypted_secrets where name = 'kgn_checkout_reconcile_cron';
  return coalesce(p_signature = encode(extensions.hmac(
    'kgn-checkout-reconcile:v1:' || p_timestamp, signing_secret, 'sha256'
  ), 'hex'), false);
end;
$$;

revoke all on function public.kgn_allow_checkout_reconcile(bigint, text) from public, anon, authenticated;
grant execute on function public.kgn_allow_checkout_reconcile(bigint, text) to service_role;

create function private.kgn_tick_checkout_reconcile()
returns void
language plpgsql
set search_path = ''
as $$
declare
  stamp bigint;
  signing_secret text;
begin
  if not exists (
    select 1 from public.kgn_orders
    where checkout_mode = 'direct' and status = 'confirmed' and payment_status = 'unpaid'
      and checkout_expires_at < now() - interval '5 minutes' and payment_link_state in ('none', 'ready')
      and (checkout_reconcile_after is null or checkout_reconcile_after < now())
  ) then
    return;
  end if;

  select decrypted_secret into signing_secret
  from vault.decrypted_secrets where name = 'kgn_checkout_reconcile_cron';
  if signing_secret is null then return; end if;

  stamp := floor(extract(epoch from clock_timestamp()))::bigint;
  perform net.http_post(
    'https://vmvyubzpuncasirgjptn.supabase.co/functions/v1/kgn-checkout',
    jsonb_build_object('action', 'reconcile'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-kgn-reconcile-time', stamp::text,
      'x-kgn-reconcile-signature', encode(extensions.hmac(
        'kgn-checkout-reconcile:v1:' || stamp, signing_secret, 'sha256'
      ), 'hex')
    ),
    timeout_milliseconds := 20000
  );
end;
$$;

revoke all on function private.kgn_tick_checkout_reconcile() from public, anon, authenticated, service_role;
select cron.schedule('kgn-checkout-reconcile', '*/2 * * * *', 'select private.kgn_tick_checkout_reconcile();');
