-- Local, unapplied automatic-billing candidate. No signer seed or rollout enablement.
-- Applies after the existing order-number, receipt and product HSN migrations.
-- Composition eligibility and bill-series reconciliation remain deployment prerequisites.
create table private.kgn_bill_issuance_control (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  enabled_from timestamptz,
  check (not enabled or enabled_from is not null)
);
insert into private.kgn_bill_issuance_control(singleton) values(true);
alter table private.kgn_bill_issuance_control enable row level security;
revoke all on private.kgn_bill_issuance_control from public, anon, authenticated, service_role;

-- Every activation starts a new period; callers cannot backdate it with an UPDATE.
create function private.kgn_bill_activation_boundary() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.enabled and not old.enabled then new.enabled_from := clock_timestamp();
  else new.enabled_from := old.enabled_from;
  end if;
  return new;
end;
$$;
revoke all on function private.kgn_bill_activation_boundary() from public, anon, authenticated, service_role;
create trigger kgn_bill_activation_boundary before update on private.kgn_bill_issuance_control
for each row execute function private.kgn_bill_activation_boundary();

create table private.kgn_issued_composition_bills (
  order_id uuid primary key, -- no cascading order/account FK: retain original bills
  bill_number bigint not null unique check (bill_number between 10000 and 999999999999999),
  retailer_user_id uuid not null,
  issued_at timestamptz not null,
  issue_date date not null,
  financial_year_start integer not null,
  issued_by uuid not null, -- configured signer approver, not a per-order customer actor
  issue_source text not null default 'automatic' check (issue_source = 'automatic'),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object')
);
alter table private.kgn_issued_composition_bills enable row level security;
revoke all on private.kgn_issued_composition_bills from public, anon, authenticated, service_role;
create function private.kgn_prevent_bill_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception 'Issued bill evidence is immutable; use a reviewed correction process'; end;
$$;
revoke all on function private.kgn_prevent_bill_mutation() from public, anon, authenticated, service_role;
create trigger kgn_issued_bill_immutable before update or delete on private.kgn_issued_composition_bills
for each row execute function private.kgn_prevent_bill_mutation();

create table private.kgn_bill_signer_assets (
  version text primary key check (version ~ '^[a-z0-9-]{1,64}$'),
  signature_png bytea not null check (octet_length(signature_png) between 8 and 1048576 and substring(signature_png from 1 for 8)=decode('89504e470d0a1a0a','hex')),
  stamp_png bytea not null check (octet_length(stamp_png) between 8 and 1048576 and substring(stamp_png from 1 for 8)=decode('89504e470d0a1a0a','hex')),
  approved_by uuid not null,
  approved_at timestamptz not null default now()
);
alter table private.kgn_bill_signer_assets enable row level security;
revoke all on private.kgn_bill_signer_assets from public, anon, authenticated, service_role;
create trigger kgn_bill_signer_assets_immutable before update or delete on private.kgn_bill_signer_assets
for each row execute function private.kgn_prevent_bill_mutation();
alter table private.kgn_bill_issuance_control add column signer_version text references private.kgn_bill_signer_assets(version);

-- One explicit billing setup per approved retailer; blank profile GST is not a declaration.
create table private.kgn_retailer_bill_profiles (
  retailer_user_id uuid primary key references public.kgn_retailers(user_id) on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 100),
  address text not null check (length(btrim(address)) between 10 and 1000),
  registration text not null check (registration in ('gstin','uin','unregistered')),
  tax_id text not null,
  billing_state_code text not null check (billing_state_code ~ '^[0-9]{2}$'),
  reviewed_by uuid not null,
  reviewed_at timestamptz not null,
  check ((registration = 'unregistered' and tax_id = '') or
    (registration in ('gstin','uin') and tax_id ~ '^[0-9A-Z]{15}$' and left(tax_id,2)=billing_state_code)),
  check (registration <> 'gstin' or tax_id ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
);
alter table private.kgn_retailer_bill_profiles enable row level security;
revoke all on private.kgn_retailer_bill_profiles from public, anon, authenticated, service_role;

