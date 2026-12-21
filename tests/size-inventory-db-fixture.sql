-- Isolated, disposable PostgreSQL fixture only. Never run in a hosted project.
-- Create a new dedicated local cluster/database named kgn_size_inventory_fixture,
-- then run psql -X -v ON_ERROR_STOP=1 -d kgn_size_inventory_fixture -f tests/size-inventory-db-fixture.sql
-- from this overlay. No production data, credentials, external requests or payments.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'kgn_size_inventory_fixture' OR to_regclass('public.products') IS NOT NULL OR to_regnamespace('auth') IS NOT NULL OR to_regnamespace('private') IS NOT NULL THEN
    RAISE EXCEPTION 'Refusing to run outside a fresh dedicated local fixture database';
  END IF;
END $$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE public.admin_users(user_id uuid PRIMARY KEY REFERENCES auth.users(id));
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION private.is_kgn_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT exists(select 1 from public.admin_users where user_id=auth.uid()) $$;
CREATE FUNCTION private.kgn_retailer_allowed() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid()='00000000-0000-4000-8000-000000000002'::uuid $$;
CREATE TABLE public.products(id uuid PRIMARY KEY, sku text NOT NULL, size_options text[] NOT NULL,stock_qty integer,published boolean NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.kgn_orders(id uuid PRIMARY KEY,status text NOT NULL,items jsonb NOT NULL);
CREATE TABLE public.inventory_movements(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,product_id uuid REFERENCES public.products(id),action text,delta integer,previous_qty integer,new_qty integer,note text,performed_by uuid);
-- Minimal local stand-in for legacy stock/dispatch contract. NOT a replica of all checkout code.
CREATE FUNCTION public.kgn_stock_action(p_id uuid,p_action text,p_qty integer,p_note text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_qty integer; new_qty integer;
BEGIN
 IF NOT private.is_kgn_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
 SELECT stock_qty INTO old_qty FROM public.products WHERE id=p_id FOR UPDATE;
 new_qty:=CASE WHEN p_action='sale' THEN old_qty-p_qty ELSE old_qty+p_qty END;
 IF new_qty<0 THEN RAISE EXCEPTION 'Negative stock'; END IF;
 UPDATE public.products SET stock_qty=new_qty,updated_at=clock_timestamp() WHERE id=p_id;
 INSERT INTO public.inventory_movements(product_id,action,delta,previous_qty,new_qty,note,performed_by) VALUES(p_id,p_action,new_qty-old_qty,old_qty,new_qty,p_note,auth.uid());
 RETURN new_qty;
END $$;
CREATE FUNCTION public.kgn_manage_order(p_id uuid,p_status text,p_shipping_paise bigint,p_courier text,p_awb text,p_tracking_url text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.kgn_orders; l record;
BEGIN
 IF NOT private.is_kgn_admin() THEN RAISE EXCEPTION 'Admin access required'; END IF;
 SELECT * INTO o FROM public.kgn_orders WHERE id=p_id FOR UPDATE;
 IF o.status=p_status THEN RETURN; END IF;
 IF p_status='shipped' THEN
  FOR l IN SELECT (x->>'id')::uuid product_id,sum((x->>'quantity')::int)::int qty FROM jsonb_array_elements(o.items)x GROUP BY 1 ORDER BY 1 LOOP
   perform public.kgn_stock_action(l.product_id,'sale',l.qty,'Order dispatch '||o.id::text);
  END LOOP;
 END IF;
 UPDATE public.kgn_orders SET status=p_status WHERE id=p_id;
END $$;
INSERT INTO auth.users VALUES ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
INSERT INTO public.admin_users VALUES ('00000000-0000-4000-8000-000000000001');
INSERT INTO public.products(id,sku,size_options,stock_qty,published) VALUES ('10000000-0000-4000-8000-000000000001','FIXTURE-A',ARRAY['S','M'],12,true),('10000000-0000-4000-8000-000000000002','FIXTURE-B',ARRAY['S'],null,true);
INSERT INTO public.inventory_movements(product_id,action,delta,previous_qty,new_qty,note) VALUES('10000000-0000-4000-8000-000000000001','opening',12,null,12,'fixture');
INSERT INTO public.kgn_orders VALUES ('20000000-0000-4000-8000-000000000001','confirmed','[{"id":"10000000-0000-4000-8000-000000000001","size":"XL","quantity":2}]');
\ir ../pending-migrations/size-inventory.sql
CREATE FUNCTION pg_temp.ok(value boolean, message text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'ASSERTION FAILED: %',message; END IF; RAISE NOTICE 'PASS: %',message; END $$;
CREATE FUNCTION pg_temp.rejects(q text, expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE caught boolean:=false; actual text;
BEGIN
 BEGIN EXECUTE q; EXCEPTION WHEN others THEN caught:=true; actual:=sqlerrm; END;
 IF NOT caught OR position(expected in actual)=0 THEN RAISE EXCEPTION 'Expected rejection %, got %',expected,actual; END IF;
 RAISE NOTICE 'PASS: rejected %',expected;
END $$;
SELECT pg_temp.ok(not has_function_privilege('anon','public.kgn_allocate_size_stock(uuid,jsonb,timestamptz,text)','EXECUTE'),'anonymous allocation denied');
SELECT pg_temp.ok(not has_function_privilege('authenticated','public.kgn_size_stock_whatsapp(uuid[])','EXECUTE'),'WhatsApp RPC service-only');
SELECT pg_temp.ok(not has_table_privilege('authenticated','private.kgn_size_inventory','UPDATE'),'private stock direct write denied');
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
SELECT pg_temp.rejects($q$SELECT public.kgn_allocate_size_stock('10000000-0000-4000-8000-000000000001','{"S":6,"M":6}',now(),'fixture')$q$,'Admin access required');
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
SELECT pg_temp.rejects($q$SELECT public.kgn_allocate_size_stock(id,'{"S":6,"M":6}',updated_at,'fixture') FROM public.products WHERE sku='FIXTURE-A'$q$,'Resolve existing reserved sizes');
SELECT pg_temp.rejects($q$SELECT public.kgn_allocate_size_stock(id,'{"S":6,"M":5,"XL":2}',updated_at,'fixture') FROM public.products WHERE sku='FIXTURE-A'$q$,'Size counts must equal');
SELECT public.kgn_allocate_size_stock(id,'{"S":6,"M":4,"XL":2}',updated_at,'fixture physical count') FROM public.products WHERE sku='FIXTURE-A';
SELECT pg_temp.ok((SELECT stock_qty=12 FROM public.products WHERE sku='FIXTURE-A'),'allocation preserves physical total');
SELECT pg_temp.ok((SELECT count(*)=1 FROM public.inventory_movements WHERE action='opening'),'no second opening movement');
SELECT pg_temp.rejects($q$SELECT public.kgn_stock_action('10000000-0000-4000-8000-000000000001','sale',1,'legacy')$q$,'Use size-wise inventory');
INSERT INTO public.kgn_orders VALUES ('20000000-0000-4000-8000-000000000002','confirmed','[{"id":"10000000-0000-4000-8000-000000000001","size":"S","quantity":3}]');
SELECT pg_temp.rejects($q$INSERT INTO public.kgn_orders VALUES ('20000000-0000-4000-8000-000000000003','confirmed','[{"id":"10000000-0000-4000-8000-000000000001","size":"S","quantity":4}]')$q$,'Not enough unreserved stock');
SELECT pg_temp.ok((private.kgn_size_stock_summary('10000000-0000-4000-8000-000000000001')->'available'->>'S')::int=3,'reservation deducted per size');
UPDATE public.kgn_orders SET status='packed' WHERE id='20000000-0000-4000-8000-000000000002';
SELECT public.kgn_manage_order('20000000-0000-4000-8000-000000000002','shipped',0,'fixture','fixture','');
SELECT public.kgn_manage_order('20000000-0000-4000-8000-000000000002','shipped',0,'fixture','fixture','');
SELECT pg_temp.ok((SELECT counts='{"S":3,"M":4,"XL":2}'::jsonb FROM private.kgn_size_inventory WHERE product_id='10000000-0000-4000-8000-000000000001'),'dispatch subtracts only shipped size, repeat is no-op');
SELECT public.kgn_size_stock_action(id,'L','opening',4,'fixture first physical count',updated_at) FROM public.products WHERE sku='FIXTURE-A';
SELECT pg_temp.ok((SELECT stock_qty=13 FROM public.products WHERE sku='FIXTURE-A'),'additional inventory-only size counted once');
SELECT pg_temp.rejects($q$SELECT public.kgn_size_stock_action(id,'L','opening',4,'fixture repeat',updated_at) FROM public.products WHERE sku='FIXTURE-A'$q$,'Size already counted');
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
SELECT pg_temp.ok(NOT ((public.kgn_size_stock_read(ARRAY['10000000-0000-4000-8000-000000000001'::uuid])->0->'available') ? 'L'),'inventory-only size not disclosed to retailer');
SELECT pg_temp.ok((public.kgn_size_stock_read(ARRAY['10000000-0000-4000-8000-000000000001'::uuid])->0->>'total_available')::int=7,'retailer total excludes inventory-only stock');
UPDATE public.products SET size_options=ARRAY['S','M','L','XS'],updated_at=clock_timestamp() WHERE sku='FIXTURE-A';
SELECT pg_temp.ok((public.kgn_size_stock_read(ARRAY['10000000-0000-4000-8000-000000000001'::uuid])->0->'available'->>'L')::int=4,'listed existing size exposes previously counted stock');
SELECT pg_temp.ok((public.kgn_size_stock_read(ARRAY['10000000-0000-4000-8000-000000000001'::uuid])->0->'available'->'XS')='null'::jsonb,'newly listed uncounted size remains null');
SELECT pg_temp.rejects($q$INSERT INTO public.kgn_orders VALUES ('20000000-0000-4000-8000-000000000004','confirmed','[{"id":"10000000-0000-4000-8000-000000000001","size":"XS","quantity":1}]')$q$,'Not enough unreserved stock');
SELECT pg_temp.rejects($q$INSERT INTO public.kgn_orders VALUES ('20000000-0000-4000-8000-000000000005','confirmed','[{"id":"10000000-0000-4000-8000-000000000001","size":"XL","quantity":1}]')$q$,'Not enough unreserved stock');
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);
SELECT pg_temp.rejects($q$SELECT public.kgn_size_stock_action(id,'M','correction',2,'fixture stale',updated_at-interval '1 second') FROM public.products WHERE sku='FIXTURE-A'$q$,'Product changed');
SELECT pg_temp.ok((SELECT sum(delta)=13 FROM public.inventory_movements WHERE product_id='10000000-0000-4000-8000-000000000001'),'ledger reconciles with physical total');
-- All listed sizes uncounted, despite positive stock in hidden sizes.
UPDATE public.products SET size_options=ARRAY['XS'],updated_at=clock_timestamp() WHERE sku='FIXTURE-A';
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
SELECT pg_temp.ok((public.kgn_size_stock_read(ARRAY['10000000-0000-4000-8000-000000000001'::uuid])->0->'total_available')='null'::jsonb,'all listed sizes uncounted must not report zero');
SELECT 'FIXTURE COMPLETE: still requires actual hosted-schema staging and concurrent sessions' AS result;
