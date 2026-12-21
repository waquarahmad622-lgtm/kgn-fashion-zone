-- REVIEW CANDIDATE ONLY: create a numbered migration with the Supabase CLI
-- after staging tests. Apply after matching frontend/backend release readiness.
-- Preserve product-level stock and existing ledger; opt-in allocation only.
BEGIN;
create table private.kgn_size_inventory (
  product_id uuid primary key references public.products(id) on delete restrict,
  counts jsonb not null check(jsonb_typeof(counts)='object'),
  updated_at timestamptz not null default clock_timestamp()
);
alter table private.kgn_size_inventory enable row level security;
revoke all on private.kgn_size_inventory from public,anon,authenticated,service_role;
create table private.kgn_size_inventory_audit (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products(id) on delete restrict,
  action text not null, size_label text, previous_counts jsonb, new_counts jsonb not null,
  performed_by uuid references auth.users(id) on delete set null,
  order_id uuid, note text not null, created_at timestamptz not null default clock_timestamp()
);
alter table private.kgn_size_inventory_audit enable row level security;
revoke all on private.kgn_size_inventory_audit from public,anon,authenticated,service_role;

create function private.kgn_size_reserved(p_id uuid,p_exclude uuid default null) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(q.size_label,q.qty),'{}'::jsonb) from (
    select coalesce(x->>'size','') size_label,sum((x->>'quantity')::bigint) qty
    from public.kgn_orders o cross join lateral jsonb_array_elements(o.items) x
    where o.status in ('confirmed','packed') and o.id is distinct from p_exclude and x->>'id'=p_id::text
    group by 1
  ) q;
$$;
revoke all on function private.kgn_size_reserved(uuid,uuid) from public,anon,authenticated,service_role;

-- Inventory size keys are independent of sale listing. Explicit counts only;
-- required listed/reserved labels must be covered at initial allocation.
create function private.kgn_validate_size_counts(p_sizes text[],p_counts jsonb,p_reserved jsonb) returns bigint
language plpgsql immutable set search_path='' as $$
declare kv record; total bigint:=0;
begin
  if jsonb_typeof(p_counts) is distinct from 'object' then
    raise exception 'Size counts must be an object';
  end if;
  if (select count(*) from jsonb_object_keys(p_counts)) not between 1 and 100
    or exists(select 1 from unnest(p_sizes) s where s is null or not (p_counts ? s)) then
    raise exception 'Enter exact quantities for every listed size';
  end if;
  for kv in select key,value from jsonb_each(p_counts) loop
    if kv.key !~ '^[A-Z0-9-]{1,20}$' or jsonb_typeof(kv.value)<>'number' or kv.value::text !~ '^(0|[1-9][0-9]{0,7})$' or (kv.value::text)::bigint>10000000 then
      raise exception 'Invalid size stock quantity';
    end if;
    total:=total+(kv.value::text)::bigint;
  end loop;
  if total>10000000 then raise exception 'Stock limit exceeded'; end if;
  if exists(select 1 from jsonb_each_text(p_reserved) r where not (p_counts ? r.key) or (p_counts->>r.key)::bigint<r.value::bigint) then
    raise exception 'Resolve existing reserved sizes before changing size stock';
  end if;
  return total;
end $$;
revoke all on function private.kgn_validate_size_counts(text[],jsonb,jsonb) from public,anon,authenticated,service_role;

-- Existing catalogue edits and old aggregate-only stock writers cannot silently
-- invalidate an allocated product. Existing unallocated SKUs remain compatible.
create function private.kgn_size_stock_product_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare m jsonb; expected bigint;
begin
  select counts into m from private.kgn_size_inventory where product_id=new.id;
  if not found then return new; end if;
  -- Listing/unlisting a size never changes its inventory. New listed sizes
  -- without a count remain unknown and are blocked by the reservation guard.
  expected:=private.kgn_validate_size_counts(array[]::text[],m,'{}'::jsonb);
  if new.stock_qty is distinct from expected::integer then raise exception 'Use size-wise inventory for this product'; end if;
  return new;
end $$;
revoke all on function private.kgn_size_stock_product_guard() from public,anon,authenticated,service_role;
create trigger kgn_size_stock_product_guard before update of stock_qty,size_options on public.products
for each row execute function private.kgn_size_stock_product_guard();

