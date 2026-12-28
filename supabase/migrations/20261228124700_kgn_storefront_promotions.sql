create table public.kgn_storefront_promotions (
  section text primary key check (section in ('offers', 'notice')),
  visible boolean not null default false,
  product_ids uuid[] not null default '{}',
  title text not null default '' check (char_length(title) <= 120),
  body text not null default '' check (char_length(body) <= 1000),
  revision integer not null default 0 check (revision >= 0),
  constraint kgn_storefront_section_content check (
    cardinality(product_ids) <= 250
    and array_position(product_ids, null) is null
    and (
      (section = 'offers' and title = '' and body = ''
        and (not visible or cardinality(product_ids) > 0))
      or
      (section = 'notice' and cardinality(product_ids) = 0
        and (not visible or (btrim(title) <> '' and btrim(body) <> '')))
    )
  )
);
alter table public.kgn_storefront_promotions enable row level security;
revoke all on table public.kgn_storefront_promotions from public, anon, authenticated;
grant select on table public.kgn_storefront_promotions to anon, authenticated;
grant update (visible, product_ids, title, body, revision)
  on public.kgn_storefront_promotions to authenticated;

create policy kgn_storefront_visible_read
  on public.kgn_storefront_promotions for select to anon, authenticated
  using (visible);
create policy kgn_storefront_admin_read
  on public.kgn_storefront_promotions for select to authenticated
  using ((select private.is_kgn_admin()));
create policy kgn_storefront_admin_update
  on public.kgn_storefront_promotions for update to authenticated
  using ((select private.is_kgn_admin()))
  with check ((select private.is_kgn_admin()));

insert into public.kgn_storefront_promotions (section) values ('offers'), ('notice');
