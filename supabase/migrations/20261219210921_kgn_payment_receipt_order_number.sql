-- WhatsApp receipt buttons use the same reference as the message body.
create function public.kgn_app_payment_receipt_number(p_order_number text)
returns jsonb
language sql
stable security definer
set search_path = ''
as $$
  select public.kgn_app_payment_receipt(o.id)
  from public.kgn_orders o
  where o.order_number = case when p_order_number ~ '^[1-9][0-9]{4,14}$'
    then p_order_number::bigint end
    and o.retailer_user_id = (select auth.uid());
$$;

revoke all on function public.kgn_app_payment_receipt_number(text) from public, anon, authenticated;
grant execute on function public.kgn_app_payment_receipt_number(text) to authenticated, service_role;


