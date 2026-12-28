alter table public.kgn_storefront_promotions add column priced boolean not null default false;
grant update (priced) on public.kgn_storefront_promotions to authenticated;

create table public.kgn_storefront_offer_rates (
  singleton boolean primary key default true check (singleton),
  revision integer not null default 0,
  rates jsonb not null default '{}' check (jsonb_typeof(rates) = 'object')
);
alter table public.kgn_storefront_offer_rates enable row level security;
revoke all on public.kgn_storefront_offer_rates from public, anon, authenticated;
grant select on public.kgn_storefront_offer_rates to authenticated;
grant update (rates, revision) on public.kgn_storefront_offer_rates to authenticated;
create policy kgn_storefront_rate_read on public.kgn_storefront_offer_rates
  for select to authenticated using (
    (select private.is_kgn_admin())
    or ((select private.kgn_retailer_allowed()) and exists (
      select 1 from public.kgn_storefront_promotions where section = 'offers' and visible
    ))
  );
create policy kgn_storefront_rate_update on public.kgn_storefront_offer_rates
  for update to authenticated using ((select private.is_kgn_admin()))
  with check ((select private.is_kgn_admin()));
insert into public.kgn_storefront_offer_rates default values;

create function public.kgn_save_storefront_offer(
  p_product_ids uuid[], p_visible boolean, p_rates jsonb, p_revision integer
) returns setof public.kgn_storefront_promotions
language plpgsql security invoker set search_path = '' as $$
declare
  item public.products;
  offer_product_id uuid;
  amount text;
  size text;
  normal numeric;
begin
  if not private.is_kgn_admin() then raise exception 'Admin required' using errcode = '42501'; end if;
  if jsonb_typeof(p_rates) is distinct from 'object' or cardinality(p_product_ids) > 250
     or (select count(*) from jsonb_object_keys(p_rates)) > 250
     or (select count(distinct selected) from unnest(p_product_ids) selected) <> cardinality(p_product_ids)
     or exists (select 1 from jsonb_object_keys(p_rates) key
                where not exists (select 1 from unnest(p_product_ids) selected where selected::text = key)) then
    raise exception 'Invalid offer products or rates';
  end if;
  if p_visible then
    foreach offer_product_id in array p_product_ids loop
      select * into item from public.products p where p.id = offer_product_id and p.published and p.unit = 'piece';
      amount := p_rates->>offer_product_id::text;
      if not found or coalesce(cardinality(item.size_options), 0) = 0 or amount is null or amount !~ '^[1-9][0-9]{0,9}$' then
        raise exception 'Offer products need published piece prices';
      end if;
      foreach size in array item.size_options loop
        normal := (item.size_rates->>size)::numeric;
        if normal is null or normal <= 0 or normal * 100 <= amount::numeric then
          raise exception 'Offer price must be lower than the current rate for every size';
        end if;
      end loop;
    end loop;
  end if;
  update public.kgn_storefront_promotions
  set visible = p_visible, priced = p_visible, product_ids = p_product_ids, revision = revision + 1
  where section = 'offers' and revision = p_revision;
  if not found then return; end if;
  update public.kgn_storefront_offer_rates set rates = p_rates, revision = p_revision + 1 where singleton;
  if not found then raise exception 'Offer rates unavailable'; end if;
  return query select * from public.kgn_storefront_promotions where section = 'offers';
end;
$$;
revoke all on function public.kgn_save_storefront_offer(uuid[],boolean,jsonb,integer) from public, anon, authenticated;
grant execute on function public.kgn_save_storefront_offer(uuid[],boolean,jsonb,integer) to authenticated;

create function private.kgn_check_app_unit_price(p_id uuid, p_regular numeric, p_expected text)
returns numeric language plpgsql stable set search_path = '' as $$
declare
  rate_text text;
  unit_rate numeric := p_regular;
begin
  -- Existing clients and the in-chat cart do not opt into app offer prices.
  if p_expected is null then return p_regular; end if;
  select r.rates->>p_id::text into rate_text
  from public.kgn_storefront_offer_rates r
  cross join public.kgn_storefront_promotions s
  where r.singleton and s.section = 'offers' and s.visible and s.priced and r.revision = s.revision and p_id = any(s.product_ids);
  if rate_text ~ '^[1-9][0-9]{0,9}$' and rate_text::numeric < p_regular * 100 then
    unit_rate := rate_text::numeric / 100;
  end if;
  if p_expected !~ '^[1-9][0-9]{0,9}$' or unit_rate * 100 <> p_expected::numeric then
    raise exception 'Order price changed. Refresh the catalogue price';
  end if;
  return unit_rate;
end;
$$;
revoke all on function private.kgn_check_app_unit_price(uuid,numeric,text) from public, anon, authenticated;

-- Keep the live checkout functions intact apart from the offer price check.
do $migration$
declare
  fn regprocedure;
  source text;
  price_check text := 'if r is null or r<=0 or r>99999999 or round(r,2)<>r then raise exception ''Price unavailable. Contact the store''; end if;';
begin
  foreach fn in array array[
    'public.kgn_place_order(jsonb,jsonb,text,text,text)'::regprocedure,
    'public.kgn_prepare_phone_checkout(jsonb,jsonb,text,text,bigint,uuid)'::regprocedure
  ] loop
    source := pg_get_functiondef(fn);
    if (length(source) - length(replace(source, price_check, ''))) <> length(price_check) then
      raise exception 'Unexpected price validation for %', fn;
    end if;
    execute replace(source, price_check, price_check ||
      E'\n  r:=private.kgn_check_app_unit_price(p.id,r,l->>''expected_unit_paise'');');
  end loop;
end;
$migration$;
