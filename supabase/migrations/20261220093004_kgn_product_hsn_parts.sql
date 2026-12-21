-- Optional, administrator-supplied component classification for a commercial
-- product line. No age/height mapping, component prices, stock split or backfill.
-- Existing scalar HSN, saved order items and issued bills remain unchanged.

alter table public.products add column hsn_parts jsonb;
alter table public.products add constraint kgn_products_hsn_exclusive
  check (hsn is null or hsn_parts is null);
comment on column public.products.hsn_parts is
  'Admin-entered per-size groups of named component HSN/count metadata. One commercial price/quantity; exact size precedes * fallback. No inferred classification.';
grant select(hsn_parts) on public.products to anon, authenticated;
grant insert(hsn_parts), update(hsn_parts) on public.products to authenticated;

-- Data-only validators. Clients receive no new private-schema access; existing
-- service catalogue wrappers can validate input without definer privileges.
create function private.kgn_hsn_parts_valid(p_parts jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  part jsonb; part_name text; names text[] := array[]::text[]; component_count numeric;
begin
  if jsonb_typeof(p_parts) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_parts) not between 1 and 8 then return false; end if;
  for part in select value from jsonb_array_elements(p_parts) loop
    if jsonb_typeof(part) is distinct from 'object' then return false; end if;
    if (part - array['name','hsn','count']) <> '{}'::jsonb
      or jsonb_typeof(part->'name') is distinct from 'string'
      or jsonb_typeof(part->'hsn') is distinct from 'string'
      or jsonb_typeof(part->'count') is distinct from 'number' then return false;
    end if;
    part_name := part->>'name';
    if part_name <> btrim(part_name) or char_length(part_name) not between 2 and 80
      or part_name ~ '[[:cntrl:]]' or lower(part_name) = any(names)
      or (part->>'hsn') !~ '^[0-9]{4}([0-9]{2}){0,2}$' then return false;
    end if;
    component_count := (part->>'count')::numeric;
    if component_count not between 1 and 9 or component_count <> trunc(component_count) then return false; end if;
    names := array_append(names,lower(part_name));
  end loop;
  return true;
end;
$$;

create function private.kgn_product_hsn_parts_valid(p_groups jsonb,p_sizes text[]) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  group_item jsonb; size_key text; seen_sizes text[] := array[]::text[];
begin
  if jsonb_typeof(p_groups) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_groups) not between 1 and 25 then return false; end if;
  for group_item in select value from jsonb_array_elements(p_groups) loop
    if jsonb_typeof(group_item) is distinct from 'object' then return false; end if;
    if (group_item - array['size','parts']) <> '{}'::jsonb
      or jsonb_typeof(group_item->'size') is distinct from 'string'
      or not private.kgn_hsn_parts_valid(group_item->'parts') then return false;
    end if;
    size_key := group_item->>'size';
    if size_key = '' or size_key = any(seen_sizes)
      or (size_key <> '*' and not coalesce(size_key = any(p_sizes),false)) then return false;
    end if;
    seen_sizes := array_append(seen_sizes,size_key);
  end loop;
  return true;
end;
$$;

create function private.kgn_resolve_hsn_parts(p_groups jsonb,p_size text) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare result jsonb;
begin
  if jsonb_typeof(p_groups) is distinct from 'array' then return null; end if;
  select group_item->'parts' into result
  from jsonb_array_elements(p_groups) as groups(group_item)
  where group_item->>'size' = p_size or group_item->>'size' = '*'
  order by case when group_item->>'size' = p_size then 0 else 1 end
  limit 1;
  if not private.kgn_hsn_parts_valid(result) then return null; end if;
  return result;
end;
$$;

create function private.kgn_product_hsn_complete(p_hsn text,p_groups jsonb,p_sizes text[]) returns boolean
language plpgsql immutable set search_path = '' as $$
declare size_key text;
begin
  if p_hsn is not null then
    return p_groups is null and p_hsn ~ '^[0-9]{4}([0-9]{2}){0,2}$';
  end if;
  if not private.kgn_product_hsn_parts_valid(p_groups,p_sizes)
    or coalesce(cardinality(p_sizes),0) < 1 then return false;
  end if;
  foreach size_key in array p_sizes loop
    if size_key is null or size_key = '' or private.kgn_resolve_hsn_parts(p_groups,size_key) is null then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

