-- Add the original order date to future snapshots without rewriting issued bills.
create function private.kgn_snapshot_bill_order_date() returns trigger
language plpgsql set search_path = '' as $$
declare
  order_date date;
begin
  select (o.created_at at time zone 'Asia/Kolkata')::date into order_date
  from public.kgn_orders o
  where o.id = new.order_id and o.retailer_user_id = new.retailer_user_id;
  if order_date is not null then
    new.snapshot := new.snapshot || jsonb_build_object('order_date', order_date);
  end if;
  return new;
end;
$$;
revoke all on function private.kgn_snapshot_bill_order_date() from public, anon, authenticated, service_role;

create trigger kgn_snapshot_bill_order_date
before insert on private.kgn_issued_composition_bills
for each row execute function private.kgn_snapshot_bill_order_date();

-- Older snapshots can show the original date while the matching order still exists.
create or replace function public.kgn_read_issued_composition_bill(p_reference text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select b.snapshot || private.kgn_bill_payment_overlay(b.order_id) ||
    jsonb_strip_nulls(jsonb_build_object('order_date', coalesce(
      b.snapshot->>'order_date', ((o.created_at at time zone 'Asia/Kolkata')::date)::text)))
  from private.kgn_issued_composition_bills b
  left join public.kgn_orders o on o.id=b.order_id and o.retailer_user_id=b.retailer_user_id
  where b.retailer_user_id=auth.uid()
    and (b.bill_number::text=p_reference or b.order_id::text=lower(p_reference));
$$;

create or replace function public.kgn_app_payment_receipt(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  issued jsonb; o public.kgn_orders%rowtype; cfg private.kgn_bill_issuance_control%rowtype;
  paid timestamptz; reason text;
begin
  issued := public.kgn_read_issued_composition_bill(p_id::text);
  if issued is not null then return issued; end if;
  select * into o from public.kgn_orders where id=p_id and retailer_user_id=auth.uid();
  if not found then return null; end if;
  select * into cfg from private.kgn_bill_issuance_control where singleton;
  select min(created_at) into paid from public.kgn_order_events where order_id=o.id and status='payment_verified';
  if o.checkout_mode='direct' and o.payment_method='online' and o.payment_status='paid'
    and length(btrim(coalesce(o.payment_link_id,'')))>0 and length(btrim(coalesce(o.payment_reference,'')))>0 and paid is not null then
    return jsonb_build_object('id',o.id,'order_number',o.order_number,
      'order_date',(o.created_at at time zone 'Asia/Kolkata')::date,'items',o.items,
      'subtotal_paise',o.subtotal_paise,'shipping_paise',o.shipping_paise,'delivery_payment',o.delivery_payment,
      'payment_verified',true,'payment_status','paid','payment_method',o.payment_method,'paid_at',paid,
      'recipient',jsonb_build_object('name',o.buyer_name,'address',o.address,'city',o.city,'pincode',o.pincode));
  end if;
  if not coalesce(cfg.enabled,false) then reason := 'setup_disabled';
  elsif o.created_at<cfg.enabled_from then reason := 'earlier_order';
  else select p.reason into reason from private.kgn_bill_automation_pending p where p.order_id=o.id;
  end if;
  return jsonb_build_object('bill_pending',true,'order_number',o.order_number,'reason',coalesce(reason,'awaiting_automation'));
end;
$$;
