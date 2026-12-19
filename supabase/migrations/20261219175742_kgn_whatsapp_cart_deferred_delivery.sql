alter table public.kgn_orders alter column pincode drop not null;
alter table public.kgn_orders add column whatsapp_delivery_pending boolean not null default false,
  add column delivery_phone text check (delivery_phone ~ '^[6-9][0-9]{9}$');
alter table public.kgn_orders add constraint kgn_orders_pending_delivery_check check (
  (pincode is not null or whatsapp_delivery_pending)
  and (not whatsapp_delivery_pending or (checkout_mode = 'direct' and status in ('confirmed','cancelled')))
);

CREATE OR REPLACE FUNCTION public.kgn_prepare_phone_checkout(p_buyer jsonb, p_lines jsonb, p_token text, p_policy text, p_expected_subtotal bigint, p_phone_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare phone_verified timestamptz; cfg public.kgn_commerce_settings; oid uuid; prior public.kgn_orders; l jsonb;p public.products;ss text;pack int;pcs int;bundles int;qty int;r numeric;subtotal bigint:=0;snapshot jsonb:='[]';ph text;line_count int; reserved bigint; p_payment text:='online';
 defer_delivery boolean:=coalesce(current_setting('kgn.whatsapp_defer_delivery',true)='on',false);
begin
 select * into cfg from public.kgn_commerce_settings where id=1;
 if not coalesce(cfg.direct_checkout_enabled,false) then raise exception 'Direct checkout is not enabled'; end if;
 if not coalesce(cfg.orders_enabled,false) then raise exception 'Online ordering is not available yet'; end if;
 if p_policy is distinct from cfg.policy_version then raise exception 'Please review the current order privacy notice'; end if;
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid secure order key'; end if;
 if (p_payment='online' and not cfg.online_enabled) or (p_payment='cod' and not cfg.cod_enabled) or p_payment not in ('online','cod') then raise exception 'Payment method unavailable'; end if;
 perform pg_advisory_xact_lock(hashtextextended('checkout:'||p_token,36));
 if p_expected_subtotal is null or p_expected_subtotal not between 1 and 100000000 then raise exception 'Check the item total'; end if;
 ph:=trim(p_buyer->>'phone');
 if ph is null or ph !~ '^[6-9][0-9]{9}$'
  or coalesce(length(trim(p_buyer->>'name')),0) not between 2 and 100
  or coalesce(length(trim(p_buyer->>'address')),0) not between 10 and 500
  or coalesce(length(trim(p_buyer->>'city')),0) not between 2 and 100
  or (not defer_delivery and coalesce(p_buyer->>'pincode','') !~ '^[1-9][0-9]{5}$')
  or (defer_delivery and (p_phone_user is not null or not exists (
      select 1 from public.kgn_retailers where phone=ph and status='approved'
  ))) then raise exception 'Check contact and delivery address'; end if;
 if cfg.phone_verification_required and p_phone_user is null then raise exception 'Verify your mobile OTP before payment'; end if;
 if p_phone_user is not null then
  select phone_confirmed_at into phone_verified from auth.users where id=p_phone_user and phone='91'||ph and phone_confirmed_at is not null;
  if phone_verified is null then raise exception 'Mobile verification is invalid for this number'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(ph,34));
 select * into prior from public.kgn_orders where tracking_hash=sha256(convert_to(p_token,'UTF8')) limit 1;
 if found then
  if prior.phone<>ph then raise exception 'Mobile verification does not match this checkout'; end if;
  if prior.checkout_mode<>'direct' then raise exception 'Use the existing order tracking page'; end if;
  if prior.payment_status<>'paid' and (prior.status='cancelled' or prior.checkout_expires_at<=now()) then raise exception 'Checkout expired. Start a new checkout'; end if;
  if prior.subtotal_paise is distinct from p_expected_subtotal then raise exception 'Order total changed. Review the price'; end if;
  return jsonb_build_object('id',prior.id,'subtotal_paise',prior.subtotal_paise,'status',prior.status);
 end if;
 if (select count(*) from public.kgn_orders where phone=ph and created_at>now()-interval '1 hour')>=5 then raise exception 'Too many requests. Please contact the store'; end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines) not between 1 and 30 then raise exception 'Choose 1 to 30 items'; end if;
 if (select count(*) from jsonb_array_elements(p_lines))<>(select count(distinct (x->>'id',x->>'size',x->>'pack',x->>'pieces')) from jsonb_array_elements(p_lines)x) then raise exception 'Combine duplicate items'; end if;
 for l in select value from jsonb_array_elements(p_lines) order by value->>'id',value->>'size' loop
  select * into p from public.products where id=(l->>'id')::uuid and published=true for update;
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
  if not found or not p.published or p.stock_qty is null then raise exception 'Stock availability has not been confirmed. Contact the store'; end if;
  select coalesce(sum((x->>'quantity')::int),0) into reserved from public.kgn_orders z cross join lateral jsonb_array_elements(z.items)x where z.status in('confirmed','packed') and x->>'id'=p.id::text;
  if p.stock_qty-reserved<(l->>'qty')::int then raise exception 'Not enough unreserved stock'; end if;
 end loop;
 if subtotal is distinct from p_expected_subtotal then raise exception 'Order total changed. Refresh the catalogue price'; end if;
 insert into public.kgn_orders(phone_verified_at,phone_user_id,shipping_paise,status,checkout_mode,delivery_payment,checkout_expires_at,tracking_hash,buyer_name,phone,address,city,pincode,items,subtotal_paise,payment_method,policy_version,whatsapp_delivery_pending)
 values(phone_verified,p_phone_user,0,'confirmed','direct','courier_collect',now()+interval '30 minutes',sha256(convert_to(p_token,'UTF8')),trim(p_buyer->>'name'),ph,trim(p_buyer->>'address'),trim(p_buyer->>'city'),case when defer_delivery then null else p_buyer->>'pincode' end,snapshot,subtotal,p_payment,p_policy,defer_delivery) returning id into oid;
 insert into public.kgn_order_events(order_id,status) values(oid,'confirmed');
 return jsonb_build_object('id',oid,'subtotal_paise',subtotal,'status','confirmed');