-- Only nonpersonal pending reasons are returned to the owning customer.
create table private.kgn_bill_automation_pending (
  order_id uuid primary key references public.kgn_orders(id) on delete cascade,
  reason text not null check (reason in ('setup_disabled','earlier_order','order_not_eligible',
    'billing_profile_required','signer_not_ready','hsn_required','order_data_invalid','automation_error')),
  checked_at timestamptz not null default now()
);
alter table private.kgn_bill_automation_pending enable row level security;
revoke all on private.kgn_bill_automation_pending from public, anon, authenticated, service_role;

-- Payment evidence is append-only and independent of both the immutable bill and order retention.
create table private.kgn_bill_payment_evidence (
  order_id uuid primary key,
  retailer_user_id uuid not null,
  payment_method text not null check (payment_method = 'online'),
  payment_link_id text not null,
  payment_reference text not null,
  amount_paise bigint not null check (amount_paise > 0),
  verified_at timestamptz not null,
  captured_at timestamptz not null default now()
);
alter table private.kgn_bill_payment_evidence enable row level security;
revoke all on private.kgn_bill_payment_evidence from public, anon, authenticated, service_role;
create trigger kgn_bill_payment_evidence_immutable before update or delete on private.kgn_bill_payment_evidence
for each row execute function private.kgn_prevent_bill_mutation();

create function private.kgn_capture_bill_payment(p_order_id uuid) returns void
language sql set search_path = '' as $$
  insert into private.kgn_bill_payment_evidence(order_id,retailer_user_id,payment_method,
    payment_link_id,payment_reference,amount_paise,verified_at)
  select o.id,b.retailer_user_id,o.payment_method,o.payment_link_id,o.payment_reference,
    o.subtotal_paise+o.shipping_paise,e.paid_at
  from public.kgn_orders o
  join private.kgn_issued_composition_bills b on b.order_id=o.id and b.retailer_user_id=o.retailer_user_id
  cross join lateral (select min(created_at) as paid_at from public.kgn_order_events
    where order_id=o.id and status='payment_verified') e
  where o.id=p_order_id and o.payment_method='online' and o.payment_status='paid'
    and length(btrim(coalesce(o.payment_link_id,'')))>0 and length(btrim(coalesce(o.payment_reference,'')))>0
    and e.paid_at is not null
    and o.subtotal_paise=(b.snapshot->>'subtotal_paise')::bigint
    and o.shipping_paise=(b.snapshot->>'shipping_paise')::bigint
  on conflict (order_id) do nothing;
$$;
revoke all on function private.kgn_capture_bill_payment(uuid) from public, anon, authenticated, service_role;