revoke all on function private.kgn_hsn_parts_valid(jsonb),
  private.kgn_product_hsn_parts_valid(jsonb,text[]),private.kgn_resolve_hsn_parts(jsonb,text),
  private.kgn_product_hsn_complete(text,jsonb,text[]) from public,anon,authenticated,service_role;
grant execute on function private.kgn_hsn_parts_valid(jsonb),
  private.kgn_product_hsn_parts_valid(jsonb,text[]),private.kgn_resolve_hsn_parts(jsonb,text),
  private.kgn_product_hsn_complete(text,jsonb,text[]) to service_role;

-- This trigger's definer context only validates/normalizes NEW fields. It reads
-- no tables, writes no rows and exposes no callable admin operation. This avoids
-- granting ordinary catalogue writers access to private validation helpers.
create or replace function private.kgn_require_published_product_hsn()
returns trigger language plpgsql security definer set search_path = '' as $$
declare require_hsn boolean;
begin
  new.hsn := nullif(btrim(new.hsn),'');
  if new.hsn is not null and new.hsn_parts is not null then
    raise exception 'Use either a scalar HSN or component HSN groups'
      using errcode='23514',constraint='kgn_products_hsn_exclusive';
  end if;
  if new.hsn_parts is not null and not private.kgn_product_hsn_parts_valid(new.hsn_parts,new.size_options) then
    raise exception 'Invalid component HSN groups or size keys'
      using errcode='23514',constraint='kgn_products_hsn_parts_format';
  end if;
  if tg_op='INSERT' then require_hsn := new.published is true;
  else
    require_hsn := new.published is true and (old.published is distinct from true or (
      (new.hsn is distinct from old.hsn or new.hsn_parts is distinct from old.hsn_parts
        or new.size_options is distinct from old.size_options)
      and (old.hsn is not null or old.hsn_parts is not null or new.hsn is not null or new.hsn_parts is not null)));
  end if;
  if require_hsn and not private.kgn_product_hsn_complete(new.hsn,new.hsn_parts,new.size_options) then
    raise exception 'A valid HSN or complete component classification is required before publication'
      using errcode='23514',constraint='kgn_published_product_hsn';
  end if;
  return new;
end;
$$;
revoke all on function private.kgn_require_published_product_hsn() from public,anon,authenticated,service_role;
drop trigger kgn_product_publish_hsn on public.products;
create trigger kgn_product_publish_hsn
before insert or update of published,hsn,hsn_parts,size_options on public.products
for each row execute function private.kgn_require_published_product_hsn();

-- INSERT only: caller metadata is discarded before the canonical classification
-- is resolved. Every commercial field is retained, including one line quantity,
-- bundle count, unit rate and subtotal. Existing orders are never reclassified.
create or replace function private.kgn_snapshot_order_hsn()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(new.items) is distinct from 'array' then return new; end if;
  select coalesce(jsonb_agg(
    case when jsonb_typeof(line.item)='object' then
      (line.item - array['hsn','hsn_parts']) || case
        when product.hsn is not null and product.hsn_parts is null then jsonb_build_object('hsn',product.hsn)
        when product.hsn is null and resolved.parts is not null
          and coalesce((line.item->>'size')=any(product.size_options),false)
          then jsonb_build_object('hsn_parts',resolved.parts)
        else '{}'::jsonb end
    else line.item end order by line.position
  ),'[]'::jsonb) into new.items
  from jsonb_array_elements(new.items) with ordinality as line(item,position)
  left join public.products as product on product.id=case
    when line.item->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (line.item->>'id')::uuid else null end
  left join lateral (select private.kgn_resolve_hsn_parts(product.hsn_parts,line.item->>'size') as parts) resolved on true;
  return new;
end;
$$;
revoke all on function private.kgn_snapshot_order_hsn() from public,anon,authenticated,service_role;

