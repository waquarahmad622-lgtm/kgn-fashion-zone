-- The existing service-only, order-token-authorized form may offer the same
-- customer's previous verified shipping details. A read never confirms them:
-- the customer must submit the shown values through the existing write path.
do $migration$
declare
  definition text;
  old_ready text := $old$  if p_delivery is null and p_billing is null then
    return jsonb_build_object('state','ready','delivery_required',o.whatsapp_delivery_pending,'billing_required',needs_billing);
  end if;$old$;
  new_ready text := $new$  if p_delivery is null and p_billing is null then
    -- Saved shipping suggestion; never use another owner or an unverified order.
    if o.whatsapp_delivery_pending then
      select previous.* into saved_order from public.kgn_orders previous
      where previous.retailer_user_id=o.retailer_user_id and previous.phone=o.phone
        and previous.id<>o.id and previous.created_at<=o.created_at
        and previous.checkout_mode='direct' and previous.payment_method='online'
        and previous.payment_status='paid' and previous.status not in ('cancelled','expired')
        and not previous.whatsapp_delivery_pending
        and length(btrim(coalesce(previous.payment_link_id,'')))>0
        and length(btrim(coalesce(previous.payment_reference,'')))>0
        and exists(select 1 from public.kgn_order_events e
          where e.order_id=previous.id and e.status='payment_verified')
        and length(btrim(coalesce(previous.city,''))) between 2 and 100
        and coalesce(previous.pincode,'') ~ '^[1-9][0-9]{5}$'
        and coalesce(previous.delivery_phone,'') ~ '^([+]91)?[6-9][0-9]{9}$'
        and length(btrim(coalesce(previous.address,''))) between 10 and 520
      order by previous.created_at desc,previous.updated_at desc nulls last,previous.id desc
      limit 1;
      if found then
        saved_address := btrim(saved_order.address);
        -- Older writes used a literal backslash-n; others use a real newline.
        -- Remove only the exact trailing mobile annotation, never address text.
        foreach mobile_suffix in array array[E'\\nडिलीवरी मोबाइल ',E'\nडिलीवरी मोबाइल '] loop
          mobile_suffix := mobile_suffix || saved_order.delivery_phone;
          if right(saved_address,length(mobile_suffix))=mobile_suffix then
            saved_address := btrim(left(saved_address,length(saved_address)-length(mobile_suffix)));
            exit;
          end if;
        end loop;
        if length(saved_address) between 10 and 450 then
          saved_delivery := jsonb_build_object('address',saved_address,'city',btrim(saved_order.city),
            'pin',saved_order.pincode,'phone',saved_order.delivery_phone);
        end if;
      end if;
    end if;
    return jsonb_build_object('state','ready','delivery_required',o.whatsapp_delivery_pending,'billing_required',needs_billing)
      || case when saved_delivery is null then '{}'::jsonb else jsonb_build_object('saved_delivery',saved_delivery) end;
  end if;$new$;
begin
  select pg_get_functiondef('public.kgn_whatsapp_bill_form(uuid,jsonb,jsonb)'::regprocedure) into definition;
  if position('-- Saved shipping suggestion;' in definition)>0 then return; end if;
  if position(old_ready in definition)=0 or position('  issued boolean;' in definition)=0 then
    raise exception 'Unexpected WhatsApp billing form definition; review before applying';
  end if;
  definition := replace(definition,'  issued boolean;',E'  issued boolean;\n  saved_order public.kgn_orders%rowtype;\n  saved_delivery jsonb;\n  saved_address text;\n  mobile_suffix text;');
  execute replace(definition,old_ready,new_ready);
end;
$migration$;
