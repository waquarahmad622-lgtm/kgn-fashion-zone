-- A published piece listing must have an orderable bundle for each size.
-- Keep drafts editable and avoid revalidating unrelated changes to existing listings.
create or replace function private.kgn_check_published_size_bundles()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  missing_size text;
begin
  if new.published is not true or new.unit is distinct from 'piece' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.published is true and
     (new.unit, new.size_options, new.pack_options) is not distinct from
     (old.unit, old.size_options, old.pack_options) then
    return new;
  end if;

  if coalesce(cardinality(new.size_options), 0) = 0 then
    raise exception using errcode = 'KGN01', message = 'प्रकाशित करने के लिए कम से कम एक साइज़ चुनें।';
  end if;

  select configured.size into missing_size
  from unnest(new.size_options) with ordinality as configured(size, position)
  where not exists (
    select 1
    from unnest(new.pack_options) as bundle(pieces)
    where bundle.pieces = any(case
      when configured.size in ('20-30','22-32') then array[6]
      when configured.size in ('28-32','32-40') then array[5]
      when configured.size in ('0-0','16-18','20-20','20-24','26-30','32-34','32-36','38-40','32-32') then array[3,6]
      when configured.size in ('S','M','L','XL','XXL','XXXL','4XL') then array[3,4,6]
      else array[3,4,5,6]
    end)
  )
  order by configured.position
  limit 1;

  if found then
    raise exception using errcode = 'KGN01',
      message = format('साइज़ %s के लिए सही पीस वाला बंडल चुनें।', coalesce(missing_size, 'खाली'));
  end if;

  return new;
end;
$$;

revoke all on function private.kgn_check_published_size_bundles() from public, anon, authenticated;
create trigger kgn_check_published_size_bundles
before insert or update of published, unit, size_options, pack_options on public.products
for each row execute function private.kgn_check_published_size_bundles();
