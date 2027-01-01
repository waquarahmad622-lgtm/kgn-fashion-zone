begin;
-- One authoritative draft per approved retailer; never expose other shoppers' carts.
create table private.kgn_customer_carts (
 retailer_user_id uuid primary key references public.kgn_retailers(user_id),
 revision bigint not null default 0 check(revision>=0),
 lines jsonb not null default '[]' check(jsonb_typeof(lines)='array'),
 pending_order uuid references public.kgn_orders(id),
 updated_at timestamptz not null default now()
);
alter table private.kgn_customer_carts enable row level security;
revoke all on private.kgn_customer_carts from public,anon,authenticated;

create function private.kgn_cart_lines(p_lines jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare l jsonb; p public.products; sz text; pk int; pcs int; bundles int; rate numeric; offer text; result jsonb:='[]';
begin
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)>21 then raise exception 'Invalid cart'; end if;
 for l in select value from jsonb_array_elements(p_lines) order by value->>'id',value->>'size',value->>'pack',value->>'pieces' loop
  select * into p from public.products where id=(l->>'id')::uuid and published and unit='piece';
  if not found then raise exception 'Cart product unavailable'; end if;
  sz:=l->>'size'; pk:=(l->>'pack')::int; pcs:=(l->>'pieces')::int; bundles:=(l->>'bundles')::int;
  if sz is null or not coalesce(sz=any(p.size_options),false) or pk is null or not coalesce(pk=any(p.pack_options),false)
    or pk not in(3,4,5,6) or pcs is null or pcs not in(3,4,5,6) or pcs>pk or bundles is null or bundles not between 1 and 999
    or (sz in('20-30','22-32') and (pk<>6 or pcs<>6)) or (sz in('32-40','28-32') and (pk<>5 or pcs<>5))
    or (sz in('0-0','16-18','20-20','20-24','26-30','32-34','32-36','38-40','32-32') and (pk not in(3,6) or pcs not in(3,6)))
    or (sz in('S','M','L','XL','XXL','XXXL','4XL') and (pk not in(3,4,6) or (pk=6 and pcs not in(3,6)) or (pk<>6 and pcs<>pk)))
    or (sz not in('20-30','22-32','32-40','28-32','0-0','16-18','20-20','20-24','26-30','32-34','32-36','38-40','32-32','S','M','L','XL','XXL','XXXL','4XL') and pcs<>pk)
  then raise exception 'Invalid cart size or pieces'; end if;
  if exists(select 1 from jsonb_array_elements(result) x where x->>'id'=p.id::text and x->>'size'=sz and (x->>'pack')::int=pk and (x->>'pieces')::int=pcs) then raise exception 'Duplicate cart line'; end if;
  rate:=(p.size_rates->>sz)::numeric;
  select r.rates->>p.id::text into offer from public.kgn_storefront_offer_rates r cross join public.kgn_storefront_promotions s
   where r.singleton and s.section='offers' and s.visible and s.priced and r.revision=s.revision and p.id=any(s.product_ids);
  if offer ~ '^[1-9][0-9]{0,9}$' and offer::numeric<rate*100 then rate:=offer::numeric/100; end if;
  if rate is null or rate<=0 or rate>99999999 or round(rate,2)<>rate then raise exception 'Cart rate unavailable'; end if;
  result:=result||jsonb_build_array(jsonb_build_object('id',p.id,'size',sz,'pack',pk,'pieces',pcs,'bundles',bundles,'expected_unit_paise',(rate*100)::bigint,'name',coalesce(p.name_hi,p.name_en,p.sku)));
 end loop;
 if (select coalesce(sum((x->>'expected_unit_paise')::bigint*(x->>'pieces')::int*(x->>'bundles')::int),0) from jsonb_array_elements(result) x)>100000000 then raise exception 'Cart total limit'; end if;
 return result;
end $$;
revoke all on function private.kgn_cart_lines(jsonb) from public,anon,authenticated;

