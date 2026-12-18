-- Account-scoped order history for links shared from WhatsApp.
create function public.kgn_my_app_orders(
  p_before_at timestamptz default null, p_before_id uuid default null
)
returns table (
  id uuid,
  created_at timestamptz,
  status text,
  payment_status text,
  courier text,
  awb text,
  tracking_url text,
  receipt_available boolean
)
language sql stable
security definer
set search_path = ''
as $$
  select o.id, o.created_at, o.status, o.payment_status,
    o.courier, o.awb, o.tracking_url,
    o.payment_method = 'online' and o.payment_status = 'paid'
      and o.payment_link_id is not null and o.payment_reference is not null
      and exists (
        select 1 from public.kgn_order_events e
        where e.order_id = o.id and e.status = 'payment_verified'
      )
  from public.kgn_orders o
  where o.checkout_mode = 'direct'
    and o.retailer_user_id = (select auth.uid())
    and ((p_before_at is null and p_before_id is null)
      or (o.created_at, o.id) < (p_before_at, p_before_id))
  order by o.created_at desc, o.id desc
  limit 21;
$$;

revoke all on function public.kgn_my_app_orders(timestamptz,uuid) from public, anon;
grant execute on function public.kgn_my_app_orders(timestamptz,uuid) to authenticated;
