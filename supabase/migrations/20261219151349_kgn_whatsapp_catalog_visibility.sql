create table private.kgn_whatsapp_catalog_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
alter table private.kgn_whatsapp_catalog_access enable row level security;
revoke all on private.kgn_whatsapp_catalog_access from public, anon, authenticated;
grant select, insert, update, delete on private.kgn_whatsapp_catalog_access to authenticated;
grant select on private.kgn_whatsapp_catalog_access to service_role;

create policy kgn_catalog_access_select on private.kgn_whatsapp_catalog_access
  for select to authenticated using (user_id = (select auth.uid()));
create policy kgn_catalog_access_insert on private.kgn_whatsapp_catalog_access
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_kgn_admin())
    and expires_at <= statement_timestamp() + interval '15 minutes');
create policy kgn_catalog_access_update on private.kgn_whatsapp_catalog_access
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select private.is_kgn_admin())
    and expires_at <= statement_timestamp() + interval '15 minutes');
create policy kgn_catalog_access_delete on private.kgn_whatsapp_catalog_access
  for delete to authenticated using (user_id = (select auth.uid()));

create function public.kgn_open_whatsapp_catalog_access()
returns timestamptz
language plpgsql security invoker set search_path = ''
as $$
declare
  admin_id uuid := (select auth.uid());
  access_until timestamptz := statement_timestamp() + interval '15 minutes';
begin
  if admin_id is null or not private.is_kgn_admin() then
    raise exception 'Admin login required' using errcode = '42501';
  end if;
  insert into private.kgn_whatsapp_catalog_access (user_id, expires_at)
  values (admin_id, access_until)
  on conflict (user_id) do update set expires_at = excluded.expires_at;
  return access_until;
end
$$;

create function public.kgn_close_whatsapp_catalog_access()
returns void
language sql security invoker set search_path = ''
as $$
  delete from private.kgn_whatsapp_catalog_access where user_id = (select auth.uid())
$$;

create function public.kgn_apply_whatsapp_catalog_visibility(
  p_phone text, p_sku text, p_published boolean
) returns text
language plpgsql security invoker set search_path = ''
as $$
declare
  ids uuid[];
  item public.products%rowtype;
begin
  if p_phone is distinct from '7905275441' or not exists (
    select 1 from private.kgn_whatsapp_catalog_access grant_window
    join public.admin_users admin on admin.user_id = grant_window.user_id
    where grant_window.expires_at > statement_timestamp()
  ) then
    return 'locked';
  end if;
  if p_published is null or p_sku is null or octet_length(p_sku) > 160
     or btrim(p_sku) = '' then
    return 'invalid';
  end if;
  select array(select p.id from public.products p where lower(btrim(p.sku)) = lower(btrim(p_sku))
               order by p.id limit 2 for update) into ids;
  if cardinality(ids) = 0 then return 'missing'; end if;
  if cardinality(ids) > 1 then return 'duplicate'; end if;
  select * into item from public.products where id = ids[1];
  if p_published and nullif(item.image_path, '') is null and cardinality(item.image_paths) = 0 then
    return 'photo_required';
  end if;
  update public.products
    set published = p_published, updated_at = statement_timestamp()
    where id = item.id and published is distinct from p_published;
  return case when p_published then 'listed' else 'hidden' end;
end
$$;

revoke all on function public.kgn_open_whatsapp_catalog_access() from public, anon, authenticated;
revoke all on function public.kgn_close_whatsapp_catalog_access() from public, anon, authenticated;
revoke all on function public.kgn_apply_whatsapp_catalog_visibility(text,text,boolean) from public, anon, authenticated;
grant execute on function public.kgn_open_whatsapp_catalog_access() to authenticated;
grant execute on function public.kgn_close_whatsapp_catalog_access() to authenticated;
grant execute on function public.kgn_apply_whatsapp_catalog_visibility(text,text,boolean) to service_role;
