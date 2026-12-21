-- Product-specific classification chosen by an existing catalogue administrator.
-- Do not derive HSN from the broad ladies/gents/kids category or backfill orders.
alter table public.products
  add column hsn text
  constraint kgn_products_hsn_format
  check (hsn is null or hsn ~ '^[0-9]{4}([0-9]{2}){0,2}$');

comment on column public.products.hsn is
  'Admin-entered product HSN; format validation does not establish classification. Copied into new order items.';

-- Existing product RLS continues to restrict writes to catalogue administrators.
-- Column grants also preserve SELECT * for existing readers after adding a column.
grant select(hsn) on public.products to anon, authenticated;
grant insert(hsn), update(hsn) on public.products to authenticated;

-- Internal trigger only: the order's existing server-side writers already check
-- the cart, retailer and prices. The definer reads the authoritative catalogue
-- even when a service route has no auth.uid(); it exposes no callable public RPC.
create function private.kgn_snapshot_order_hsn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Do not introduce unrelated shape restrictions on legacy/service writers.
  if jsonb_typeof(new.items) is distinct from 'array' then
    return new;
  end if;

  select coalesce(jsonb_agg(
    case when jsonb_typeof(line.item) = 'object' then
      (line.item - 'hsn') || case when product.hsn is not null
        then jsonb_build_object('hsn', product.hsn)
        else '{}'::jsonb
      end
    else line.item end
    order by line.position
  ), '[]'::jsonb)
  into new.items
  from jsonb_array_elements(new.items) with ordinality as line(item, position)
  left join public.products as product on product.id = case
    when line.item->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (line.item->>'id')::uuid
    else null
  end;

  return new;
end;
$$;

revoke all on function private.kgn_snapshot_order_hsn() from public, anon, authenticated;

-- INSERT only: catalogue edits and payment/status changes never rewrite an
-- existing order's saved HSN. Unknown codes remain absent, rather than guessed.
create trigger kgn_order_hsn_snapshot
before insert on public.kgn_orders
for each row execute function private.kgn_snapshot_order_hsn();