create function public.kgn_allocate_size_stock(p_product_id uuid,p_counts jsonb,p_expected timestamptz,p_note text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p public.products; total bigint; r jsonb; n text:=btrim(coalesce(p_note,''));
begin
  if auth.uid() is null or not private.is_kgn_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
  select * into p from public.products where id=p_product_id for update;
  if not found or p.updated_at is distinct from p_expected then raise exception 'Product changed; refresh inventory'; end if;
  if exists(select 1 from private.kgn_size_inventory where product_id=p.id) then raise exception 'Size inventory already initialized'; end if;
  if length(n) not between 1 and 180 then raise exception 'Enter count reference'; end if;
  r:=private.kgn_size_reserved(p.id);
  total:=private.kgn_validate_size_counts(p.size_options,p_counts,r);
  if p.stock_qty is not null and total<>p.stock_qty then raise exception 'Size counts must equal existing physical stock; reconcile total first'; end if;
  insert into private.kgn_size_inventory(product_id,counts) values(p.id,p_counts);
  update public.products set stock_qty=total::int,updated_at=clock_timestamp() where id=p.id;
  if p.stock_qty is null then
    insert into public.inventory_movements(product_id,action,delta,previous_qty,new_qty,note,performed_by)
      values(p.id,'opening',total::int,null,total::int,'Size opening: '||n,auth.uid());
  end if;
  insert into private.kgn_size_inventory_audit(product_id,action,new_counts,performed_by,note)
    values(p.id,'allocate',p_counts,auth.uid(),n);
  return p_counts;
end $$;
revoke all on function public.kgn_allocate_size_stock(uuid,jsonb,timestamptz,text) from public,anon,authenticated,service_role;
grant execute on function public.kgn_allocate_size_stock(uuid,jsonb,timestamptz,text) to authenticated;

-- Internal mutation used by both authorized inventory edits and order dispatch.
create function private.kgn_move_size_stock(p_id uuid,p_size text,p_action text,p_quantity integer,p_note text,p_exclude uuid default null) returns integer
language plpgsql set search_path='' as $$
declare p public.products; old_counts jsonb; next_counts jsonb; old_q integer; new_q bigint; total bigint; n text:=btrim(coalesce(p_note,''));
begin
  select * into p from public.products where id=p_id for update;
  if not found then raise exception 'Unknown product'; end if;
  select counts into old_counts from private.kgn_size_inventory where product_id=p.id for update;
  if not found or p_size is null or p_size !~ '^[A-Z0-9-]{1,20}$' then raise exception 'Choose a valid size'; end if;
  if p_action='opening' and (old_counts ? p_size) then raise exception 'Size already counted; use correction'; end if;
  if p_action is distinct from 'opening' and not (old_counts ? p_size) then raise exception 'Count this size first'; end if;
  if p_quantity is null or p_quantity not between 0 and 10000000 or p_action is null or p_action not in ('opening','purchase','return','sale','damage','correction') then raise exception 'Invalid stock action'; end if;
  if length(n)>180 or (p_action in ('opening','damage','correction') and n='') then raise exception 'Enter valid reason'; end if;
  if p_action not in ('opening','correction') and p_quantity=0 then raise exception 'Quantity must be positive'; end if;
  old_q:=coalesce((old_counts->>p_size)::integer,0);
  new_q:=case when p_action in ('opening','correction') then p_quantity when p_action in ('purchase','return') then old_q::bigint+p_quantity else old_q::bigint-p_quantity end;
  if new_q not between 0 and 10000000 or (new_q=old_q and p_action<>'opening') then raise exception 'Invalid or unchanged size balance'; end if;
  next_counts:=jsonb_set(old_counts,array[p_size],to_jsonb(new_q),true);
  total:=private.kgn_validate_size_counts(array[]::text[],next_counts,private.kgn_size_reserved(p.id,p_exclude));
  update private.kgn_size_inventory set counts=next_counts,updated_at=clock_timestamp() where product_id=p.id;
  update public.products set stock_qty=total::int,updated_at=clock_timestamp() where id=p.id;
  insert into public.inventory_movements(product_id,action,delta,previous_qty,new_qty,note,performed_by)
    -- An additional size is not a second product opening. Keep the original ledger semantics.
    values(p.id,case when p_action='opening' then 'correction' else p_action end,(new_q-old_q)::int,p.stock_qty,total::int,left('Size '||p_size||case when p_action='opening' then ' first count: ' else ': ' end||n,240),auth.uid());
  insert into private.kgn_size_inventory_audit(product_id,action,size_label,previous_counts,new_counts,performed_by,order_id,note)
    values(p.id,p_action,p_size,old_counts,next_counts,auth.uid(),p_exclude,n);
  return total::int;
end $$;
revoke all on function private.kgn_move_size_stock(uuid,text,text,integer,text,uuid) from public,anon,authenticated,service_role;
create function public.kgn_size_stock_action(p_product_id uuid,p_size text,p_action text,p_quantity integer,p_note text,p_expected timestamptz) returns integer
language plpgsql security definer set search_path='' as $$
declare p public.products;
begin
  if auth.uid() is null or not private.is_kgn_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
  select * into p from public.products where id=p_product_id for update;
  if not found or p.updated_at is distinct from p_expected then raise exception 'Product changed; refresh inventory'; end if;
  return private.kgn_move_size_stock(p.id,p_size,p_action,p_quantity,p_note,null);
end $$;
revoke all on function public.kgn_size_stock_action(uuid,text,text,integer,text,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.kgn_size_stock_action(uuid,text,text,integer,text,timestamptz) to authenticated;

-- One read-only availability source for all channels. Counts are physical stock;
-- only confirmed/packed orders reserve it (same policy as existing checkout).
create function private.kgn_size_stock_summary(p_id uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare p public.products; m jsonb; r jsonb; available jsonb:='{}'; physical jsonb:='{}'; reserved bigint; s text; q bigint;
begin
  select * into p from public.products where id=p_id;
  if not found then return null; end if;
  select counts into m from private.kgn_size_inventory where product_id=p.id;
  r:=private.kgn_size_reserved(p.id);
  select coalesce(sum(value::bigint),0) into reserved from jsonb_each_text(r);
  for s in select distinct k from (select unnest(coalesce(p.size_options,array[]::text[])) as k union all select jsonb_object_keys(coalesce(m,'{}'::jsonb)) union all select jsonb_object_keys(r)) u order by k loop
    q:=null;
    if m is not null then q:=(m->>s)::bigint;
    end if; -- aggregate-only stock is not proof of the count of a particular size
    physical:=physical||jsonb_build_object(s,q);
    available:=available||jsonb_build_object(s,case when q is null then null else greatest(0,q-coalesce((r->>s)::bigint,0)) end);
  end loop;
  return jsonb_build_object('id',p.id,'revision',p.updated_at,'managed',m is not null,'listed_sizes',coalesce(p.size_options,array[]::text[]),'physical',physical,'reserved',r,'total_physical',p.stock_qty,'total_reserved',reserved,'available',available,'total_available',case when p.stock_qty is null then null else greatest(0,p.stock_qty-reserved) end);
end $$;
revoke all on function private.kgn_size_stock_summary(uuid) from public,anon,authenticated,service_role;
-- Remove inventory-only labels and totals from retailer/WhatsApp responses.
create function private.kgn_size_stock_customer(p_summary jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select (p_summary-'physical'-'reserved'-'total_physical'-'total_reserved'-'revision'-'listed_sizes') ||
    jsonb_build_object('available', coalesce((select jsonb_object_agg(x.key,x.value)
      from jsonb_each(p_summary->'available') x where (p_summary->'listed_sizes') ? x.key),'{}'::jsonb),
      'total_available',case when (p_summary->>'managed')::boolean then
        (select sum((x.value::text)::bigint) from jsonb_each(p_summary->'available') x
        where (p_summary->'listed_sizes') ? x.key and jsonb_typeof(x.value)='number') else (p_summary->>'total_available')::bigint end);
$$;
revoke all on function private.kgn_size_stock_customer(jsonb) from public,anon,authenticated,service_role;
create function public.kgn_size_stock_read(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare admin boolean:=coalesce(private.is_kgn_admin(),false); result jsonb;
begin
  if auth.uid() is null or (not admin and not coalesce(private.kgn_retailer_allowed(),false)) then raise exception 'Approved retailer required' using errcode='42501'; end if;
  if p_ids is null or cardinality(p_ids)>250 then raise exception 'Invalid product list'; end if;
  select coalesce(jsonb_agg(case when admin then q.summary else private.kgn_size_stock_customer(q.summary) end),'[]'::jsonb) into result
  from (select private.kgn_size_stock_summary(p.id) summary from public.products p where p.id=any(p_ids) and (admin or p.published)) q;
  return result;
end $$;
revoke all on function public.kgn_size_stock_read(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.kgn_size_stock_read(uuid[]) to authenticated;
create function public.kgn_size_stock_whatsapp(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if p_ids is null or cardinality(p_ids)>250 then raise exception 'Invalid product list'; end if;
  return (select coalesce(jsonb_agg(private.kgn_size_stock_customer(private.kgn_size_stock_summary(p.id))),'[]'::jsonb) from public.products p where p.id=any(p_ids) and p.published);
end $$;
revoke all on function public.kgn_size_stock_whatsapp(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.kgn_size_stock_whatsapp(uuid[]) to service_role;

-- Serialize conversion and reservation using the same product locks already used
-- by both App and WhatsApp checkout. Recheck authoritative size, not client totals.
create function private.kgn_size_reservation_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare l record; m jsonb; r jsonb; line record; listed text[];
begin
  if new.status not in ('confirmed','packed') or jsonb_typeof(new.items) is distinct from 'array' then return new; end if;
  if tg_op='UPDATE' then
    if old.status in ('confirmed','packed') and old.items is not distinct from new.items then return new; end if;
  end if;
  for l in select distinct p.id product_id from public.products p join jsonb_array_elements(new.items) x on x->>'id'=p.id::text order by 1 loop
    select size_options into listed from public.products where id=l.product_id for update;
    select counts into m from private.kgn_size_inventory where product_id=l.product_id;
    if not found then continue; end if;
    r:=private.kgn_size_reserved(l.product_id,new.id);
    for line in select x->>'size' size_label,sum((x->>'quantity')::bigint) qty from jsonb_array_elements(new.items) x where x->>'id'=l.product_id::text group by 1 loop
      if line.size_label is null or not coalesce(line.size_label=any(listed),false) or not (m ? line.size_label) or line.qty is null or line.qty<=0
        or (m->>line.size_label)::bigint-coalesce((r->>line.size_label)::bigint,0)<line.qty then raise exception 'Not enough unreserved stock for selected size'; end if;
    end loop;
  end loop;
  return new;
end $$;
revoke all on function private.kgn_size_reservation_guard() from public,anon,authenticated,service_role;
create trigger kgn_size_reservation_guard before insert or update of status,items on public.kgn_orders
for each row execute function private.kgn_size_reservation_guard();

create function private.kgn_dispatch_size_stock(p_order uuid,p_product uuid,p_qty integer) returns void
language plpgsql set search_path='' as $$
declare o public.kgn_orders; l record;
begin
  perform 1 from public.products where id=p_product for update;
  if not exists(select 1 from private.kgn_size_inventory where product_id=p_product) then
    perform public.kgn_stock_action(p_product,'sale',p_qty,'Order dispatch '||p_order::text); return;
  end if;
  select * into o from public.kgn_orders where id=p_order for update;
  if not found or o.status<>'packed' then raise exception 'Order must be packed before stock dispatch'; end if;
  if (select sum((x->>'quantity')::bigint) from jsonb_array_elements(o.items) x where x->>'id'=p_product::text) is distinct from p_qty::bigint then raise exception 'Dispatch quantity mismatch'; end if;
  for l in select x->>'size' size_label,sum((x->>'quantity')::int)::int qty from jsonb_array_elements(o.items) x where x->>'id'=p_product::text group by 1 order by 1 loop
    perform private.kgn_move_size_stock(p_product,l.size_label,'sale',l.qty,'Order dispatch '||p_order::text,p_order);
  end loop;
end $$;
revoke all on function private.kgn_dispatch_size_stock(uuid,uuid,integer) from public,anon,authenticated,service_role;
-- Keep every other line and the original function ACL/identity. Fail closed if
-- deployed order management no longer has the exact reviewed dispatch call.
do $$
declare original text; needle text:=$needle$perform public.kgn_stock_action(l.product_id,'sale',l.qty,'Order dispatch '||o.id::text);$needle$;
begin
  select pg_get_functiondef('public.kgn_manage_order(uuid,text,bigint,text,text,text)'::regprocedure) into original;
  if (length(original)-length(replace(original,needle,'')))/length(needle)<>1 then raise exception 'Dispatch routine changed; review before migration'; end if;
  execute replace(original,needle,'perform private.kgn_dispatch_size_stock(o.id,l.product_id,l.qty);');
end $$;
COMMIT;
