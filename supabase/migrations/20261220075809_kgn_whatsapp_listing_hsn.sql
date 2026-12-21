-- Depends on 20261220051349_kgn_product_hsn_snapshot.sql.
-- Exact deployed v15 catalogue routines are retained, adding only optional HSN
-- input/output and the new-publication requirement. No products are backfilled.
-- Drafts, existing catalogue authorization, audited stock and photo rules remain.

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
      'hsn', item.hsn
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
  if p_data ? 'hsn' then
    if jsonb_typeof(p_data->'hsn') is distinct from 'string' then
      return jsonb_build_object('status','invalid');
    end if;
    chosen_hsn := btrim(p_data->>'hsn');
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
    is_featured = (p_data->>'is_featured')::boolean, hsn = chosen_hsn,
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
  if p_published and (item.hsn is null or item.hsn !~ '^[0-9]{4}([0-9]{2}){0,2}$') then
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

-- Cover both admin direct writes and the WhatsApp service path. Legacy published
-- products without HSN keep working for unrelated edits; this is not a backfill.
create function private.kgn_require_published_product_hsn()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  require_hsn boolean;
begin
  new.hsn := nullif(btrim(new.hsn), '');
  if tg_op = 'INSERT' then
    require_hsn := new.published is true;
  else
    require_hsn := new.published is true and
      (old.published is distinct from true or new.hsn is distinct from old.hsn);
  end if;
  if require_hsn and (new.hsn is null or new.hsn !~ '^[0-9]{4}([0-9]{2}){0,2}$') then
    raise exception 'A valid product HSN is required before publication'
      using errcode = '23514', constraint = 'kgn_published_product_hsn';
  end if;
  return new;
end;
$$;
revoke all on function private.kgn_require_published_product_hsn() from public, anon, authenticated;

create trigger kgn_product_publish_hsn
before insert or update of published, hsn on public.products
for each row execute function private.kgn_require_published_product_hsn();