-- Extend the existing single constructor; all ownership, totals, payment proof,
-- signer versions, activation boundary and immutable storage rules are retained.
create or replace function private.kgn_maybe_issue_composition_bill(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.kgn_orders%rowtype;
  cfg private.kgn_bill_issuance_control%rowtype;
  saved private.kgn_issued_composition_bills%rowtype;
  profile private.kgn_retailer_bill_profiles%rowtype;
  marks private.kgn_bill_signer_assets%rowtype;
  reason text;
  line jsonb; total numeric := 0; has_parts boolean := false;
  issued timestamptz; day date; fy integer; bill jsonb; delivery jsonb;
begin
  -- Uniform row-first ordering also works when called from an order write trigger.
  select * into o from public.kgn_orders where id=p_order_id for update;
  if not found then return null; end if;
  select * into saved from private.kgn_issued_composition_bills where order_id=p_order_id;
  if found then
    perform private.kgn_capture_bill_payment(p_order_id);
    delete from private.kgn_bill_automation_pending where order_id=p_order_id;
    return saved.snapshot;
  end if;
  select * into cfg from private.kgn_bill_issuance_control where singleton for share;
  if not found or not cfg.enabled or cfg.enabled_from is null then reason := 'setup_disabled';
  elsif o.created_at is null or o.created_at < cfg.enabled_from then reason := 'earlier_order';
  elsif o.checkout_mode is distinct from 'direct' or o.payment_method is distinct from 'online'
    or o.status not in ('confirmed','packed') or o.retailer_user_id is null
    or not exists(select 1 from public.kgn_retailers r where r.user_id=o.retailer_user_id and r.status='approved') then
      reason := 'order_not_eligible';
  elsif o.order_number is null or o.order_number not between 10000 and 999999999999999
    or o.delivery_payment is distinct from 'courier_collect' or o.shipping_paise is distinct from 0
    or o.subtotal_paise is null or o.subtotal_paise not between 1 and 9007199254740991 then
      reason := 'order_data_invalid';
  else
    select * into profile from private.kgn_retailer_bill_profiles where retailer_user_id=o.retailer_user_id;
    if not found then reason := 'billing_profile_required';
    else
      select * into marks from private.kgn_bill_signer_assets where version=cfg.signer_version;
      if not found then reason := 'signer_not_ready'; end if;
    end if;
  end if;
  if reason is null then
    if jsonb_typeof(o.items) is distinct from 'array' then reason := 'order_data_invalid';
    elsif jsonb_array_length(o.items) not between 1 and 30 then reason := 'order_data_invalid';
    else
      for line in select value from jsonb_array_elements(o.items) loop
        if jsonb_typeof(line) is distinct from 'object' then reason := 'order_data_invalid'; exit;
        elsif not (
          (line ? 'hsn' and not (line ? 'hsn_parts') and jsonb_typeof(line->'hsn')='string'
            and coalesce(line->>'hsn','') ~ '^[0-9]{4}([0-9]{2}){0,2}$')
          or (not (line ? 'hsn') and line ? 'hsn_parts' and private.kgn_hsn_parts_valid(line->'hsn_parts'))
        ) then
          reason := 'hsn_required'; exit;
        elsif jsonb_typeof(line->'quantity') is distinct from 'number'
          or jsonb_typeof(line->'rate_paise') is distinct from 'number'
          or coalesce(line->>'quantity','') !~ '^[1-9][0-9]{0,8}$'
          or coalesce(line->>'rate_paise','') !~ '^[1-9][0-9]{0,9}$'
          or length(btrim(coalesce(nullif(line->>'name_hi',''),line->>'name','')))<1 then
            reason := 'order_data_invalid'; exit;
        end if;
        has_parts := has_parts or line ? 'hsn_parts';
        total := total + (line->>'quantity')::numeric * (line->>'rate_paise')::numeric;
      end loop;
      if reason is null and total is distinct from o.subtotal_paise::numeric then reason := 'order_data_invalid'; end if;
    end if;
  end if;
  if reason is not null then
    insert into private.kgn_bill_automation_pending(order_id,reason,checked_at)
    values(o.id,reason,clock_timestamp()) on conflict(order_id) do update
      set reason=excluded.reason,checked_at=excluded.checked_at;
    return jsonb_build_object('bill_pending',true,'order_number',o.order_number,'reason',reason);
  end if;

  -- Optional hosted delivery columns are read through JSON; no checkout/schema replacement.
  -- A complete Bill To profile permits issuance while the separate Ship To is still pending.
  if coalesce(to_jsonb(o)->>'whatsapp_delivery_pending','false')='true'
    or length(btrim(coalesce(o.address,'')))<10 or length(btrim(coalesce(o.city,'')))<2
    or coalesce(o.pincode,'') !~ '^[1-9][0-9]{5}$' then
      delivery := jsonb_build_object('pending',true);
  else delivery := jsonb_build_object('pending',false,'address',o.address,'city',o.city,'pincode',o.pincode);
  end if;
  issued := clock_timestamp(); day := (issued at time zone 'Asia/Kolkata')::date;
  fy := extract(year from day)::integer - case when extract(month from day)<4 then 1 else 0 end;
  bill := jsonb_build_object('id',o.id,'order_number',o.order_number,'bill_issued',true,
    'issue_date',day,'issued_at',issued,'financial_year_start',fy,'template_version',case when has_parts then 'composition-v2' else 'composition-v1' end,
    'supplier',jsonb_build_object('name','K.G.N. FASHION ZONE','gstin','09AXKPA0346E1ZV',
      'address','Ground Floor, Haji Islam Market, Nedula Chauraha, Khalilabad, Sant Kabir Nagar, Uttar Pradesh - 272175',
      'signer_version',marks.version,'signature_sha256',encode(sha256(marks.signature_png),'hex'),
      'stamp_sha256',encode(sha256(marks.stamp_png),'hex')),
    'items',o.items,'subtotal_paise',o.subtotal_paise,'shipping_paise',o.shipping_paise,
    'delivery_payment',o.delivery_payment,'payment_method',o.payment_method,
    'billing_state_code',profile.billing_state_code,
    'recipient',jsonb_build_object('name',profile.name,'address',profile.address,
      'gstin',case when profile.registration='unregistered' then 'Unregistered' else profile.tax_id end,
      'registration',profile.registration,'state_code',profile.billing_state_code),
    'delivery_recipient',delivery);
  insert into private.kgn_issued_composition_bills(order_id,bill_number,retailer_user_id,issued_at,
    issue_date,financial_year_start,issued_by,issue_source,snapshot)
  values(o.id,o.order_number,o.retailer_user_id,issued,day,fy,marks.approved_by,'automatic',bill);
  perform private.kgn_capture_bill_payment(o.id);
  delete from private.kgn_bill_automation_pending where order_id=o.id;
  return bill;
exception when others then
  -- The billing subtransaction rolls back, but checkout/payment facts must still commit.
  -- Record a safe, observable failure; never label a failed insert as an issued bill.
  insert into private.kgn_bill_automation_pending(order_id,reason,checked_at)
  select id,'automation_error',clock_timestamp() from public.kgn_orders where id=p_order_id
  on conflict(order_id) do update set reason=excluded.reason,checked_at=excluded.checked_at;
  return jsonb_build_object('bill_pending',true,'order_number',o.order_number,'reason','automation_error');
end;
$$;
revoke all on function private.kgn_maybe_issue_composition_bill(uuid) from public, anon, authenticated, service_role;


-- Existing service catalogue routines retain their photo, stock, grant and pricing
-- behavior. Omitted scalar HSN preserves groups; an explicit scalar replaces them.
CREATE OR REPLACE FUNCTION public.kgn_whatsapp_catalog_draft(p_phone text, p_sku text, p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  item public.products%rowtype;
  matches uuid[];
  catalog_photos text[];
  public_photos text[];
  price_sizes text[];
  bundles integer[];
  admin_id uuid;
  previous_sub text;
  previous_claims text;
  balance integer;
  chosen_hsn text;
  chosen_hsn_parts jsonb;
begin
  select grant_window.user_id into admin_id
  from private.kgn_whatsapp_catalog_access grant_window
  join public.admin_users admin on admin.user_id = grant_window.user_id
  where grant_window.expires_at > statement_timestamp()
  order by grant_window.expires_at desc, grant_window.user_id limit 1;
  if p_phone is distinct from '7905275441' or admin_id is null then
    return jsonb_build_object('status', 'locked');
  end if;
  if p_sku is null or p_sku !~ '^[A-Z0-9][A-Z0-9 ._-]{0,39}$'
      or p_action is null or p_action not in ('get', 'new', 'edit', 'photos', 'stock') then
    return jsonb_build_object('status', 'invalid');
  end if;

  if p_action = 'new' then
    -- The app inserts directly too. Hold this lock only for the SKU check and insert.
    lock table public.products in share row exclusive mode;
  end if;
  if p_action = 'get' then
    select array(select id from public.products where upper(btrim(sku)) = p_sku order by id limit 2) into matches;
  else
    select array(select id from public.products where upper(btrim(sku)) = p_sku order by id limit 2 for update) into matches;
  end if;
  if cardinality(matches) > 1 or (p_action = 'new' and cardinality(matches) = 1) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if p_action <> 'new' and cardinality(matches) = 0 then
    return jsonb_build_object('status', 'missing');
  end if;
  if cardinality(matches) = 1 then select * into item from public.products where id = matches[1]; end if;
  if p_action = 'get' then
    return jsonb_build_object('status','found','item',jsonb_build_object(
      'id', item.id, 'updated_at', item.updated_at, 'published', item.published,
      'image_paths', case when cardinality(item.image_paths) > 0 then item.image_paths
        when item.image_path <> '' then array[item.image_path] else array[]::text[] end,
      'public_image_paths', item.public_image_paths, 'name_hi', item.name_hi, 'name_en', item.name_en,
      'name_ur', item.name_ur, 'stock_qty', item.stock_qty, 'is_new', item.is_new, 'is_featured', item.is_featured,
      'hsn', item.hsn, 'hsn_parts', item.hsn_parts, 'size_options', item.size_options
    ));
  end if;
  if not public.kgn_can_add_whatsapp_catalog_product(p_phone) then
    return jsonb_build_object('status', 'locked');
  end if;

  if p_action = 'stock' then
    if p_data->>'action' is distinct from 'opening' then
      return jsonb_build_object('status','stock_rejected');
    end if;
    -- This service-only wrapper uses the existing audited app action and its authorizing admin.
    -- Restore both JWT settings immediately. No identity is accepted from the WhatsApp message.
    previous_sub := current_setting('request.jwt.claim.sub', true);
    previous_claims := current_setting('request.jwt.claims', true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    balance := public.kgn_stock_action(item.id, p_data->>'action', (p_data->>'quantity')::integer, p_data->>'note');
    perform set_config('request.jwt.claim.sub', coalesce(previous_sub,''), true);
    perform set_config('request.jwt.claims', coalesce(previous_claims,''), true);
    return jsonb_build_object('status','stock_saved', 'balance', balance);
  end if;

  if p_action = 'photos' then
    if item.updated_at is distinct from (p_data->>'expected')::timestamptz then
      return jsonb_build_object('status', 'stale');
    end if;
    select array(select jsonb_array_elements_text(p_data->'original')) into catalog_photos;
    select array(select jsonb_array_elements_text(p_data->'public')) into public_photos;
  elsif p_action = 'new' then
    select array(select jsonb_array_elements_text(p_data->'original')) into catalog_photos;
    public_photos := array[]::text[];
  end if;

  if p_action in ('new', 'photos') then
    if cardinality(catalog_photos) > 4 or cardinality(public_photos) > 4 then
      return jsonb_build_object('status', 'invalid');
    end if;
    if item.published and cardinality(catalog_photos) = 0 then
      return jsonb_build_object('status', 'photo_required');
    end if;
    if exists (
      select 1 from unnest(catalog_photos) as paths(path)
      where not path = any(coalesce(item.image_paths,array[]::text[])) and path is distinct from item.image_path
        and not exists (select 1 from storage.objects where name = path and bucket_id = 'product-photos')
    ) or exists (
      select 1 from unnest(public_photos) as paths(path)
      where not path = any(coalesce(item.public_image_paths,array[]::text[]))
        and not exists (select 1 from storage.objects where name = path and bucket_id = 'public-catalogue')
    ) then
      return jsonb_build_object('status', 'photo_required');
    end if;
  end if;
  if p_action = 'photos' then
    update public.products set image_path = coalesce(catalog_photos[1],''), image_paths = catalog_photos,
      public_image_paths = public_photos, updated_at = clock_timestamp() where id = item.id;
    return jsonb_build_object('status','photos_saved');
  end if;

  -- Optional explicit product classification. Old 13-field edits omit this key.
  -- A named heading preserves an existing more precise code in that heading.
  chosen_hsn := item.hsn;
  chosen_hsn_parts := item.hsn_parts;
  if p_data ? 'hsn' then
    if jsonb_typeof(p_data->'hsn') is distinct from 'string' then
      return jsonb_build_object('status','invalid');
    end if;
    chosen_hsn := btrim(p_data->>'hsn');
    chosen_hsn_parts := null;
    if chosen_hsn !~ '^[0-9]{4}([0-9]{2}){0,2}$' then
      return jsonb_build_object('status','invalid');
    end if;
  end if;
  if p_data ? 'hsn_preset' then
    if p_data->'hsn_preset' is distinct from 'true'::jsonb or not (p_data ? 'hsn')
        or chosen_hsn !~ '^[0-9]{4}$' then
      return jsonb_build_object('status','invalid');
    end if;
    if item.hsn ~ '^[0-9]{6}([0-9]{2})?$' and left(item.hsn,4) = chosen_hsn then
      chosen_hsn := item.hsn;
    end if;
  end if;

  select array(select jsonb_array_elements_text(p_data->'size_options')) into price_sizes;
  select array(select jsonb_array_elements_text(p_data->'pack_options')::integer) into bundles;
  if cardinality(price_sizes) < 1 or cardinality(bundles) < 1 then
    return jsonb_build_object('status','invalid');
  end if;
  if chosen_hsn_parts is not null and not private.kgn_product_hsn_parts_valid(chosen_hsn_parts,price_sizes) then
    return jsonb_build_object('status','invalid');
  end if;
  if item.published and (chosen_hsn is not null or chosen_hsn_parts is not null)
      and not private.kgn_product_hsn_complete(chosen_hsn,chosen_hsn_parts,price_sizes) then
    return jsonb_build_object('status','hsn_required');
  end if;
  if p_action = 'new' then
    insert into public.products (sku, category, name_hi, name_en, name_ur, desc_hi, desc_en, desc_ur,
      unit, rate, moq, size_options, pack_options, size_rates, size_original_rates, is_new, is_featured,
      image_path, image_paths, public_image_paths, published, hsn)
    values (p_sku,p_data->>'category',p_data->>'name_hi',p_data->>'name_en',p_data->>'name_ur',
      p_data->>'desc_hi',p_data->>'desc_en',p_data->>'desc_ur',p_data->>'unit',(p_data->>'rate')::numeric,
      (select min(pack) from unnest(bundles) as pack),price_sizes,bundles,p_data->'size_rates',p_data->'size_original_rates',
      (p_data->>'is_new')::boolean,(p_data->>'is_featured')::boolean,coalesce(catalog_photos[1],''),
      catalog_photos,public_photos,false,chosen_hsn);
    return jsonb_build_object('status','draft_saved');
  end if;

  update public.products set category = p_data->>'category', name_hi = p_data->>'name_hi',
    name_en = p_data->>'name_en', name_ur = p_data->>'name_ur', desc_hi = p_data->>'desc_hi',
    desc_en = p_data->>'desc_en', desc_ur = p_data->>'desc_ur', unit = p_data->>'unit',
    rate = (p_data->>'rate')::numeric, sale_rate = null, moq = (select min(pack) from unnest(bundles) as pack),
    size_options = price_sizes, pack_options = bundles, size_rates = p_data->'size_rates',
    size_original_rates = p_data->'size_original_rates', is_new = (p_data->>'is_new')::boolean,
    is_featured = (p_data->>'is_featured')::boolean, hsn = chosen_hsn, hsn_parts = chosen_hsn_parts,
    updated_at = clock_timestamp() where id = item.id;
  return jsonb_build_object('status','edited');
end;
$function$;

CREATE OR REPLACE FUNCTION public.kgn_apply_whatsapp_catalog_visibility(p_phone text, p_sku text, p_published boolean)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  ids uuid[];
  item public.products%rowtype;
begin
  if p_phone is distinct from '7905275441' or not exists (
    select 1 from private.kgn_whatsapp_catalog_access grant_window
    join public.admin_users admin on admin.user_id = grant_window.user_id
    where grant_window.expires_at > statement_timestamp()
  ) then
    return 'locked';
  end if;
  if p_published is null or p_sku is null or octet_length(p_sku) > 160
     or btrim(p_sku) = '' then
    return 'invalid';
  end if;
  select array(select p.id from public.products p where lower(btrim(p.sku)) = lower(btrim(p_sku))
               order by p.id limit 2 for update) into ids;
  if cardinality(ids) = 0 then return 'missing'; end if;
  if cardinality(ids) > 1 then return 'duplicate'; end if;
  select * into item from public.products where id = ids[1];
  if p_published and nullif(item.image_path, '') is null and cardinality(item.image_paths) = 0 then
    return 'photo_required';
  end if;
  if p_published and not private.kgn_product_hsn_complete(item.hsn,item.hsn_parts,item.size_options) then
    return 'hsn_required';
  end if;
  update public.products
    set published = p_published, updated_at = statement_timestamp()
    where id = item.id and published is distinct from p_published;
  return case when p_published then 'listed' else 'hidden' end;
end
$function$;

-- These service wrappers continue to require the existing owner + active grant.
-- No anonymous or signed-in client receives a new callable catalogue RPC.
revoke all on function public.kgn_whatsapp_catalog_draft(text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.kgn_whatsapp_catalog_draft(text,text,text,jsonb) to service_role;
revoke all on function public.kgn_apply_whatsapp_catalog_visibility(text,text,boolean) from public, anon, authenticated;
grant execute on function public.kgn_apply_whatsapp_catalog_visibility(text,text,boolean) to service_role;

-- A separate, narrow revision-checked operation changes classification only.
-- It retains the deployed owner phone, active registered-admin grant and access
-- dependency. No identity, price, stock, photos or publication flag is accepted.
create function public.kgn_whatsapp_catalog_hsn_parts(
  p_phone text,p_sku text,p_expected timestamptz,p_parts jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare ids uuid[]; item public.products%rowtype;
begin
  if p_phone is distinct from '7905275441' or not exists(
    select 1 from private.kgn_whatsapp_catalog_access grant_window
    join public.admin_users admin on admin.user_id=grant_window.user_id
    where grant_window.expires_at>statement_timestamp()
  ) then return jsonb_build_object('status','locked'); end if;
  if p_sku is null or p_sku !~ '^[A-Z0-9][A-Z0-9 ._-]{0,39}$'
    or p_expected is null then return jsonb_build_object('status','invalid'); end if;
  select array(select id from public.products where upper(btrim(sku))=p_sku order by id limit 2 for update) into ids;
  if cardinality(ids)=0 then return jsonb_build_object('status','missing'); end if;
  if cardinality(ids)>1 then return jsonb_build_object('status','duplicate'); end if;
  select * into item from public.products where id=ids[1];
  if not public.kgn_can_add_whatsapp_catalog_product(p_phone) then
    return jsonb_build_object('status','locked');
  end if;
  if item.updated_at is distinct from p_expected then return jsonb_build_object('status','stale'); end if;
  if not private.kgn_product_hsn_parts_valid(p_parts,item.size_options) then
    return jsonb_build_object('status','invalid');
  end if;
  if item.published and not private.kgn_product_hsn_complete(null,p_parts,item.size_options) then
    return jsonb_build_object('status','hsn_required');
  end if;
  update public.products set hsn=null,hsn_parts=p_parts,updated_at=clock_timestamp() where id=item.id;
  return jsonb_build_object('status','edited');
end;
$$;
revoke all on function public.kgn_whatsapp_catalog_hsn_parts(text,text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.kgn_whatsapp_catalog_hsn_parts(text,text,timestamptz,jsonb) to service_role;
