alter table public.products add column garment_category text;
alter table public.products add constraint products_garment_category_group_check check (
  garment_category is null or case category
    when 'kids' then garment_category in ('kids-frock', 'kids-jeans-top', 'kids-pant-shirt', 'kids-jeans-tshirt', 'baby-girl-0-1', 'baby-boy-0-1', 'baby-unisex-0-1', 'baby-top-shorts', 'kids-coord', 'kids-ethnic', 'kids-nightwear', 'kids-other')
    when 'ladies' then garment_category in ('ladies-jeans', 'ladies-top', 'ladies-pant', 'ladies-shirt', 'ladies-maxi', 'ladies-dress', 'ladies-kurti', 'ladies-suit', 'ladies-coord', 'ladies-ethnic', 'ladies-nightwear', 'ladies-other')
    when 'gents' then garment_category in ('gents-shirt', 'gents-tshirt', 'gents-jeans', 'gents-pant', 'gents-pant-shirt', 'gents-jeans-tshirt', 'gents-kurta', 'gents-other')
    else false
  end
);

update public.products
set garment_category = case sku
  when 'KGN-001' then 'baby-top-shorts'
  when 'KGN-002' then 'kids-frock'
  when 'KGN-003' then 'kids-pant-shirt'
  when 'KGN-004' then 'kids-jeans-top'
end, updated_at = now()
where category = 'kids' and garment_category is null
and sku in ('KGN-001', 'KGN-002', 'KGN-003', 'KGN-004');

create function public.kgn_catalog_garment_categories(p_ids uuid[])
returns table(id uuid, garment_category text)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.garment_category from public.products p
  where cardinality(p_ids) between 1 and 250 and p.id = any(p_ids)
    and p.published and p.garment_category is not null;
$$;
revoke all on function public.kgn_catalog_garment_categories(uuid[]) from public;
grant execute on function public.kgn_catalog_garment_categories(uuid[]) to anon, authenticated;
