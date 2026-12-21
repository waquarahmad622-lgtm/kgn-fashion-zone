-- Synthetic data only; callable helpers are confined to kgn_release_fixture.
DO $$ BEGIN IF current_database()<>'kgn_release_fixture' THEN RAISE EXCEPTION 'Wrong fixture database'; END IF; END $$;
CREATE TABLE public.fixture_results(name text PRIMARY KEY);
CREATE FUNCTION public.fixture_assert(ok boolean, message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'ASSERTION FAILED: %',message; END IF;
INSERT INTO public.fixture_results VALUES(message); RAISE NOTICE 'PASS: %',message; END $$;
CREATE FUNCTION public.fixture_rejects(statement text, expected text, message text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE rejected boolean:=false; actual text;
BEGIN BEGIN EXECUTE statement; EXCEPTION WHEN others THEN rejected:=true; actual:=sqlerrm; END;
PERFORM public.fixture_assert(rejected AND position(expected in actual)>0,message); END $$;
CREATE FUNCTION public.fixture_product(p_id uuid,p_sku text,p_total integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO public.products(id,sku,category,name_hi,name_en,name_ur,image_path,image_paths,rate,moq,unit,size_options,pack_options,size_rates,stock_qty,published,hsn)
 VALUES(p_id,p_sku,'kids','Fixture garment','Fixture garment','Fixture garment','products/'||p_id::text||'.jpg',ARRAY['products/'||p_id::text||'.jpg'],100,3,'piece',ARRAY['S','M'],ARRAY[3,6],'{"S":100,"M":125}',p_total,true,'6203');
 IF p_total IS NOT NULL THEN INSERT INTO public.inventory_movements(product_id,action,delta,previous_qty,new_qty,note) VALUES(p_id,'opening',p_total,null,p_total,'Synthetic physical count'); END IF;
END $$;
CREATE FUNCTION public.fixture_order(p_id uuid,p_product uuid,p_size text,p_qty integer,p_status text DEFAULT 'confirmed',p_retailer uuid DEFAULT '00000000-0000-4000-8000-000000000002') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO public.kgn_orders(id,tracking_hash,buyer_name,phone,address,city,pincode,items,subtotal_paise,shipping_paise,status,payment_method,policy_version,checkout_mode,delivery_payment,retailer_user_id)
 VALUES(p_id,convert_to(p_id::text,'UTF8'),'Synthetic buyer','9000000002','Synthetic street address','Fixture city','272175',jsonb_build_array(jsonb_build_object('id',p_product,'name','Fixture garment','size',p_size,'pack',3,'quantity',p_qty,'rate_paise',10000,'hsn','9999')),p_qty*10000,0,p_status,'online','fixture','direct','courier_collect',p_retailer);
END $$;
INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002'),('00000000-0000-4000-8000-000000000003'),('00000000-0000-4000-8000-000000000004');
INSERT INTO public.admin_users(user_id) VALUES('00000000-0000-4000-8000-000000000001');
INSERT INTO public.kgn_retailers(user_id,phone,shop_name,contact_name,address,city,proof_path,status) VALUES
 ('00000000-0000-4000-8000-000000000002','9000000002','Fixture shop','Fixture owner','Fixture street address','Fixture city','fixture/proof.jpg','approved'),
 ('00000000-0000-4000-8000-000000000003','9000000003','Pending shop','Pending owner','Fixture street address','Fixture city','fixture/proof.jpg','pending'),
 ('00000000-0000-4000-8000-000000000004','9000000004','No profile shop','No profile owner','Fixture street address','Fixture city','fixture/proof.jpg','approved');
INSERT INTO private.kgn_retailer_bill_profiles(retailer_user_id,name,address,registration,tax_id,billing_state_code,reviewed_by,reviewed_at)
 VALUES('00000000-0000-4000-8000-000000000002','Fixture shop','Fixture billing address','unregistered','','09','00000000-0000-4000-8000-000000000001',clock_timestamp());
-- A PNG magic header is sufficient for the SQL storage constraint; it is not a signature image.
INSERT INTO private.kgn_bill_signer_assets(version,signature_png,stamp_png,approved_by) VALUES('fixture-only',decode('89504e470d0a1a0a','hex'),decode('89504e470d0a1a0a','hex'),'00000000-0000-4000-8000-000000000001');
INSERT INTO private.kgn_bill_issuance_control(singleton,enabled,enabled_from,signer_version) VALUES(true,true,clock_timestamp()-interval '1 day','fixture-only');
SELECT public.fixture_product('10000000-0000-4000-8000-000000000001','FIXTURE-A',12);
SELECT public.fixture_product('10000000-0000-4000-8000-000000000002','FIXTURE-RACE',12);
SELECT public.fixture_product('10000000-0000-4000-8000-000000000003','FIXTURE-UNKNOWN',null);
SELECT public.fixture_order('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','S',3);
SET CONSTRAINTS ALL IMMEDIATE;
CREATE TABLE public.fixture_before AS SELECT id,items,order_number,tracking_hash FROM public.kgn_orders;
CREATE TABLE public.fixture_bills_before AS SELECT order_id,snapshot FROM private.kgn_issued_composition_bills;
SELECT public.fixture_assert((SELECT count(*)=1 AND bool_and(snapshot->>'template_version'='composition-v1') FROM private.kgn_issued_composition_bills),'scalar bill exists before either migration');
