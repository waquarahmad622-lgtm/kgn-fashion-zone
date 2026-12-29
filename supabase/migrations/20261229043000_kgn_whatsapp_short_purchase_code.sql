set local lock_timeout = '5s';

alter table public.products
  add column wa_purchase_code integer generated always as identity
    (start with 1001 maxvalue 999999999 no cycle),
  add constraint products_wa_purchase_code_key unique (wa_purchase_code);
