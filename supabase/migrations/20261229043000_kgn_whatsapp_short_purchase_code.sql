set local lock_timeout = '5s';

alter table public.products
  add column if not exists wa_purchase_code integer generated always as identity
    (start with 1001 maxvalue 999999999 no cycle);

create unique index if not exists products_wa_purchase_code_key
  on public.products (wa_purchase_code);