create function private.kgn_cart_state(p_retailer uuid,p_revision bigint default null,p_lines jsonb default null) returns jsonb
language plpgsql set search_path='' as $$
declare c private.kgn_customer_carts; o public.kgn_orders; normalized jsonb; state text:='ready'; total bigint; quantity int;
begin
 if not exists(select 1 from public.kgn_retailers where user_id=p_retailer and status='approved') then raise exception 'Retailer approval required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_retailer::text,7034));
 insert into private.kgn_customer_carts(retailer_user_id) values(p_retailer) on conflict do nothing;
 select * into c from private.kgn_customer_carts where retailer_user_id=p_retailer for update;
 if c.pending_order is not null then
  select * into o from public.kgn_orders where id=c.pending_order and retailer_user_id=p_retailer;
  if o.payment_status='paid' or o.status='cancelled' then
   update private.kgn_customer_carts set pending_order=null,lines='[]',revision=revision+1,updated_at=now() where retailer_user_id=p_retailer returning * into c;
  end if;
 end if;
 -- Recover an existing checkout, including #10037, without creating or editing an order.
 if c.pending_order is null and c.revision=0 then
  select * into o from public.kgn_orders where retailer_user_id=p_retailer and checkout_mode='direct'
    and payment_status='unpaid' and status='confirmed' order by created_at desc,id desc limit 1;
  if found then
   select jsonb_agg(jsonb_build_object('id',x->>'id','size',x->>'size','pack',(x->>'pack')::int,'pieces',(x->>'pieces')::int,
     'bundles',(x->>'bundles')::int,'name',coalesce(x->>'name_hi',x->>'name'),'expected_unit_paise',(x->>'rate_paise')::bigint) order by x->>'id',x->>'size',x->>'pack',x->>'pieces') into normalized from jsonb_array_elements(o.items) x;
   update private.kgn_customer_carts set pending_order=o.id,lines=normalized,revision=revision+1,updated_at=now() where retailer_user_id=p_retailer returning * into c;
  end if;
 end if;
 if c.pending_order is not null then
  select * into o from public.kgn_orders where id=c.pending_order and retailer_user_id=p_retailer;
  normalized:=c.lines;state:='checkout';total:=o.subtotal_paise;
 elsif p_lines is not null then
  if p_revision is distinct from c.revision then state:='conflict';normalized:=private.kgn_cart_lines(c.lines);
  else
   normalized:=private.kgn_cart_lines(p_lines);
   if normalized is distinct from c.lines then
    update private.kgn_customer_carts set lines=normalized,revision=revision+1,updated_at=now() where retailer_user_id=p_retailer returning * into c;
   end if;
  end if;
 else
  normalized:=private.kgn_cart_lines(c.lines);
  if normalized is distinct from c.lines then
   update private.kgn_customer_carts set lines=normalized,revision=revision+1,updated_at=now() where retailer_user_id=p_retailer returning * into c;
  end if;
 end if;
 select coalesce(sum((x->>'expected_unit_paise')::bigint*(x->>'pieces')::int*(x->>'bundles')::int),0),coalesce(sum((x->>'pieces')::int*(x->>'bundles')::int),0)
 into total,quantity from jsonb_array_elements(normalized) x;
 if c.pending_order is not null then total:=o.subtotal_paise; end if;
 return jsonb_build_object('state',state,'revision',c.revision,'lines',normalized,'subtotal_paise',total,'pieces',quantity,
  'order',case when c.pending_order is null then null else jsonb_build_object('id',o.id,'order_number',o.order_number,'payment_status',o.payment_status,'payment_url',o.payment_url,'payment_link_state',o.payment_link_state) end);
end $$;
revoke all on function private.kgn_cart_state(uuid,bigint,jsonb) from public,anon,authenticated;

create function public.kgn_my_cart(p_revision bigint default null,p_lines jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Retailer login required'; end if;
 return private.kgn_cart_state(auth.uid(),p_revision,p_lines);
end $$;
revoke all on function public.kgn_my_cart(bigint,jsonb) from public,anon,authenticated;
grant execute on function public.kgn_my_cart(bigint,jsonb) to authenticated;
create function public.kgn_whatsapp_cart(p_retailer uuid,p_revision bigint default null,p_lines jsonb default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin return private.kgn_cart_state(p_retailer,p_revision,p_lines); end $$;
revoke all on function public.kgn_whatsapp_cart(uuid,bigint,jsonb) from public,anon,authenticated;
grant usage on schema private to service_role;
grant all on private.kgn_customer_carts to service_role;
grant execute on function private.kgn_cart_state(uuid,bigint,jsonb),private.kgn_cart_lines(jsonb) to service_role;
grant execute on function public.kgn_whatsapp_cart(uuid,bigint,jsonb) to service_role;

create function public.kgn_shared_cart_price(p_retailer uuid,p_lines jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.kgn_retailers where user_id=p_retailer and status='approved') then raise exception 'Retailer approval required'; end if;
 return private.kgn_cart_lines(p_lines);
end $$;
revoke all on function public.kgn_shared_cart_price(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.kgn_shared_cart_price(uuid,jsonb) to service_role;

-- Serialize both existing checkout entry points without changing stock/payment internals.
create or replace function public.kgn_prepare_retailer_checkout(p_buyer jsonb,p_lines jsonb,p_token text,p_policy text,p_expected_subtotal bigint,p_phone_user uuid,p_retailer uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; prior uuid; c jsonb; normalized jsonb;
begin
 c:=private.kgn_cart_state(p_retailer);
 if c->>'state'='checkout' then
  return jsonb_build_object('id',c#>>'{order,id}','shared_existing',true,'order_number',c#>'{order,order_number}',
   'url',c#>>'{order,payment_url}','amount',c->'subtotal_paise');
 end if;
 normalized:=private.kgn_cart_lines(p_lines);
 if c->'lines'<>'[]'::jsonb and c->'lines' is distinct from normalized then raise exception 'Cart changed. Refresh the shared cart'; end if;
 if c->'lines'='[]'::jsonb then c:=private.kgn_cart_state(p_retailer,(c->>'revision')::bigint,normalized); end if;
 select retailer_user_id into prior from public.kgn_orders where tracking_hash=sha256(convert_to(p_token,'UTF8'));
 if found and prior is distinct from p_retailer then raise exception 'Checkout belongs to another account'; end if;
 result:=public.kgn_prepare_phone_checkout(p_buyer,normalized,p_token,p_policy,p_expected_subtotal,p_phone_user);
 update public.kgn_orders set retailer_user_id=p_retailer where id=(result->>'id')::uuid;
 update private.kgn_customer_carts set pending_order=(result->>'id')::uuid,lines=normalized,revision=revision+1,updated_at=now() where retailer_user_id=p_retailer;
 return result;
end $$;
revoke all on function public.kgn_prepare_retailer_checkout(jsonb,jsonb,text,text,bigint,uuid,uuid) from public,anon,authenticated;
grant execute on function public.kgn_prepare_retailer_checkout(jsonb,jsonb,text,text,bigint,uuid,uuid) to service_role;
commit;