-- This is the only bill constructor. It accepts no caller-provided HSN, amount or approval.
create function private.kgn_maybe_issue_composition_bill(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.kgn_orders%rowtype;
  cfg private.kgn_bill_issuance_control%rowtype;
  saved private.kgn_issued_composition_bills%rowtype;
  profile private.kgn_retailer_bill_profiles%rowtype;
  marks private.kgn_bill_signer_assets%rowtype;
  reason text;
  line jsonb; total numeric := 0;
  issued timestamptz; day date; fy integer; bill jsonb; delivery jsonb;
begin
  -- Uniform row-first ordering also works when called from an order write trigger.
  select * into o from public.kgn_orders where id=p_order_id for update;
  if not found then return null; end if;
  select * into saved from private.kgn_issued_composition_bills where order_id=p_order_id;
  if found then
    perform private.kgn_capture_bill_payment(p_order_id);
    delete from private.kgn_bill_automation_pending where order_id=p_order_id;
    return saved.snapshot;
  end if;
  select * into cfg from private.kgn_bill_issuance_control where singleton for share;
  if not found or not cfg.enabled or cfg.enabled_from is null then reason := 'setup_disabled';
  elsif o.created_at is null or o.created_at < cfg.enabled_from then reason := 'earlier_order';
  elsif o.checkout_mode is distinct from 'direct' or o.payment_method is distinct from 'online'
    or o.status not in ('confirmed','packed') or o.retailer_user_id is null
    or not exists(select 1 from public.kgn_retailers r where r.user_id=o.retailer_user_id and r.status='approved') then
      reason := 'order_not_eligible';
  elsif o.order_number is null or o.order_number not between 10000 and 999999999999999
    or o.delivery_payment is distinct from 'courier_collect' or o.shipping_paise is distinct from 0
    or o.subtotal_paise is null or o.subtotal_paise not between 1 and 9007199254740991 then
      reason := 'order_data_invalid';
  else
    select * into profile from private.kgn_retailer_bill_profiles where retailer_user_id=o.retailer_user_id;
    if not found then reason := 'billing_profile_required';
    else
      select * into marks from private.kgn_bill_signer_assets where version=cfg.signer_version;
      if not found then reason := 'signer_not_ready'; end if;
    end if;
  end if;
  if reason is null then
    if jsonb_typeof(o.items) is distinct from 'array' then reason := 'order_data_invalid';
    elsif jsonb_array_length(o.items) not between 1 and 30 then reason := 'order_data_invalid';
    else
      for line in select value from jsonb_array_elements(o.items) loop
        if jsonb_typeof(line) is distinct from 'object' then reason := 'order_data_invalid'; exit;
        elsif jsonb_typeof(line->'hsn') is distinct from 'string' or coalesce(line->>'hsn','') !~ '^[0-9]{4}([0-9]{2}){0,2}$' then
          reason := 'hsn_required'; exit;
        elsif jsonb_typeof(line->'quantity') is distinct from 'number'
          or jsonb_typeof(line->'rate_paise') is distinct from 'number'
          or coalesce(line->>'quantity','') !~ '^[1-9][0-9]{0,8}$'
          or coalesce(line->>'rate_paise','') !~ '^[1-9][0-9]{0,9}$'
          or length(btrim(coalesce(nullif(line->>'name_hi',''),line->>'name','')))<1 then
            reason := 'order_data_invalid'; exit;
        end if;
        total := total + (line->>'quantity')::numeric * (line->>'rate_paise')::numeric;
      end loop;
      if reason is null and total is distinct from o.subtotal_paise::numeric then reason := 'order_data_invalid'; end if;
    end if;
  end if;
  if reason is not null then
    insert into private.kgn_bill_automation_pending(order_id,reason,checked_at)
    values(o.id,reason,clock_timestamp()) on conflict(order_id) do update
      set reason=excluded.reason,checked_at=excluded.checked_at;
    return jsonb_build_object('bill_pending',true,'order_number',o.order_number,'reason',reason);
  end if;

  -- Optional hosted delivery columns are read through JSON; no checkout/schema replacement.
  -- A complete Bill To profile permits issuance while the separate Ship To is still pending.
  if coalesce(to_jsonb(o)->>'whatsapp_delivery_pending','false')='true'
    or length(btrim(coalesce(o.address,'')))<10 or length(btrim(coalesce(o.city,'')))<2
    or coalesce(o.pincode,'') !~ '^[1-9][0-9]{5}$' then
      delivery := jsonb_build_object('pending',true);
  else delivery := jsonb_build_object('pending',false,'address',o.address,'city',o.city,'pincode',o.pincode);
  end if;
  issued := clock_timestamp(); day := (issued at time zone 'Asia/Kolkata')::date;
  fy := extract(year from day)::integer - case when extract(month from day)<4 then 1 else 0 end;
  bill := jsonb_build_object('id',o.id,'order_number',o.order_number,'bill_issued',true,
    'issue_date',day,'issued_at',issued,'financial_year_start',fy,'template_version','composition-v1',
    'supplier',jsonb_build_object('name','K.G.N. FASHION ZONE','gstin','09AXKPA0346E1ZV',
      'address','Ground Floor, Haji Islam Market, Nedula Chauraha, Khalilabad, Sant Kabir Nagar, Uttar Pradesh - 272175',
      'signer_version',marks.version,'signature_sha256',encode(sha256(marks.signature_png),'hex'),
      'stamp_sha256',encode(sha256(marks.stamp_png),'hex')),
    'items',o.items,'subtotal_paise',o.subtotal_paise,'shipping_paise',o.shipping_paise,
    'delivery_payment',o.delivery_payment,'payment_method',o.payment_method,
    'billing_state_code',profile.billing_state_code,
    'recipient',jsonb_build_object('name',profile.name,'address',profile.address,
      'gstin',case when profile.registration='unregistered' then 'Unregistered' else profile.tax_id end,
      'registration',profile.registration,'state_code',profile.billing_state_code),
    'delivery_recipient',delivery);
  insert into private.kgn_issued_composition_bills(order_id,bill_number,retailer_user_id,issued_at,
    issue_date,financial_year_start,issued_by,issue_source,snapshot)
  values(o.id,o.order_number,o.retailer_user_id,issued,day,fy,marks.approved_by,'automatic',bill);
  perform private.kgn_capture_bill_payment(o.id);
  delete from private.kgn_bill_automation_pending where order_id=o.id;
  return bill;
exception when others then
  -- The billing subtransaction rolls back, but checkout/payment facts must still commit.
  -- Record a safe, observable failure; never label a failed insert as an issued bill.
  insert into private.kgn_bill_automation_pending(order_id,reason,checked_at)
  select id,'automation_error',clock_timestamp() from public.kgn_orders where id=p_order_id
  on conflict(order_id) do update set reason=excluded.reason,checked_at=excluded.checked_at;
  return jsonb_build_object('bill_pending',true,'order_number',o.order_number,'reason','automation_error');
end;
$$;
revoke all on function private.kgn_maybe_issue_composition_bill(uuid) from public, anon, authenticated, service_role;

create function private.kgn_auto_bill_order_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name='kgn_order_events' then perform private.kgn_maybe_issue_composition_bill(new.order_id);
  else perform private.kgn_maybe_issue_composition_bill(new.id);
  end if;
  return null;
end;
$$;
revoke all on function private.kgn_auto_bill_order_change() from public, anon, authenticated, service_role;
-- Transaction-end reads see the retailer wrapper's final owner assignment and payment event.
create constraint trigger kgn_auto_bill_on_order after insert or update on public.kgn_orders
  deferrable initially deferred for each row execute function private.kgn_auto_bill_order_change();
create constraint trigger kgn_auto_bill_on_payment_event after insert on public.kgn_order_events
  deferrable initially deferred for each row when (new.status='payment_verified')
  execute function private.kgn_auto_bill_order_change();

create function public.kgn_bill_automation_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists(select 1 from public.admin_users where user_id=auth.uid()) then
    raise exception 'Admin access required';
  end if;
  return (select jsonb_build_object('enabled',c.enabled,'enabled_from',c.enabled_from,
    'signer_ready',exists(select 1 from private.kgn_bill_signer_assets a where a.version=c.signer_version))
    from private.kgn_bill_issuance_control c where singleton);
end;
$$;
revoke all on function public.kgn_bill_automation_status() from public, anon, authenticated, service_role;
grant execute on function public.kgn_bill_automation_status() to authenticated;

create function public.kgn_get_retailer_bill_profile(p_retailer uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists(select 1 from public.admin_users where user_id=auth.uid()) then
    raise exception 'Admin access required';
  end if;
  if p_retailer is null or not exists(select 1 from public.kgn_retailers where user_id=p_retailer and status='approved') then
    raise exception 'Approved retailer required';
  end if;
  return (select to_jsonb(p) from private.kgn_retailer_bill_profiles p where retailer_user_id=p_retailer);
end;
$$;
revoke all on function public.kgn_get_retailer_bill_profile(uuid) from public, anon, authenticated, service_role;
grant execute on function public.kgn_get_retailer_bill_profile(uuid) to authenticated;

create function public.kgn_save_retailer_bill_profile(p_retailer uuid,p_name text,p_address text,
  p_registration text,p_tax_id text,p_state_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  tax_id text := upper(btrim(coalesce(p_tax_id,'')));
  target record;
begin
  if auth.uid() is null or not exists(select 1 from public.admin_users where user_id=auth.uid()) then
    raise exception 'Admin access required';
  end if;
  if p_retailer is null or not exists(select 1 from public.kgn_retailers r join auth.users u on u.id=r.user_id
    where r.user_id=p_retailer and r.status='approved') then raise exception 'Approved retailer required'; end if;
  if length(btrim(coalesce(p_name,''))) not between 2 and 100
    or length(btrim(coalesce(p_address,''))) not between 10 and 1000 then raise exception 'Billing name and address required'; end if;
  if p_registration is null or p_registration not in ('gstin','uin','unregistered') then
    raise exception 'Confirm recipient registration status';
  end if;
  if p_state_code is null or p_state_code !~ '^[0-9]{2}$' then raise exception 'Confirm billing state code'; end if;
  if p_registration in ('gstin','uin') and (tax_id !~ '^[0-9A-Z]{15}$' or left(tax_id,2)<>p_state_code) then
    raise exception 'Review recipient tax ID and billing state';
  end if;
  if p_registration='gstin' and tax_id !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'Invalid GSTIN format';
  end if;
  if p_registration='unregistered' and tax_id<>'' then raise exception 'Unregistered recipient cannot have a tax ID'; end if;
  insert into private.kgn_retailer_bill_profiles(retailer_user_id,name,address,registration,tax_id,
    billing_state_code,reviewed_by,reviewed_at)
  values(p_retailer,btrim(p_name),btrim(p_address),p_registration,tax_id,p_state_code,auth.uid(),clock_timestamp())
  on conflict(retailer_user_id) do update set name=excluded.name,address=excluded.address,
    registration=excluded.registration,tax_id=excluded.tax_id,billing_state_code=excluded.billing_state_code,
    reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at;
  -- Only new-period unissued orders retry; a profile correction cannot rewrite a bill.
  for target in select o.id from public.kgn_orders o
    join private.kgn_bill_issuance_control c on c.singleton and c.enabled and o.created_at>=c.enabled_from
    where o.retailer_user_id=p_retailer and not exists(select 1 from private.kgn_issued_composition_bills b where b.order_id=o.id)
    order by o.order_number
  loop perform private.kgn_maybe_issue_composition_bill(target.id); end loop;
  return public.kgn_get_retailer_bill_profile(p_retailer);
end;
$$;
revoke all on function public.kgn_save_retailer_bill_profile(uuid,text,text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.kgn_save_retailer_bill_profile(uuid,text,text,text,text,text) to authenticated;

-- Read-only overlay; a read never issues a bill or captures payment evidence.
create function private.kgn_bill_payment_overlay(p_order_id uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  b private.kgn_issued_composition_bills%rowtype;
  o public.kgn_orders%rowtype;
  evidence private.kgn_bill_payment_evidence%rowtype;
  paid timestamptz;
begin
  select * into b from private.kgn_issued_composition_bills where order_id=p_order_id and retailer_user_id=auth.uid();
  if not found then return null; end if;
  select * into evidence from private.kgn_bill_payment_evidence where order_id=p_order_id and retailer_user_id=b.retailer_user_id;
  if found then return jsonb_build_object('payment_verified',true,'payment_status','paid',
    'paid_at',evidence.verified_at,'payment_method',evidence.payment_method); end if;
  select * into o from public.kgn_orders where id=p_order_id and retailer_user_id=b.retailer_user_id;
  if not found then return jsonb_build_object('payment_verified',false,'payment_status','unknown',
    'paid_at',null,'payment_method',b.snapshot->>'payment_method'); end if;
  select min(created_at) into paid from public.kgn_order_events where order_id=o.id and status='payment_verified';
  if o.payment_method='online' and o.payment_status='paid' and paid is not null
    and length(btrim(coalesce(o.payment_link_id,'')))>0 and length(btrim(coalesce(o.payment_reference,'')))>0
    and o.subtotal_paise=(b.snapshot->>'subtotal_paise')::bigint and o.shipping_paise=(b.snapshot->>'shipping_paise')::bigint then
    return jsonb_build_object('payment_verified',true,'payment_status','paid','paid_at',paid,'payment_method',o.payment_method);
  end if;
  return jsonb_build_object('payment_verified',false,'payment_status',case when o.payment_status='unpaid' then 'unpaid' else 'unknown' end,
    'paid_at',null,'payment_method',o.payment_method);
end;
$$;
revoke all on function private.kgn_bill_payment_overlay(uuid) from public, anon, authenticated, service_role;

create function public.kgn_read_issued_composition_bill(p_reference text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select b.snapshot || private.kgn_bill_payment_overlay(b.order_id)
  from private.kgn_issued_composition_bills b where b.retailer_user_id=auth.uid()
    and (b.bill_number::text=p_reference or b.order_id::text=lower(p_reference));
$$;
revoke all on function public.kgn_read_issued_composition_bill(text) from public, anon, authenticated, service_role;
grant execute on function public.kgn_read_issued_composition_bill(text) to authenticated;
create function public.kgn_read_bill_signer_assets(p_reference text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('version',a.version,
    'signature_png',replace(encode(a.signature_png,'base64'),chr(10),''),
    'stamp_png',replace(encode(a.stamp_png,'base64'),chr(10),''))
  from private.kgn_issued_composition_bills b
  join private.kgn_bill_signer_assets a on a.version=b.snapshot->'supplier'->>'signer_version'
  where b.retailer_user_id=auth.uid()
    and (b.bill_number::text=p_reference or b.order_id::text=lower(p_reference));
$$;
revoke all on function public.kgn_read_bill_signer_assets(text) from public, anon, authenticated, service_role;
grant execute on function public.kgn_read_bill_signer_assets(text) to authenticated;

create function public.kgn_list_issued_composition_bills(p_fy integer,p_after bigint default 0,p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists(select 1 from public.admin_users where user_id=auth.uid()) then raise exception 'Admin access required'; end if;
  if p_fy is null or p_fy not between 2017 and 9999 or p_after is null or p_after<0 or p_limit is null or p_limit not between 1 and 200 then
    raise exception 'Invalid register range';
  end if;
  return coalesce((select jsonb_agg(q.snapshot order by q.bill_number) from (
    select b.bill_number,b.snapshot from private.kgn_issued_composition_bills b
    where b.financial_year_start=p_fy and b.bill_number>p_after order by b.bill_number limit p_limit
  ) q),'[]'::jsonb);
end;
$$;
revoke all on function public.kgn_list_issued_composition_bills(integer,bigint,integer) from public, anon, authenticated, service_role;
grant execute on function public.kgn_list_issued_composition_bills(integer,bigint,integer) to authenticated;

create function public.kgn_my_bill_availability(p_order_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_order_ids is null or cardinality(p_order_ids)>100 then raise exception 'Choose at most 100 order IDs'; end if;
  return coalesce((select jsonb_agg(b.order_id order by b.bill_number) from private.kgn_issued_composition_bills b
    where b.order_id=any(p_order_ids) and b.retailer_user_id=auth.uid()),'[]'::jsonb);
end;
$$;
revoke all on function public.kgn_my_bill_availability(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.kgn_my_bill_availability(uuid[]) to authenticated;

-- Preserve receipt RPC identity/grants and old paid-receipt fallback. No history/tracking replacements.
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
    return jsonb_build_object('id',o.id,'order_number',o.order_number,'items',o.items,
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
create or replace function public.kgn_app_payment_receipt_number(p_order_number text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(public.kgn_read_issued_composition_bill(case when p_order_number ~ '^[1-9][0-9]{4,14}$' then p_order_number end), (
    select public.kgn_app_payment_receipt(o.id) from public.kgn_orders o
    where o.order_number=case when p_order_number ~ '^[1-9][0-9]{4,14}$' then p_order_number::bigint end
      and o.retailer_user_id=auth.uid()
  ));
$$;
-- No public per-order issue endpoint, payment processing, message send, or rollout enablement.
