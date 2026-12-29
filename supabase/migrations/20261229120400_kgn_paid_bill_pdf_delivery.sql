create table private.kgn_paid_bill_pdf_delivery (
  order_id uuid primary key references private.kgn_issued_composition_bills(order_id),
  state text not null check (state in ('sending','retry','accepted','review')),
  claim uuid not null,
  attempts integer not null check (attempts between 1 and 3),
  updated_at timestamptz not null default now(),
  provider_ref uuid
);
alter table private.kgn_paid_bill_pdf_delivery enable row level security;
revoke all on private.kgn_paid_bill_pdf_delivery from public, anon, authenticated, service_role;

-- Only the authenticated worker may claim a settled bill. The phone must still
-- belong to the purchaser's retailer profile, and the order must carry consent.
create function public.kgn_claim_paid_bill_pdf(p_from timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  job record;
  token uuid := gen_random_uuid();
begin
  if p_from is null then return null; end if;
  update private.kgn_paid_bill_pdf_delivery set state='review', updated_at=now()
    where state='sending' and updated_at < now() - interval '10 minutes';

  select b.order_id, b.snapshot, a.stamp_png, a.signature_png,
    e.verified_at, '91'||o.phone as phone
    into job
  from private.kgn_issued_composition_bills b
  join private.kgn_bill_payment_evidence e on e.order_id=b.order_id and e.retailer_user_id=b.retailer_user_id
  join public.kgn_orders o on o.id=b.order_id and o.retailer_user_id=b.retailer_user_id
  join public.kgn_retailers r on r.user_id=b.retailer_user_id
  join private.kgn_bill_signer_assets a on a.version=b.snapshot #>> '{supplier,signer_version}'
  left join private.kgn_paid_bill_pdf_delivery d on d.order_id=b.order_id
  where (b.issued_at >= p_from or e.verified_at >= p_from)
    and b.snapshot ? 'order_date'
    and o.payment_status='paid' and o.status not in ('cancelled','expired')
    and o.whatsapp_receipt_consent_at is not null and r.status='approved'
    and o.phone ~ '^[6-9][0-9]{9}$'
    and right(regexp_replace(r.phone,'[^0-9]','','g'),10)=o.phone
    and (d.order_id is null or (d.state='retry' and d.attempts<3
      and d.updated_at < now() - interval '5 minutes'))
  order by b.issued_at, b.order_id
  limit 1 for update of b skip locked;
  if not found then return null; end if;

  insert into private.kgn_paid_bill_pdf_delivery(order_id,state,claim,attempts)
    values(job.order_id,'sending',token,1)
  on conflict(order_id) do update set state='sending',claim=excluded.claim,
    attempts=private.kgn_paid_bill_pdf_delivery.attempts+1,updated_at=now()
  where private.kgn_paid_bill_pdf_delivery.state='retry' and private.kgn_paid_bill_pdf_delivery.attempts<3
    and private.kgn_paid_bill_pdf_delivery.updated_at < now() - interval '5 minutes';
  if not found then return null; end if;

  return jsonb_build_object('order_id',job.order_id,'claim',token,'phone',job.phone,
    'bill',job.snapshot || jsonb_build_object('payment_verified',true,'payment_status','paid','paid_at',job.verified_at),
    'stamp',translate(encode(job.stamp_png,'base64'), E'\n\r',''),
    'signature',translate(encode(job.signature_png,'base64'), E'\n\r',''));
end;
$$;
revoke all on function public.kgn_claim_paid_bill_pdf(timestamptz) from public, anon, authenticated;
grant execute on function public.kgn_claim_paid_bill_pdf(timestamptz) to service_role;

create function public.kgn_finish_paid_bill_pdf(p_order_id uuid,p_claim uuid,p_state text,p_provider_ref uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_state not in ('accepted','retry','review') or (p_state='accepted') is distinct from (p_provider_ref is not null) then
    raise exception 'Invalid PDF dispatch result';
  end if;
  update private.kgn_paid_bill_pdf_delivery
    set state=case when p_state='retry' and attempts>=3 then 'review' else p_state end,
        updated_at=now(), provider_ref=p_provider_ref
    where order_id=p_order_id and claim=p_claim and state='sending';
  return found;
end;
$$;
revoke all on function public.kgn_finish_paid_bill_pdf(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.kgn_finish_paid_bill_pdf(uuid,uuid,text,uuid) to service_role;

create function public.kgn_check_paid_bill_pdf_claim(p_order_id uuid,p_claim uuid,p_phone text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.kgn_paid_bill_pdf_delivery d
    join private.kgn_issued_composition_bills b on b.order_id=d.order_id
    join public.kgn_orders o on o.id=b.order_id and o.retailer_user_id=b.retailer_user_id
    join public.kgn_retailers r on r.user_id=b.retailer_user_id
    where d.order_id=p_order_id and d.claim=p_claim and d.state='sending'
      and o.whatsapp_receipt_consent_at is not null and r.status='approved'
      and o.payment_status='paid' and o.status not in ('cancelled','expired')
      and p_phone='91'||o.phone
      and right(regexp_replace(r.phone,'[^0-9]','','g'),10)=o.phone
  );
$$;
revoke all on function public.kgn_check_paid_bill_pdf_claim(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.kgn_check_paid_bill_pdf_claim(uuid,uuid,text) to service_role;
