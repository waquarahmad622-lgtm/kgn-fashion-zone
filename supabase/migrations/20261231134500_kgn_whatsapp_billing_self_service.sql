-- Called only by the checkout Edge Function after it verifies the order form token
-- or checks ownership for a replacement link. No buyer details are returned.
create function public.kgn_whatsapp_bill_form(p_order uuid, p_delivery jsonb default null, p_billing jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o public.kgn_orders%rowtype;
  needs_billing boolean;
  issued boolean;
  billing_name text := btrim(coalesce(p_billing->>'name',''));
  billing_address text := btrim(coalesce(p_billing->>'address',''));
  registration text := coalesce(p_billing->>'registration','');
  tax_id text := upper(btrim(coalesce(p_billing->>'tax_id','')));
  state_code text := btrim(coalesce(p_billing->>'state_code',''));
begin
  select * into o from public.kgn_orders where id=p_order for update;
  if not found or o.status not in ('confirmed','packed') or o.order_number is null
    or o.checkout_mode is distinct from 'direct' or o.payment_method is distinct from 'online'
    or (not o.whatsapp_delivery_pending and o.whatsapp_receipt_consent_at is null)
    or not exists(select 1 from public.kgn_retailers r
      where r.user_id=o.retailer_user_id and r.phone=o.phone and r.status='approved')
    or (select count(*) from public.kgn_retailers r where r.phone=o.phone and r.status='approved') <> 1
  then return jsonb_build_object('state','unavailable'); end if;

  if o.payment_status is distinct from 'paid' then
    return jsonb_build_object('state','awaiting_payment');
  end if;

  needs_billing := not exists(select 1 from private.kgn_retailer_bill_profiles p where p.retailer_user_id=o.retailer_user_id)
    and not exists(select 1 from private.kgn_issued_composition_bills b where b.order_id=o.id)
    and exists(select 1 from private.kgn_bill_issuance_control c
      where c.singleton and c.enabled and o.created_at >= c.enabled_from);
  if p_delivery is null and p_billing is null then
    return jsonb_build_object('state','ready','delivery_required',o.whatsapp_delivery_pending,'billing_required',needs_billing);
  end if;
  if not o.whatsapp_delivery_pending and not needs_billing then
    return jsonb_build_object('state','already_saved');
  end if;
  if o.whatsapp_delivery_pending and (
    length(btrim(coalesce(p_delivery->>'address',''))) not between 10 and 450
    or length(btrim(coalesce(p_delivery->>'city',''))) not between 2 and 100
    or coalesce(p_delivery->>'pin','') !~ '^[1-9][0-9]{5}$'
    or coalesce(p_delivery->>'phone','') !~ '^([+]91)?[6-9][0-9]{9}$'
  ) then return jsonb_build_object('state','invalid_delivery'); end if;

  if needs_billing then
    if p_billing->'confirmed' is distinct from 'true'::jsonb
      or length(billing_name) not between 2 and 100
      or length(billing_address) not between 10 and 1000
      or registration not in ('gstin','uin','unregistered')
      or state_code !~ '^(0[1-9]|[12][0-9]|3[0-8]|97)$'
      or (registration='unregistered' and tax_id<>'')
      or (registration in ('gstin','uin') and (tax_id !~ '^[0-9A-Z]{15}$' or left(tax_id,2)<>state_code))
      or (registration='gstin' and tax_id !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
    then return jsonb_build_object('state','invalid_billing'); end if;
    -- Record the buyer as the declaring actor. Keep any existing profile intact.
    insert into private.kgn_retailer_bill_profiles
      (retailer_user_id,name,address,registration,tax_id,billing_state_code,reviewed_by,reviewed_at)
    values (o.retailer_user_id,billing_name,billing_address,registration,tax_id,state_code,o.retailer_user_id,clock_timestamp())
    on conflict (retailer_user_id) do nothing;
  end if;

  if o.whatsapp_delivery_pending then
    update public.kgn_orders set address=btrim(p_delivery->>'address') || E'\nडिलीवरी मोबाइल ' || (p_delivery->>'phone'),
      city=btrim(p_delivery->>'city'),pincode=p_delivery->>'pin',delivery_phone=p_delivery->>'phone',
      whatsapp_delivery_pending=false,updated_at=clock_timestamp() where id=o.id;
  end if;

  perform private.kgn_maybe_issue_composition_bill(o.id);
  select exists(select 1 from private.kgn_issued_composition_bills b where b.order_id=o.id) into issued;
  return jsonb_build_object('state','saved','order',o.order_number,'bill_issued',issued);
end;
$$;
revoke all on function public.kgn_whatsapp_bill_form(uuid,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.kgn_whatsapp_bill_form(uuid,jsonb,jsonb) to service_role;
