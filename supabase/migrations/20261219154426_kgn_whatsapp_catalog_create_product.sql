create function public.kgn_can_add_whatsapp_catalog_product(p_phone text)
returns boolean
language sql stable security invoker set search_path = ''
as $$
  select coalesce(p_phone = '7905275441', false) and exists (
    select 1 from private.kgn_whatsapp_catalog_access grant_window
    join public.admin_users admin on admin.user_id = grant_window.user_id
    where grant_window.expires_at > statement_timestamp()
  );
$$;

create function public.kgn_add_whatsapp_catalog_product(
  p_phone text, p_id uuid, p_details jsonb, p_photo text
) returns text
language plpgsql security invoker set search_path = ''
as $$
declare
  sku_code text := upper(trim(p_details->>'sku'));
  sizes text[];
  packs integer[];
  rates jsonb := p_details->'size_rates';
  rate_min numeric;
begin
  if not public.kgn_can_add_whatsapp_catalog_product(p_phone) then return 'locked'; end if;
  if p_id is null or sku_code is null or sku_code !~ '^[A-Z0-9][A-Z0-9-]{0,39}$'
     or p_photo is null or p_photo !~ '^products/[0-9a-f-]{36}[.]jpg$'
     or jsonb_typeof(rates) is distinct from 'object' then
    return 'invalid';
  end if;
  if (select count(*) from storage.objects
      where name = p_photo and bucket_id in ('product-photos','public-catalogue')) <> 2 then
    return 'photo_required';
  end if;

  select array(select jsonb_array_elements_text(p_details->'size_options')) into sizes;
  select array(select (jsonb_array_elements_text(p_details->'pack_options'))::integer) into packs;
  select min(value::numeric) into rate_min from jsonb_each_text(rates);
  if cardinality(sizes) < 1 or cardinality(packs) < 1 or rate_min is null or rate_min <= 0 then
    return 'invalid';
  end if;

  -- The app also writes products directly. Serialize this short SKU check and
  -- insert with concurrent catalog writes while leaving ordinary reads available.
  lock table public.products in share row exclusive mode;
  if exists (select 1 from public.products where id = p_id and image_path = p_photo and sku = sku_code) then
    return 'created';
  end if;
  if exists (select 1 from public.products where upper(btrim(sku)) = sku_code) then return 'duplicate'; end if;
  if not public.kgn_can_add_whatsapp_catalog_product(p_phone) then return 'locked'; end if;

  insert into public.products (
    id, sku, category, name_hi, name_en, name_ur, unit, stock_qty, is_new, published,
    size_options, pack_options, size_rates, rate, moq, image_path, image_paths, public_image_paths
  ) values (
    p_id, sku_code, p_details->>'category', p_details->>'name', p_details->>'name', p_details->>'name',
    'piece', (p_details->>'stock_qty')::integer, true, true, sizes, packs, rates, rate_min,
    (select min(pack) from unnest(packs) as pack), p_photo, array[p_photo], array[p_photo]
  );
  return 'created';
end;
$$;

revoke all on function public.kgn_can_add_whatsapp_catalog_product(text) from public, anon, authenticated;
revoke all on function public.kgn_add_whatsapp_catalog_product(text, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.kgn_can_add_whatsapp_catalog_product(text) to service_role;
grant execute on function public.kgn_add_whatsapp_catalog_product(text, uuid, jsonb, text) to service_role;
