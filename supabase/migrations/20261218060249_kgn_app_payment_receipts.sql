-- Queue verified app purchases for WhatsApp without calling a provider in the payment transaction.
alter table public.kgn_orders add column whatsapp_receipt_consent_at timestamptz;

create table private.kgn_order_whatsapp_outbox (
  order_id uuid not null references public.kgn_orders(id) on delete cascade,
  audience text not null check (audience in ('staff', 'customer')),
  queued_at timestamptz not null default now(),
  submitted_at timestamptz,
  provider_reference text,
  primary key (order_id, audience)
);

alter table private.kgn_order_whatsapp_outbox enable row level security;
revoke all on private.kgn_order_whatsapp_outbox from public, anon, authenticated;

create function private.kgn_queue_app_whatsapp(p_order_id uuid, p_staff boolean)
returns void
language sql
set search_path = ''
as $$
  insert into private.kgn_order_whatsapp_outbox (order_id, audience)
  select o.id, a.audience
  from public.kgn_orders o
  cross join (values ('staff'), ('customer')) as a(audience)
  where o.id = p_order_id
    and o.checkout_mode = 'direct'
    and o.retailer_user_id is not null
    and o.payment_method = 'online'
    and o.payment_status = 'paid'
    and o.payment_link_id is not null
    and o.payment_reference is not null
    and exists (
      select 1 from public.kgn_order_events e
      where e.order_id = o.id and e.status = 'payment_verified'
    )
    and ((a.audience = 'staff' and p_staff)
      or (a.audience = 'customer' and o.whatsapp_receipt_consent_at is not null))
  on conflict (order_id, audience) do nothing;
$$;

revoke all on function private.kgn_queue_app_whatsapp(uuid, boolean) from public, anon, authenticated;

create function private.kgn_whatsapp_on_payment_verified()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform private.kgn_queue_app_whatsapp(new.order_id, true);
  return new;
end;
$$;

revoke all on function private.kgn_whatsapp_on_payment_verified() from public, anon, authenticated;

create trigger kgn_whatsapp_on_payment_verified
after insert on public.kgn_order_events
for each row when (new.status = 'payment_verified')
execute function private.kgn_whatsapp_on_payment_verified();

create function public.kgn_opt_in_order_whatsapp(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.kgn_orders o
  set whatsapp_receipt_consent_at = coalesce(o.whatsapp_receipt_consent_at, now())
  from public.kgn_retailers r
  where o.id = p_id
    and o.retailer_user_id = auth.uid() and r.user_id = o.retailer_user_id
    and o.checkout_mode = 'direct' and o.payment_method = 'online'
    and o.status not in ('cancelled', 'expired')
    and o.phone ~ '^[6-9][0-9]{9}$'
    and o.phone = right(regexp_replace(r.phone, '[^0-9]', '', 'g'), 10);
  if not found then return false; end if;
  perform private.kgn_queue_app_whatsapp(p_id, false);
  return true;
end;
$$;

revoke all on function public.kgn_opt_in_order_whatsapp(uuid) from public, anon;
grant execute on function public.kgn_opt_in_order_whatsapp(uuid) to authenticated;

create function public.kgn_app_payment_receipt(p_id uuid)
returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', o.id, 'items', o.items, 'subtotal_paise', o.subtotal_paise,
    'shipping_paise', o.shipping_paise, 'delivery_payment', o.delivery_payment,
    'paid_at', (
      select min(e.created_at) from public.kgn_order_events e
      where e.order_id = o.id and e.status = 'payment_verified'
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

revoke all on function public.kgn_app_payment_receipt(uuid) from public, anon;
grant execute on function public.kgn_app_payment_receipt(uuid) to authenticated;
