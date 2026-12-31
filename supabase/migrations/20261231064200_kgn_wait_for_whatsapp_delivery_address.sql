-- Leave the issued snapshot immutable. For WhatsApp checkout, wait until its
-- paid-order address form saves the actual Ship To before issuing the final bill.
do $migration$
declare
  issuer text := pg_get_functiondef('private.kgn_maybe_issue_composition_bill(uuid)'::regprocedure);
  anchor constant text := 'elsif o.order_number is null or o.order_number not between';
  gate constant text := $rule$elsif coalesce(to_jsonb(o)->>'whatsapp_delivery_pending','false')='true' then
      reason := 'order_not_eligible';
  $rule$;
  fn regprocedure;
  definition text;
  old_filter constant text := 'and o.whatsapp_receipt_consent_at is not null';
  address_filter constant text := $rule$and coalesce(to_jsonb(o)->>'whatsapp_delivery_pending','false')='false'
      and coalesce(b.snapshot#>>'{delivery_recipient,pending}','false')='false'
      $rule$;
begin
  if strpos(issuer, gate || anchor) = 0 then
    if length(issuer)-length(replace(issuer, anchor,'')) <> length(anchor) then
      raise exception 'Unexpected KGN issuer source';
    end if;
    execute replace(issuer, anchor, gate || anchor);
  end if;

  -- Keep the claim, pre-send recheck and scheduler aligned. No delivery is
  -- scheduled for an old snapshot that still lacks its final shipping address.
  foreach fn in array array[
    'public.kgn_claim_paid_bill_pdf(timestamptz)'::regprocedure,
    'public.kgn_check_paid_bill_pdf_claim(uuid,uuid,text)'::regprocedure,
    'private.kgn_tick_paid_bill_pdf()'::regprocedure
  ] loop
    definition := pg_get_functiondef(fn);
    if strpos(definition, address_filter || old_filter) = 0 then
      if length(definition)-length(replace(definition,old_filter,'')) <> length(old_filter) then
        raise exception 'Unexpected KGN PDF filter for %', fn;
      end if;
      execute replace(definition,old_filter,address_filter || old_filter);
    end if;
  end loop;
end;
$migration$;