end $function$;

create function public.kgn_set_whatsapp_delivery(p_retailer uuid, p_sender text, p_order_suffix text,
  p_address text, p_city text, p_pin text, p_delivery_phone text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare ids uuid[]; selected_id uuid;
begin
  if p_sender is null or p_sender !~ '^[6-9][0-9]{9}$' or not exists (
    select 1 from public.kgn_retailers where user_id=p_retailer and phone=p_sender and status='approved'
  ) then return jsonb_build_object('status','approval_required'); end if;
  if p_order_suffix is not null and p_order_suffix !~ '^[a-f0-9-]{8}$'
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
      and (p_order_suffix is null or right(o.id::text,8)=p_order_suffix)
    order by o.created_at desc, o.id limit 2 for update
  ) into ids;
  if cardinality(ids)=0 then return jsonb_build_object('status','no_paid_order'); end if;
  if cardinality(ids)>1 then return jsonb_build_object('status','choose_order'); end if;
  selected_id:=ids[1];
  update public.kgn_orders set address=btrim(p_address)||chr(10)||'डिलीवरी मोबाइल '||p_delivery_phone,
    city=btrim(p_city),pincode=p_pin,delivery_phone=p_delivery_phone,whatsapp_delivery_pending=false,updated_at=clock_timestamp()
  where id=selected_id;
  return jsonb_build_object('status','delivery_saved','order',right(selected_id::text,8));
end;
$$;
revoke all on function public.kgn_set_whatsapp_delivery(uuid,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.kgn_set_whatsapp_delivery(uuid,text,text,text,text,text,text) to service_role;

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
  if o.payment_status='paid' or o.payment_link_id is not null or o.status in('shipped','out_for_delivery') then raise exception 'Cancel the gateway payment link or handle paid/shipped returns with the store before cancelling'; end if;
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

create function public.kgn_prepare_whatsapp_cart(p_buyer jsonb, p_lines jsonb, p_token text, p_policy text,
  p_expected_subtotal bigint, p_retailer uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.kgn_retailers where user_id=p_retailer
    and phone=p_buyer->>'phone' and status='approved') then
    raise exception 'Retailer approval required';
  end if;
  perform set_config('kgn.whatsapp_defer_delivery','on',true);
  return public.kgn_prepare_retailer_checkout(p_buyer,p_lines,p_token,p_policy,p_expected_subtotal,null,p_retailer);
end;
$$;
revoke all on function public.kgn_prepare_whatsapp_cart(jsonb,jsonb,text,text,bigint,uuid) from public, anon, authenticated;
grant execute on function public.kgn_prepare_whatsapp_cart(jsonb,jsonb,text,text,bigint,uuid) to service_role;
