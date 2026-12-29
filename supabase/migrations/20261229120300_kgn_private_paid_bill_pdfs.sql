-- Do not grant table or object access to web clients. The PDF endpoint verifies
-- bill ownership before using the server Storage client. The sender uses signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kgn-paid-bills', 'kgn-paid-bills', false, 8388608, array['application/pdf'])
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'kgn-paid-bills' and public is false
      and file_size_limit = 8388608 and allowed_mime_types = array['application/pdf']
  ) then
    raise exception 'Unexpected KGN bill storage configuration';
  end if;
end;
$$;
