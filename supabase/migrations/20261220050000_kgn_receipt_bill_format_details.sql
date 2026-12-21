-- Add current order delivery details for the composition bill-format draft.
-- These fields are not an immutable issued-bill snapshot. No bill number or
-- issue date is allocated, and no current retailer profile/GST data is joined.
-- CREATE OR REPLACE preserves the existing function identity, owner and grants.
create or replace function public.kgn_app_payment_receipt(p_id uuid)
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'items', o.items, 'subtotal_paise', o.subtotal_paise,
    'shipping_paise', o.shipping_paise, 'delivery_payment', o.delivery_payment,
    'paid_at', (
      select min(e.created_at) from public.kgn_order_events e
      where e.order_id = o.id and e.status = 'payment_verified'
    ),
    'recipient', jsonb_build_object(
      'name', o.buyer_name, 'address', o.address, 'city', o.city, 'pincode', o.pincode
    )
  )
  from public.kgn_orders o
  where o.id = p_id and o.retailer_user_id = auth.uid()
    and o.checkout_mode = 'direct' and o.payment_method = 'online'
    and o.payment_status = 'paid'
    and o.payment_link_id is not null and o.payment_reference is not null
    and exists (
      select 1 from public.kgn_order_events e
      where e.order_id = o.id and e.status = 'payment_verified'
    );
$$;
