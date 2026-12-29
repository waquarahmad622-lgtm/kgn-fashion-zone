-- A missing billing profile can be completed after dispatch. Only an already verified
-- online payment can recover issuance at these later stages. Keep all original gates.
do $migration$
declare
  issuer text := pg_get_functiondef('private.kgn_maybe_issue_composition_bill(uuid)'::regprocedure);
  original constant text := $rule$or o.status not in ('confirmed','packed') or o.retailer_user_id is null$rule$;
  updated constant text := $rule$or not (
      o.status in ('confirmed','packed')
      or (
        o.status in ('shipped','out_for_delivery','delivered')
        and o.payment_status = 'paid'
        and length(btrim(coalesce(o.payment_link_id,''))) > 0
        and length(btrim(coalesce(o.payment_reference,''))) > 0
        and exists (
          select 1 from public.kgn_order_events e
          where e.order_id = o.id and e.status = 'payment_verified'
        )
      )
    ) or o.retailer_user_id is null$rule$;
begin
  if strpos(issuer, updated) > 0 and strpos(issuer, original) = 0 then
    return;
  end if;
  if (length(issuer) - length(replace(issuer, original, ''))) <> length(original) then
    raise exception 'Unexpected KGN bill issuer eligibility rule';
  end if;
  execute replace(issuer, original, updated);
end;
$migration$;
