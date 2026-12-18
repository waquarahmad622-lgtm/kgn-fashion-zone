create table public.kgn_whatsapp_pay_bot (
  id boolean primary key default true check (id),
  key_digest text not null check (key_digest ~ '^[0-9a-f]{64}$')
);

create table public.kgn_whatsapp_pay_codes (
  order_id uuid primary key references public.kgn_orders(id) on delete cascade,
  code_digest text not null unique check (code_digest ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);

alter table public.kgn_whatsapp_pay_bot enable row level security;
alter table public.kgn_whatsapp_pay_codes enable row level security;
revoke all on public.kgn_whatsapp_pay_bot, public.kgn_whatsapp_pay_codes from public, anon, authenticated;
grant select on public.kgn_whatsapp_pay_bot to service_role;
grant select, insert, update, delete on public.kgn_whatsapp_pay_codes to service_role;

create function public.kgn_whatsapp_payment_phone(value text)
returns text
language sql immutable strict security invoker set search_path = ''
as $$
  select '91' || right(cleaned, 10)
  from (select regexp_replace(value, '[+ ()-]', '', 'g') as cleaned) phone
  where cleaned ~ '^(91|0)?[6-9][0-9]{9}$';
$$;

create function public.kgn_issue_whatsapp_payment_code(
  p_customer uuid, p_order uuid, p_digest text
)
returns boolean
language sql security invoker set search_path = ''
as $$
  with eligible as (
    select o.id, least(o.checkout_expires_at, now() + interval '10 minutes') as expires_at
    from public.kgn_orders o
    join public.kgn_retailers r on r.user_id = o.retailer_user_id and r.status = 'approved'
    where o.id = p_order and o.retailer_user_id = p_customer
      and public.kgn_whatsapp_payment_phone(o.phone) = public.kgn_whatsapp_payment_phone(r.phone)
      and o.checkout_mode = 'direct' and o.delivery_payment = 'courier_collect'
      and o.payment_method = 'online' and o.payment_status = 'unpaid' and o.status = 'confirmed'
      and o.checkout_expires_at > now() and o.payment_link_state = 'ready'
      and o.shipping_paise = 0 and o.subtotal_paise between 1 and 100000000
      and o.payment_url is not null
    for update of o
  ), issued as (
    insert into public.kgn_whatsapp_pay_codes (order_id, code_digest, expires_at)
    select id, p_digest, expires_at from eligible
    on conflict (order_id) do update
      set code_digest = excluded.code_digest, expires_at = excluded.expires_at
    returning order_id
  )
  select exists (select 1 from issued);
$$;

create function public.kgn_redeem_whatsapp_payment_code(p_digest text, p_sender text)
returns table (order_id uuid, amount_paise bigint, payment_url text)
language sql security invoker set search_path = ''
as $$
  with eligible as (
    select o.id, o.subtotal_paise, o.payment_url
    from public.kgn_orders o
    join public.kgn_retailers r on r.user_id = o.retailer_user_id and r.status = 'approved'
    join public.kgn_whatsapp_pay_codes c on c.order_id = o.id
    where c.code_digest = p_digest and c.expires_at > now()
      and public.kgn_whatsapp_payment_phone(r.phone) = public.kgn_whatsapp_payment_phone(p_sender)
      and public.kgn_whatsapp_payment_phone(o.phone) = public.kgn_whatsapp_payment_phone(p_sender)
      and o.checkout_mode = 'direct' and o.delivery_payment = 'courier_collect'
      and o.payment_method = 'online' and o.payment_status = 'unpaid' and o.status = 'confirmed'
      and o.checkout_expires_at > now() and o.payment_link_state = 'ready'
      and o.shipping_paise = 0 and o.subtotal_paise between 1 and 100000000
      and o.payment_url is not null
    for update of o
  ), consumed as (
    delete from public.kgn_whatsapp_pay_codes c using eligible e
    where c.order_id = e.id and c.code_digest = p_digest and c.expires_at > now()
    returning c.order_id
  )
  select e.id, e.subtotal_paise, e.payment_url
  from eligible e join consumed c on c.order_id = e.id;
$$;

revoke all on function public.kgn_whatsapp_payment_phone(text),
  public.kgn_issue_whatsapp_payment_code(uuid, uuid, text),
  public.kgn_redeem_whatsapp_payment_code(text, text) from public, anon, authenticated;
grant execute on function public.kgn_whatsapp_payment_phone(text),
  public.kgn_issue_whatsapp_payment_code(uuid, uuid, text),
  public.kgn_redeem_whatsapp_payment_code(text, text) to service_role;
