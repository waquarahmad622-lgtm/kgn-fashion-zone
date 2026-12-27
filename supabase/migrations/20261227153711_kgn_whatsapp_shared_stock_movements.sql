create table private.kgn_whatsapp_stock_receipts (
  reference text not null,
  product_id uuid not null,
  size_label text not null,
  action text not null,
  quantity integer not null,
  balance integer,
  primary key (reference, product_id, size_label, action)
);
alter table private.kgn_whatsapp_stock_receipts enable row level security;
revoke all on table private.kgn_whatsapp_stock_receipts from public, anon, authenticated;

create function public.kgn_whatsapp_stock_movement(
  p_phone text, p_sku text, p_size text, p_action text, p_quantity integer, p_reference text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  product public.products%rowtype;
  receipt private.kgn_whatsapp_stock_receipts%rowtype;
  actor uuid;
  old_subject text;
  old_claims text;
  final_balance integer;
  size_key text := upper(btrim(coalesce(p_size, '')));
  sku_key text := upper(btrim(coalesce(p_sku, '')));
  ref_key text := upper(btrim(coalesce(p_reference, '')));
begin
  if not public.kgn_can_add_whatsapp_catalog_product(p_phone) then
    raise exception 'Admin window is closed' using errcode = '42501';
  end if;
  select w.user_id into actor
  from private.kgn_whatsapp_catalog_access w
  join public.admin_users a on a.user_id = w.user_id
  where w.expires_at > statement_timestamp()
  order by w.expires_at desc, w.user_id
  limit 1;
  if actor is null then raise exception 'Admin window is closed' using errcode = '42501'; end if;
  if sku_key !~ '^[A-Z0-9][A-Z0-9._-]{0,39}$'
     or size_key !~ '^[A-Z0-9][A-Z0-9-]{0,19}$'
     or ref_key !~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'
     or p_quantity is null or p_quantity not between 0 and 10000000
     or (p_quantity = 0 and p_action is distinct from 'correction')
     or p_action is null or p_action not in ('purchase','sale','return','damage','correction') then
    raise exception 'Invalid inventory input' using errcode = '22023';
  end if;

  select p.* into strict product from public.products p where upper(btrim(p.sku))=sku_key for update;
  if exists(select 1 from private.kgn_size_inventory i where i.product_id=product.id) then
    if size_key = 'TOTAL' then raise exception 'Choose a counted size' using errcode = '22023'; end if;
  elsif size_key <> 'TOTAL' then
    raise exception 'Allocate size stock in the app first' using errcode = '22023';
  end if;
  insert into private.kgn_whatsapp_stock_receipts(reference,product_id,size_label,action,quantity)
    values(ref_key,product.id,size_key,p_action,p_quantity)
    on conflict do nothing;
  if not found then
    select * into strict receipt from private.kgn_whatsapp_stock_receipts r
     where r.reference=ref_key and r.product_id=product.id and r.size_label=size_key and r.action=p_action;
    if receipt.quantity <> p_quantity then
      raise exception 'Reference already used with a different quantity' using errcode = '23505';
    end if;
    return jsonb_build_object('status','already_recorded','balance',receipt.balance);
  end if;

  -- Apply the same owner-authorized inventory operation as the app. Keep its audit actor.
  old_subject := current_setting('request.jwt.claim.sub', true);
  old_claims := current_setting('request.jwt.claims', true);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  if size_key = 'TOTAL' then
    final_balance := public.kgn_stock_action(product.id,p_action,p_quantity,'WhatsApp · '||ref_key);
  else
    final_balance := public.kgn_size_stock_action(product.id,size_key,p_action,p_quantity,'WhatsApp · '||ref_key,product.updated_at);
  end if;
  perform set_config('request.jwt.claim.sub',coalesce(old_subject,''),true);
  perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
  update private.kgn_whatsapp_stock_receipts r set balance = final_balance
    where r.reference=ref_key and r.product_id=product.id and r.size_label=size_key and r.action=p_action;
  return jsonb_build_object('status','recorded','balance',final_balance);
end;
$$;
revoke all on function public.kgn_whatsapp_stock_movement(text,text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.kgn_whatsapp_stock_movement(text,text,text,text,integer,text) to service_role;
