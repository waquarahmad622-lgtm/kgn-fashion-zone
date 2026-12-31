create function public.kgn_paid_bill_pdf_dispatch_config(p_timestamp bigint,p_signature text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare secret text; starts_at text; route text;
begin
  if p_timestamp is null or p_signature is null or p_signature !~ '^[a-f0-9]{64}$'
    or abs(extract(epoch from clock_timestamp())-p_timestamp)>90 then return null; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name='kgn_bill_pdf_clock';
  if secret is null or secret !~ '^[a-f0-9]{64}$' or
    encode(extensions.hmac('kgn-bill-pdf:v1:'||p_timestamp,secret,'sha256'),'hex')<>p_signature then return null; end if;
  select decrypted_secret into starts_at from vault.decrypted_secrets where name='kgn_bill_pdf_starts_at';
  select decrypted_secret into route from vault.decrypted_secrets where name='kgn_bill_pdf_route';
  return jsonb_build_object('starts_at',starts_at,'route',route);
end;
$$;
revoke all on function public.kgn_paid_bill_pdf_dispatch_config(bigint,text) from public,anon,authenticated,service_role;
grant execute on function public.kgn_paid_bill_pdf_dispatch_config(bigint,text) to service_role;