-- Schema-only fixture captured from the KGN production metadata on 2026-12-21.

-- No production rows, credentials, signature images or payment data.

-- The auth/storage helpers, commerce-setting shape and external queue are local stubs.

-- Never run against a hosted project. This script refuses a nonempty or differently named DB.

DO $$ BEGIN IF current_database()<>'kgn_release_fixture' OR to_regclass('public.products') IS NOT NULL OR to_regnamespace('private') IS NOT NULL THEN RAISE EXCEPTION 'Fresh dedicated kgn_release_fixture database required'; END IF; END $$;

CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;

CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA storage;

CREATE TABLE auth.users(id uuid PRIMARY KEY);

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;

CREATE TABLE storage.objects(bucket_id text,name text,PRIMARY KEY(bucket_id,name));

CREATE TABLE public.kgn_commerce_settings(id integer PRIMARY KEY,retailer_access_required boolean); INSERT INTO public.kgn_commerce_settings VALUES(1,true);

CREATE SEQUENCE public.kgn_order_number_seq AS bigint MINVALUE 10000 MAXVALUE 999999999999999 START 10000;

CREATE TABLE private."kgn_bill_automation_pending" (
 "order_id" uuid NOT NULL,
 "reason" text NOT NULL,
 "checked_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE private."kgn_bill_automation_pending" ENABLE ROW LEVEL SECURITY;

CREATE TABLE private."kgn_bill_payment_evidence" (
 "order_id" uuid NOT NULL,
 "retailer_user_id" uuid NOT NULL,
 "payment_method" text NOT NULL,
 "payment_link_id" text NOT NULL,
 "payment_reference" text NOT NULL,
 "amount_paise" bigint NOT NULL,
 "verified_at" timestamp with time zone NOT NULL,
 "captured_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE private."kgn_bill_payment_evidence" ENABLE ROW LEVEL SECURITY;

CREATE TABLE private."kgn_bill_signer_assets" (
 "version" text NOT NULL,
 "signature_png" bytea NOT NULL,
 "stamp_png" bytea NOT NULL,
 "approved_by" uuid NOT NULL,
 "approved_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE private."kgn_bill_signer_assets" ENABLE ROW LEVEL SECURITY;

CREATE TABLE private."kgn_issued_composition_bills" (
 "order_id" uuid NOT NULL,
 "bill_number" bigint NOT NULL,
 "retailer_user_id" uuid NOT NULL,
 "issued_at" timestamp with time zone NOT NULL,
 "issue_date" date NOT NULL,
 "financial_year_start" integer NOT NULL,
 "issued_by" uuid NOT NULL,
 "issue_source" text DEFAULT 'automatic'::text NOT NULL,
 "snapshot" jsonb NOT NULL
);

ALTER TABLE private."kgn_issued_composition_bills" ENABLE ROW LEVEL SECURITY;

CREATE TABLE private."kgn_retailer_bill_profiles" (
 "retailer_user_id" uuid NOT NULL,
 "name" text NOT NULL,
 "address" text NOT NULL,
 "registration" text NOT NULL,
 "tax_id" text NOT NULL,
 "billing_state_code" text NOT NULL,
 "reviewed_by" uuid NOT NULL,
 "reviewed_at" timestamp with time zone NOT NULL
);

ALTER TABLE private."kgn_retailer_bill_profiles" ENABLE ROW LEVEL SECURITY;

CREATE TABLE private."kgn_whatsapp_catalog_access" (
 "user_id" uuid NOT NULL,
 "expires_at" timestamp with time zone NOT NULL
);

ALTER TABLE private."kgn_whatsapp_catalog_access" ENABLE ROW LEVEL SECURITY;

CREATE TABLE public."admin_users" (
 "user_id" uuid NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public."admin_users" ENABLE ROW LEVEL SECURITY;

CREATE TABLE public."inventory_movements" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "product_id" uuid NOT NULL,
 "action" text NOT NULL,
 "delta" integer NOT NULL,
 "previous_qty" integer,
 "new_qty" integer NOT NULL,
 "note" text DEFAULT ''::text NOT NULL,
 "performed_by" uuid,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public."inventory_movements" ENABLE ROW LEVEL SECURITY;

CREATE TABLE public."kgn_order_events" (
 "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
 "order_id" uuid NOT NULL,
 "status" text NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public."kgn_order_events" ENABLE ROW LEVEL SECURITY;

CREATE TABLE public."kgn_orders" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "tracking_hash" bytea NOT NULL,
 "buyer_name" text NOT NULL,
 "phone" text NOT NULL,
 "address" text NOT NULL,
 "city" text NOT NULL,
 "pincode" text,
 "items" jsonb NOT NULL,
 "subtotal_paise" bigint NOT NULL,
 "shipping_paise" bigint,
 "status" text DEFAULT 'requested'::text NOT NULL,
 "payment_method" text NOT NULL,
 "payment_status" text DEFAULT 'unpaid'::text NOT NULL,
 "payment_link_id" text,
 "payment_url" text,
 "payment_reference" text,
 "courier" text DEFAULT ''::text NOT NULL,
 "awb" text DEFAULT ''::text NOT NULL,
 "tracking_url" text DEFAULT ''::text NOT NULL,
 "policy_version" text NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
 "payment_link_state" text DEFAULT 'none'::text NOT NULL,
 "checkout_mode" text DEFAULT 'manual'::text NOT NULL,
 "delivery_payment" text DEFAULT 'included'::text NOT NULL,
 "checkout_expires_at" timestamp with time zone,
 "checkout_reconcile_after" timestamp with time zone,
 "phone_verified_at" timestamp with time zone,
 "phone_user_id" uuid,
 "retailer_user_id" uuid,
 "delivered_at" timestamp with time zone,
 "closed_at" timestamp with time zone,
 "retention_hold" boolean DEFAULT false NOT NULL,
 "whatsapp_receipt_consent_at" timestamp with time zone,
 "whatsapp_delivery_pending" boolean DEFAULT false NOT NULL,
 "delivery_phone" text,
 "order_number" bigint DEFAULT nextval('kgn_order_number_seq'::regclass) NOT NULL
);

ALTER TABLE public."kgn_orders" ENABLE ROW LEVEL SECURITY;

CREATE TABLE public."kgn_retailers" (
 "user_id" uuid NOT NULL,
 "phone" text NOT NULL,
 "shop_name" text NOT NULL,
 "contact_name" text NOT NULL,
 "address" text NOT NULL,
 "city" text NOT NULL,
 "gst" text DEFAULT ''::text NOT NULL,
 "proof_path" text NOT NULL,
 "status" text DEFAULT 'pending'::text NOT NULL,
 "review_note" text DEFAULT ''::text NOT NULL,
 "reviewed_by" uuid,
 "reviewed_at" timestamp with time zone,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "proof_deleted_at" timestamp with time zone
);

ALTER TABLE public."kgn_retailers" ENABLE ROW LEVEL SECURITY;

CREATE TABLE public."products" (
 "id" uuid DEFAULT gen_random_uuid() NOT NULL,
 "sku" text DEFAULT ''::text NOT NULL,
 "category" text NOT NULL,
 "name_hi" text NOT NULL,
 "name_en" text NOT NULL,
 "name_ur" text NOT NULL,
 "desc_hi" text DEFAULT ''::text NOT NULL,
 "desc_en" text DEFAULT ''::text NOT NULL,
 "desc_ur" text DEFAULT ''::text NOT NULL,
 "image_path" text DEFAULT ''::text NOT NULL,
 "rate" numeric(10,2),
 "sale_rate" numeric(10,2),
 "moq" integer,
 "unit" text DEFAULT 'piece'::text NOT NULL,
 "stock_qty" integer,
 "is_new" boolean DEFAULT false NOT NULL,
 "is_featured" boolean DEFAULT false NOT NULL,
 "published" boolean DEFAULT false NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL,
 "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
 "size_options" text[] DEFAULT ARRAY[]::text[] NOT NULL,
 "pack_options" integer[] DEFAULT ARRAY[]::integer[] NOT NULL,
 "size_rates" jsonb DEFAULT '{}'::jsonb NOT NULL,
 "image_paths" text[] DEFAULT '{}'::text[] NOT NULL,
 "size_original_rates" jsonb DEFAULT '{}'::jsonb NOT NULL,
 "public_image_paths" text[] DEFAULT '{}'::text[] NOT NULL,
 "hsn" text
);

ALTER TABLE public."products" ENABLE ROW LEVEL SECURITY;

CREATE TABLE private."kgn_bill_issuance_control" (
 "singleton" boolean DEFAULT true NOT NULL,
 "enabled" boolean DEFAULT false NOT NULL,
 "enabled_from" timestamp with time zone,
 "signer_version" text
);

ALTER TABLE private."kgn_bill_issuance_control" ENABLE ROW LEVEL SECURITY;


ALTER TABLE private."kgn_bill_automation_pending" ADD CONSTRAINT "kgn_bill_automation_pending_pkey" PRIMARY KEY (order_id);

ALTER TABLE private."kgn_bill_automation_pending" ADD CONSTRAINT "kgn_bill_automation_pending_reason_check" CHECK ((reason = ANY (ARRAY['setup_disabled'::text, 'earlier_order'::text, 'order_not_eligible'::text, 'billing_profile_required'::text, 'signer_not_ready'::text, 'hsn_required'::text, 'order_data_invalid'::text, 'automation_error'::text])));

ALTER TABLE private."kgn_bill_payment_evidence" ADD CONSTRAINT "kgn_bill_payment_evidence_amount_paise_check" CHECK ((amount_paise > 0));

ALTER TABLE private."kgn_bill_payment_evidence" ADD CONSTRAINT "kgn_bill_payment_evidence_payment_method_check" CHECK ((payment_method = 'online'::text));

ALTER TABLE private."kgn_bill_payment_evidence" ADD CONSTRAINT "kgn_bill_payment_evidence_pkey" PRIMARY KEY (order_id);

ALTER TABLE private."kgn_bill_signer_assets" ADD CONSTRAINT "kgn_bill_signer_assets_pkey" PRIMARY KEY (version);

ALTER TABLE private."kgn_bill_signer_assets" ADD CONSTRAINT "kgn_bill_signer_assets_signature_png_check" CHECK ((((octet_length(signature_png) >= 8) AND (octet_length(signature_png) <= 1048576)) AND (SUBSTRING(signature_png FROM 1 FOR 8) = decode('89504e470d0a1a0a'::text, 'hex'::text))));

ALTER TABLE private."kgn_bill_signer_assets" ADD CONSTRAINT "kgn_bill_signer_assets_stamp_png_check" CHECK ((((octet_length(stamp_png) >= 8) AND (octet_length(stamp_png) <= 1048576)) AND (SUBSTRING(stamp_png FROM 1 FOR 8) = decode('89504e470d0a1a0a'::text, 'hex'::text))));

ALTER TABLE private."kgn_bill_signer_assets" ADD CONSTRAINT "kgn_bill_signer_assets_version_check" CHECK ((version ~ '^[a-z0-9-]{1,64}$'::text));

ALTER TABLE private."kgn_issued_composition_bills" ADD CONSTRAINT "kgn_issued_composition_bills_bill_number_check" CHECK (((bill_number >= 10000) AND (bill_number <= '999999999999999'::bigint)));

ALTER TABLE private."kgn_issued_composition_bills" ADD CONSTRAINT "kgn_issued_composition_bills_bill_number_key" UNIQUE (bill_number);

ALTER TABLE private."kgn_issued_composition_bills" ADD CONSTRAINT "kgn_issued_composition_bills_issue_source_check" CHECK ((issue_source = 'automatic'::text));

ALTER TABLE private."kgn_issued_composition_bills" ADD CONSTRAINT "kgn_issued_composition_bills_pkey" PRIMARY KEY (order_id);

ALTER TABLE private."kgn_issued_composition_bills" ADD CONSTRAINT "kgn_issued_composition_bills_snapshot_check" CHECK ((jsonb_typeof(snapshot) = 'object'::text));

ALTER TABLE private."kgn_retailer_bill_profiles" ADD CONSTRAINT "kgn_retailer_bill_profiles_address_check" CHECK (((length(btrim(address)) >= 10) AND (length(btrim(address)) <= 1000)));

ALTER TABLE private."kgn_retailer_bill_profiles" ADD CONSTRAINT "kgn_retailer_bill_profiles_billing_state_code_check" CHECK ((billing_state_code ~ '^[0-9]{2}$'::text));

ALTER TABLE private."kgn_retailer_bill_profiles" ADD CONSTRAINT "kgn_retailer_bill_profiles_check" CHECK ((((registration = 'unregistered'::text) AND (tax_id = ''::text)) OR ((registration = ANY (ARRAY['gstin'::text, 'uin'::text])) AND (tax_id ~ '^[0-9A-Z]{15}$'::text) AND ("left"(tax_id, 2) = billing_state_code))));

ALTER TABLE private."kgn_retailer_bill_profiles" ADD CONSTRAINT "kgn_retailer_bill_profiles_check1" CHECK (((registration <> 'gstin'::text) OR (tax_id ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'::text)));

ALTER TABLE private."kgn_retailer_bill_profiles" ADD CONSTRAINT "kgn_retailer_bill_profiles_name_check" CHECK (((length(btrim(name)) >= 2) AND (length(btrim(name)) <= 100)));

ALTER TABLE private."kgn_retailer_bill_profiles" ADD CONSTRAINT "kgn_retailer_bill_profiles_pkey" PRIMARY KEY (retailer_user_id);

ALTER TABLE private."kgn_retailer_bill_profiles" ADD CONSTRAINT "kgn_retailer_bill_profiles_registration_check" CHECK ((registration = ANY (ARRAY['gstin'::text, 'uin'::text, 'unregistered'::text])));


ALTER TABLE private."kgn_whatsapp_catalog_access" ADD CONSTRAINT "kgn_whatsapp_catalog_access_pkey" PRIMARY KEY (user_id);


ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_pkey" PRIMARY KEY (user_id);


ALTER TABLE public."inventory_movements" ADD CONSTRAINT "inventory_movements_action_check" CHECK ((action = ANY (ARRAY['opening'::text, 'purchase'::text, 'sale'::text, 'return'::text, 'damage'::text, 'correction'::text])));

ALTER TABLE public."inventory_movements" ADD CONSTRAINT "inventory_movements_new_qty_check" CHECK (((new_qty >= 0) AND (new_qty <= 10000000)));

ALTER TABLE public."inventory_movements" ADD CONSTRAINT "inventory_movements_note_check" CHECK ((char_length(note) <= 240));


ALTER TABLE public."inventory_movements" ADD CONSTRAINT "inventory_movements_pkey" PRIMARY KEY (id);

ALTER TABLE public."inventory_movements" ADD CONSTRAINT "inventory_movements_previous_qty_check" CHECK (((previous_qty IS NULL) OR ((previous_qty >= 0) AND (previous_qty <= 10000000))));



ALTER TABLE public."kgn_order_events" ADD CONSTRAINT "kgn_order_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_address_check" CHECK (((length(address) >= 10) AND (length(address) <= 500)));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_buyer_name_check" CHECK (((length(buyer_name) >= 2) AND (length(buyer_name) <= 100)));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_checkout_mode_check" CHECK ((checkout_mode = ANY (ARRAY['manual'::text, 'direct'::text])));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_city_check" CHECK (((length(city) >= 2) AND (length(city) <= 100)));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_delivery_payment_check" CHECK ((delivery_payment = ANY (ARRAY['included'::text, 'courier_collect'::text])));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_delivery_phone_check" CHECK ((delivery_phone ~ '^[6-9][0-9]{9}$'::text));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_order_number_key" UNIQUE (order_number);

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_payment_link_id_key" UNIQUE (payment_link_id);

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_payment_link_state_check" CHECK ((payment_link_state = ANY (ARRAY['none'::text, 'creating'::text, 'ready'::text, 'uncertain'::text])));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_payment_method_check" CHECK ((payment_method = ANY (ARRAY['online'::text, 'cod'::text])));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_payment_status_check" CHECK ((payment_status = ANY (ARRAY['unpaid'::text, 'paid'::text])));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_pending_delivery_check" CHECK ((((pincode IS NOT NULL) OR whatsapp_delivery_pending) AND ((NOT whatsapp_delivery_pending) OR ((checkout_mode = 'direct'::text) AND (status = ANY (ARRAY['confirmed'::text, 'cancelled'::text]))))));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_phone_check" CHECK ((phone ~ '^[6-9][0-9]{9}$'::text));


ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_pincode_check" CHECK ((pincode ~ '^[1-9][0-9]{5}$'::text));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_pkey" PRIMARY KEY (id);


ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_shipping_paise_check" CHECK (((shipping_paise >= 0) AND (shipping_paise <= 10000000)));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_status_check" CHECK ((status = ANY (ARRAY['requested'::text, 'confirmed'::text, 'packed'::text, 'shipped'::text, 'out_for_delivery'::text, 'delivered'::text, 'cancelled'::text])));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_subtotal_paise_check" CHECK ((subtotal_paise > 0));

ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_tracking_hash_key" UNIQUE (tracking_hash);

ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_address_check" CHECK (((length(address) >= 10) AND (length(address) <= 500)));

ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_city_check" CHECK (((length(city) >= 2) AND (length(city) <= 100)));

ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_contact_name_check" CHECK (((length(contact_name) >= 2) AND (length(contact_name) <= 100)));

ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_gst_check" CHECK ((length(gst) = ANY (ARRAY[0, 15])));

ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_phone_check" CHECK ((phone ~ '^[6-9][0-9]{9}$'::text));

ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_phone_key" UNIQUE (phone);

ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_pkey" PRIMARY KEY (user_id);

ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_review_note_check" CHECK ((length(review_note) <= 500));


ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_shop_name_check" CHECK (((length(shop_name) >= 2) AND (length(shop_name) <= 100)));

ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'blocked'::text])));


ALTER TABLE public."products" ADD CONSTRAINT "kgn_allowed_pack_options" CHECK ((pack_options <@ ARRAY[3, 4, 5, 6]));

ALTER TABLE public."products" ADD CONSTRAINT "kgn_pack_min_moq" CHECK (((cardinality(pack_options) = 0) OR (moq =
CASE
    WHEN (3 = ANY (pack_options)) THEN 3
    WHEN (4 = ANY (pack_options)) THEN 4
    WHEN (5 = ANY (pack_options)) THEN 5
    WHEN (6 = ANY (pack_options)) THEN 6
    ELSE NULL::integer
END)));

ALTER TABLE public."products" ADD CONSTRAINT "kgn_products_hsn_format" CHECK (((hsn IS NULL) OR (hsn ~ '^[0-9]{4}([0-9]{2}){0,2}$'::text)));

ALTER TABLE public."products" ADD CONSTRAINT "products_category_check" CHECK ((category = ANY (ARRAY['ladies'::text, 'gents'::text, 'kids'::text])));

ALTER TABLE public."products" ADD CONSTRAINT "products_desc_en_check" CHECK ((char_length(desc_en) <= 300));

ALTER TABLE public."products" ADD CONSTRAINT "products_desc_hi_check" CHECK ((char_length(desc_hi) <= 300));

ALTER TABLE public."products" ADD CONSTRAINT "products_desc_ur_check" CHECK ((char_length(desc_ur) <= 300));

ALTER TABLE public."products" ADD CONSTRAINT "products_image_path_check" CHECK (((image_path = ''::text) OR (image_path ~ '^products/[0-9a-f-]{36}\.jpg$'::text)));

ALTER TABLE public."products" ADD CONSTRAINT "products_moq_check" CHECK (((moq IS NULL) OR ((moq >= 1) AND (moq <= 100000))));

ALTER TABLE public."products" ADD CONSTRAINT "products_name_en_check" CHECK (((char_length(name_en) >= 1) AND (char_length(name_en) <= 100)));

ALTER TABLE public."products" ADD CONSTRAINT "products_name_hi_check" CHECK (((char_length(name_hi) >= 1) AND (char_length(name_hi) <= 100)));

ALTER TABLE public."products" ADD CONSTRAINT "products_name_ur_check" CHECK (((char_length(name_ur) >= 1) AND (char_length(name_ur) <= 100)));

ALTER TABLE public."products" ADD CONSTRAINT "products_pkey" PRIMARY KEY (id);

ALTER TABLE public."products" ADD CONSTRAINT "products_public_image_paths_check" CHECK ((cardinality(public_image_paths) <= 4));

ALTER TABLE public."products" ADD CONSTRAINT "products_rate_check" CHECK (((rate IS NULL) OR (rate >= (0)::numeric)));

ALTER TABLE public."products" ADD CONSTRAINT "products_sale_rate_check" CHECK (((sale_rate IS NULL) OR (sale_rate >= (0)::numeric)));

ALTER TABLE public."products" ADD CONSTRAINT "products_sku_check" CHECK ((char_length(sku) <= 40));

ALTER TABLE public."products" ADD CONSTRAINT "products_stock_qty_check" CHECK (((stock_qty IS NULL) OR ((stock_qty >= 0) AND (stock_qty <= 10000000))));

ALTER TABLE public."products" ADD CONSTRAINT "products_unit_check" CHECK ((unit = ANY (ARRAY['piece'::text, 'set'::text, 'dozen'::text])));

ALTER TABLE public."products" ADD CONSTRAINT "real_photo_for_published" CHECK (((NOT published) OR (image_path <> ''::text)));

ALTER TABLE public."products" ADD CONSTRAINT "valid_sale" CHECK (((sale_rate IS NULL) OR ((rate IS NOT NULL) AND (sale_rate < rate))));

ALTER TABLE private."kgn_bill_issuance_control" ADD CONSTRAINT "kgn_bill_issuance_control_check" CHECK (((NOT enabled) OR (enabled_from IS NOT NULL)));

ALTER TABLE private."kgn_bill_issuance_control" ADD CONSTRAINT "kgn_bill_issuance_control_pkey" PRIMARY KEY (singleton);


ALTER TABLE private."kgn_bill_issuance_control" ADD CONSTRAINT "kgn_bill_issuance_control_singleton_check" CHECK (singleton);

ALTER TABLE private."kgn_bill_automation_pending" ADD CONSTRAINT "kgn_bill_automation_pending_order_id_fkey" FOREIGN KEY (order_id) REFERENCES kgn_orders(id) ON DELETE CASCADE;
ALTER TABLE private."kgn_retailer_bill_profiles" ADD CONSTRAINT "kgn_retailer_bill_profiles_retailer_user_id_fkey" FOREIGN KEY (retailer_user_id) REFERENCES kgn_retailers(user_id) ON DELETE CASCADE;
ALTER TABLE private."kgn_whatsapp_catalog_access" ADD CONSTRAINT "kgn_whatsapp_catalog_access_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public."inventory_movements" ADD CONSTRAINT "inventory_movements_performed_by_fkey" FOREIGN KEY (performed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public."inventory_movements" ADD CONSTRAINT "inventory_movements_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT;
ALTER TABLE public."kgn_order_events" ADD CONSTRAINT "kgn_order_events_order_id_fkey" FOREIGN KEY (order_id) REFERENCES kgn_orders(id) ON DELETE CASCADE;
ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_phone_user_id_fkey" FOREIGN KEY (phone_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public."kgn_orders" ADD CONSTRAINT "kgn_orders_retailer_user_id_fkey" FOREIGN KEY (retailer_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES auth.users(id);
ALTER TABLE public."kgn_retailers" ADD CONSTRAINT "kgn_retailers_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE private."kgn_bill_issuance_control" ADD CONSTRAINT "kgn_bill_issuance_control_signer_version_fkey" FOREIGN KEY (signer_version) REFERENCES private.kgn_bill_signer_assets(version);
INSERT INTO public.products(id,sku,category,name_hi,name_en,name_ur,image_path,rate,moq,size_options,pack_options,size_rates,stock_qty,published) VALUES('10000000-0000-4000-8000-000000000099','FIXTURE-LEGACY','kids','Legacy','Legacy','Legacy','products/10000000-0000-4000-8000-000000000099.jpg',100,3,ARRAY['S'],ARRAY[3],'{"S":100}',12,true);

CREATE OR REPLACE FUNCTION private.is_kgn_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.admin_users a where a.user_id = (select auth.uid())
  );
$function$;


CREATE OR REPLACE FUNCTION private.kgn_retailer_allowed()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select auth.uid() is not null and (private.is_kgn_admin() or exists(
  select 1 from public.kgn_retailers where user_id=auth.uid() and status='approved'));
$function$;


CREATE OR REPLACE FUNCTION private.kgn_catalog_access()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select not coalesce((select retailer_access_required from public.kgn_commerce_settings where id=1),true)
   or private.kgn_retailer_allowed();
$function$;


CREATE OR REPLACE FUNCTION public.kgn_can_add_whatsapp_catalog_product(p_phone text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(p_phone = '7905275441', false) and exists (
    select 1 from private.kgn_whatsapp_catalog_access grant_window
    join public.admin_users admin on admin.user_id = grant_window.user_id
    where grant_window.expires_at > statement_timestamp()
  );
$function$;


CREATE OR REPLACE FUNCTION public.kgn_stock_action(p_product_id uuid, p_action text, p_quantity integer, p_note text DEFAULT ''::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_old integer;
  v_new integer;
  v_delta integer;
  v_note text := btrim(coalesce(p_note,''));
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_kgn_admin() THEN
    RAISE EXCEPTION 'Only an authorized KGN admin can change stock' USING ERRCODE='42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('opening','purchase','sale','return','damage','correction') THEN
    RAISE EXCEPTION 'Invalid inventory action' USING ERRCODE='22023';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 0 OR p_quantity > 10000000 THEN
    RAISE EXCEPTION 'Invalid quantity (0 to 10000000)' USING ERRCODE='22023';
  END IF;
  IF char_length(v_note) > 240 THEN
    RAISE EXCEPTION 'Note too long' USING ERRCODE='22023';
  END IF;
  IF p_action IN ('damage','correction') AND v_note = '' THEN
    RAISE EXCEPTION 'A note is required for damage/correction' USING ERRCODE='22023';
  END IF;

  -- Lock the row so two inventory transactions cannot overwrite each other.
  SELECT p.stock_qty INTO v_old
  FROM public.products AS p WHERE p.id=p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found' USING ERRCODE='P0002';
  END IF;

  IF p_action = 'opening' THEN
    IF v_old IS NOT NULL THEN
      RAISE EXCEPTION 'Stock already initialized; use correction' USING ERRCODE='22023';
    END IF;
    v_new := p_quantity;
    v_delta := p_quantity;
  ELSE
    IF v_old IS NULL THEN
      RAISE EXCEPTION 'Set opening stock first' USING ERRCODE='22023';
    END IF;
    IF p_action IN ('purchase','return') THEN
      IF p_quantity = 0 THEN RAISE EXCEPTION 'Quantity must be positive' USING ERRCODE='22023'; END IF;
      v_delta := p_quantity;
      v_new := v_old + v_delta;
    ELSIF p_action IN ('sale','damage') THEN
      IF p_quantity = 0 THEN RAISE EXCEPTION 'Quantity must be positive' USING ERRCODE='22023'; END IF;
      v_delta := -p_quantity;
      v_new := v_old + v_delta;
    ELSE
      -- Correction input is the NEW verified absolute stock balance.
      v_new := p_quantity;
      v_delta := v_new - v_old;
      IF v_delta = 0 THEN RAISE EXCEPTION 'No stock change' USING ERRCODE='22023'; END IF;
    END IF;
  END IF;
  IF v_new < 0 OR v_new > 10000000 THEN
    RAISE EXCEPTION 'Insufficient stock or quantity out of range' USING ERRCODE='23514';
  END IF;
  UPDATE public.products SET stock_qty=v_new, updated_at=now() WHERE id=p_product_id;
  INSERT INTO public.inventory_movements
    (product_id,action,delta,previous_qty,new_qty,note,performed_by)
  VALUES (p_product_id,p_action,v_delta,v_old,v_new,v_note,auth.uid());
  RETURN v_new;
END;
$function$;


CREATE OR REPLACE FUNCTION public.kgn_manage_order(p_id uuid, p_status text, p_shipping_paise bigint, p_courier text DEFAULT ''::text, p_awb text DEFAULT ''::text, p_tracking_url text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.kgn_orders; l record;p public.products;reserved bigint;path text[]:=array['requested','confirmed','packed','shipped','out_for_delivery','delivered'];
begin
 if not exists(select 1 from public.admin_users where user_id=auth.uid()) then raise exception 'Admin access required'; end if;
 select * into o from public.kgn_orders where id=p_id for update;if not found then raise exception 'Order not found'; end if;
 if p_status=o.status and p_courier=o.courier and p_awb=o.awb and p_tracking_url=o.tracking_url and p_shipping_paise is not distinct from o.shipping_paise then return; end if;
 if o.status in('cancelled','delivered') then raise exception 'Order is closed'; end if;
 if p_status='cancelled' then
  if o.payment_status='paid' or o.payment_link_id is not null or o.payment_link_state<>'none' or o.status in('shipped','out_for_delivery') then raise exception 'Cancel the gateway payment link or handle paid/shipped returns with the store before cancelling'; end if;
 elsif array_position(path,p_status) is null or array_position(path,p_status)<>array_position(path,o.status)+1 then raise exception 'Move to the next order stage'; end if;
 if p_status='confirmed' then
  if p_shipping_paise is null or p_shipping_paise not between 0 and 10000000 then raise exception 'Set final shipping charge'; end if;
  -- Product locks serialize confirmation and stock reservations.
  for l in select (x->>'id')::uuid as product_id,sum((x->>'quantity')::int)::int as qty from jsonb_array_elements(o.items)x group by x->>'id' order by x->>'id' loop
   select * into p from public.products where id=l.product_id for update;
   if not found or not p.published or p.stock_qty is null then raise exception 'Verify product availability and opening stock before confirming'; end if;
   select coalesce(sum((x->>'quantity')::int),0) into reserved from public.kgn_orders z cross join lateral jsonb_array_elements(z.items)x where z.status in('confirmed','packed') and z.id<>o.id and x->>'id'=l.product_id::text;
   if p.stock_qty-reserved<l.qty then raise exception 'Not enough unreserved stock'; end if;
  end loop;
 end if;
 if p_status in('packed','shipped','out_for_delivery','delivered') and o.payment_method='online' and o.payment_status<>'paid' then raise exception 'Verified payment is required first'; end if;
 if o.whatsapp_delivery_pending and p_status in('packed','shipped','out_for_delivery','delivered') then
  raise exception 'Save the WhatsApp delivery address before packing this order';
 end if;
 if p_status='shipped' then
  if length(trim(p_courier)) not between 2 and 80 or length(trim(p_awb)) not between 2 and 100 then raise exception 'Enter courier and tracking number'; end if;
  if p_tracking_url<>'' and (p_tracking_url !~ '^https://[A-Za-z0-9.-]+(:443)?(/[^[:space:]]*)?$' or length(p_tracking_url)>500) then raise exception 'Use a valid HTTPS courier tracking URL'; end if;
  for l in select (x->>'id')::uuid as product_id,sum((x->>'quantity')::int)::int as qty from jsonb_array_elements(o.items)x group by x->>'id' order by x->>'id' loop
   perform public.kgn_stock_action(l.product_id,'sale',l.qty,'Order dispatch '||o.id::text);
  end loop;
 end if;
 update public.kgn_orders set status=p_status,shipping_paise=case when p_status='confirmed' then p_shipping_paise else shipping_paise end,courier=case when p_status='shipped' then trim(p_courier) else courier end,awb=case when p_status='shipped' then trim(p_awb) else awb end,tracking_url=case when p_status='shipped' then p_tracking_url else tracking_url end,updated_at=now() where id=o.id;
 insert into public.kgn_order_events(order_id,status) values(o.id,p_status);
end $function$;


CREATE OR REPLACE FUNCTION private.kgn_capture_bill_payment(p_order_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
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
$function$;


CREATE OR REPLACE FUNCTION private.kgn_maybe_issue_composition_bill(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;


CREATE OR REPLACE FUNCTION public.kgn_whatsapp_catalog_draft(p_phone text, p_sku text, p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  item public.products%rowtype;
  matches uuid[];
  catalog_photos text[];
  public_photos text[];
  price_sizes text[];
  bundles integer[];
  admin_id uuid;
  previous_sub text;
  previous_claims text;
  balance integer;
  chosen_hsn text;
begin
  select grant_window.user_id into admin_id
  from private.kgn_whatsapp_catalog_access grant_window
  join public.admin_users admin on admin.user_id = grant_window.user_id
  where grant_window.expires_at > statement_timestamp()
  order by grant_window.expires_at desc, grant_window.user_id limit 1;
  if p_phone is distinct from '7905275441' or admin_id is null then
    return jsonb_build_object('status', 'locked');
  end if;
  if p_sku is null or p_sku !~ '^[A-Z0-9][A-Z0-9 ._-]{0,39}$'
      or p_action is null or p_action not in ('get', 'new', 'edit', 'photos', 'stock') then
    return jsonb_build_object('status', 'invalid');
  end if;

  if p_action = 'new' then
    -- The app inserts directly too. Hold this lock only for the SKU check and insert.
    lock table public.products in share row exclusive mode;
  end if;
  if p_action = 'get' then
    select array(select id from public.products where upper(btrim(sku)) = p_sku order by id limit 2) into matches;
  else
    select array(select id from public.products where upper(btrim(sku)) = p_sku order by id limit 2 for update) into matches;
  end if;
  if cardinality(matches) > 1 or (p_action = 'new' and cardinality(matches) = 1) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if p_action <> 'new' and cardinality(matches) = 0 then
    return jsonb_build_object('status', 'missing');
  end if;
  if cardinality(matches) = 1 then select * into item from public.products where id = matches[1]; end if;
  if p_action = 'get' then
    return jsonb_build_object('status','found','item',jsonb_build_object(
      'id', item.id, 'updated_at', item.updated_at, 'published', item.published,
      'image_paths', case when cardinality(item.image_paths) > 0 then item.image_paths
        when item.image_path <> '' then array[item.image_path] else array[]::text[] end,
      'public_image_paths', item.public_image_paths, 'name_hi', item.name_hi, 'name_en', item.name_en,
      'name_ur', item.name_ur, 'stock_qty', item.stock_qty, 'is_new', item.is_new, 'is_featured', item.is_featured,
      'hsn', item.hsn
    ));
  end if;
  if not public.kgn_can_add_whatsapp_catalog_product(p_phone) then
    return jsonb_build_object('status', 'locked');
  end if;

  if p_action = 'stock' then
    if p_data->>'action' is distinct from 'opening' then
      return jsonb_build_object('status','stock_rejected');
    end if;
    -- This service-only wrapper uses the existing audited app action and its authorizing admin.
    -- Restore both JWT settings immediately. No identity is accepted from the WhatsApp message.
    previous_sub := current_setting('request.jwt.claim.sub', true);
    previous_claims := current_setting('request.jwt.claims', true);
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
    balance := public.kgn_stock_action(item.id, p_data->>'action', (p_data->>'quantity')::integer, p_data->>'note');
    perform set_config('request.jwt.claim.sub', coalesce(previous_sub,''), true);
    perform set_config('request.jwt.claims', coalesce(previous_claims,''), true);
    return jsonb_build_object('status','stock_saved', 'balance', balance);
  end if;

  if p_action = 'photos' then
    if item.updated_at is distinct from (p_data->>'expected')::timestamptz then
      return jsonb_build_object('status', 'stale');
    end if;
    select array(select jsonb_array_elements_text(p_data->'original')) into catalog_photos;
    select array(select jsonb_array_elements_text(p_data->'public')) into public_photos;
  elsif p_action = 'new' then
    select array(select jsonb_array_elements_text(p_data->'original')) into catalog_photos;
    public_photos := array[]::text[];
  end if;

  if p_action in ('new', 'photos') then
    if cardinality(catalog_photos) > 4 or cardinality(public_photos) > 4 then
      return jsonb_build_object('status', 'invalid');
    end if;
    if item.published and cardinality(catalog_photos) = 0 then
      return jsonb_build_object('status', 'photo_required');
    end if;
    if exists (
      select 1 from unnest(catalog_photos) as paths(path)
      where not path = any(coalesce(item.image_paths,array[]::text[])) and path is distinct from item.image_path
        and not exists (select 1 from storage.objects where name = path and bucket_id = 'product-photos')
    ) or exists (
      select 1 from unnest(public_photos) as paths(path)
      where not path = any(coalesce(item.public_image_paths,array[]::text[]))
        and not exists (select 1 from storage.objects where name = path and bucket_id = 'public-catalogue')
    ) then
      return jsonb_build_object('status', 'photo_required');
    end if;
  end if;
  if p_action = 'photos' then
    update public.products set image_path = coalesce(catalog_photos[1],''), image_paths = catalog_photos,
      public_image_paths = public_photos, updated_at = clock_timestamp() where id = item.id;
    return jsonb_build_object('status','photos_saved');
  end if;

  -- Optional explicit product classification. Old 13-field edits omit this key.
  -- A named heading preserves an existing more precise code in that heading.
  chosen_hsn := item.hsn;
  if p_data ? 'hsn' then
    if jsonb_typeof(p_data->'hsn') is distinct from 'string' then
      return jsonb_build_object('status','invalid');
    end if;
    chosen_hsn := btrim(p_data->>'hsn');
    if chosen_hsn !~ '^[0-9]{4}([0-9]{2}){0,2}$' then
      return jsonb_build_object('status','invalid');
    end if;
  end if;
  if p_data ? 'hsn_preset' then
    if p_data->'hsn_preset' is distinct from 'true'::jsonb or not (p_data ? 'hsn')
        or chosen_hsn !~ '^[0-9]{4}$' then
      return jsonb_build_object('status','invalid');
    end if;
    if item.hsn ~ '^[0-9]{6}([0-9]{2})?$' and left(item.hsn,4) = chosen_hsn then
      chosen_hsn := item.hsn;
    end if;
  end if;

  select array(select jsonb_array_elements_text(p_data->'size_options')) into price_sizes;
  select array(select jsonb_array_elements_text(p_data->'pack_options')::integer) into bundles;
  if cardinality(price_sizes) < 1 or cardinality(bundles) < 1 then
    return jsonb_build_object('status','invalid');
  end if;
  if p_action = 'new' then
    insert into public.products (sku, category, name_hi, name_en, name_ur, desc_hi, desc_en, desc_ur,
      unit, rate, moq, size_options, pack_options, size_rates, size_original_rates, is_new, is_featured,
      image_path, image_paths, public_image_paths, published, hsn)
    values (p_sku,p_data->>'category',p_data->>'name_hi',p_data->>'name_en',p_data->>'name_ur',
      p_data->>'desc_hi',p_data->>'desc_en',p_data->>'desc_ur',p_data->>'unit',(p_data->>'rate')::numeric,
      (select min(pack) from unnest(bundles) as pack),price_sizes,bundles,p_data->'size_rates',p_data->'size_original_rates',
      (p_data->>'is_new')::boolean,(p_data->>'is_featured')::boolean,coalesce(catalog_photos[1],''),
      catalog_photos,public_photos,false,chosen_hsn);
    return jsonb_build_object('status','draft_saved');
  end if;

  update public.products set category = p_data->>'category', name_hi = p_data->>'name_hi',
    name_en = p_data->>'name_en', name_ur = p_data->>'name_ur', desc_hi = p_data->>'desc_hi',
    desc_en = p_data->>'desc_en', desc_ur = p_data->>'desc_ur', unit = p_data->>'unit',
    rate = (p_data->>'rate')::numeric, sale_rate = null, moq = (select min(pack) from unnest(bundles) as pack),
    size_options = price_sizes, pack_options = bundles, size_rates = p_data->'size_rates',
    size_original_rates = p_data->'size_original_rates', is_new = (p_data->>'is_new')::boolean,
    is_featured = (p_data->>'is_featured')::boolean, hsn = chosen_hsn,
    updated_at = clock_timestamp() where id = item.id;
  return jsonb_build_object('status','edited');
end;
$function$;


CREATE OR REPLACE FUNCTION public.kgn_apply_whatsapp_catalog_visibility(p_phone text, p_sku text, p_published boolean)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  if p_published and (item.hsn is null or item.hsn !~ '^[0-9]{4}([0-9]{2}){0,2}$') then
    return 'hsn_required';
  end if;
  update public.products
    set published = p_published, updated_at = statement_timestamp()
    where id = item.id and published is distinct from p_published;
  return case when p_published then 'listed' else 'hidden' end;
end
$function$;


CREATE TABLE public.fixture_queue_calls(order_id uuid,verified boolean);

CREATE FUNCTION private.kgn_queue_app_whatsapp(p_order uuid,p_verified boolean) RETURNS void LANGUAGE sql AS $$INSERT INTO public.fixture_queue_calls VALUES(p_order,p_verified)$$;

CREATE OR REPLACE FUNCTION private.kgn_prevent_bill_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin raise exception 'Issued bill evidence is immutable; use a reviewed correction process'; end;
$function$;


CREATE OR REPLACE FUNCTION private.kgn_auto_bill_order_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name='kgn_order_events' then perform private.kgn_maybe_issue_composition_bill(new.order_id);
  else perform private.kgn_maybe_issue_composition_bill(new.id);
  end if;
  return null;
end;
$function$;


CREATE OR REPLACE FUNCTION private.kgn_whatsapp_on_payment_verified()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform private.kgn_queue_app_whatsapp(new.order_id, true);
  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION private.kgn_stamp_order_closure()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if new.status='delivered' and old.status is distinct from 'delivered' then new.delivered_at:=now(); end if;
 if new.status in ('delivered','cancelled') and old.status is distinct from new.status then new.closed_at:=now(); end if;
 return new;
end $function$;


CREATE OR REPLACE FUNCTION private.kgn_snapshot_order_hsn()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Do not introduce unrelated shape restrictions on legacy/service writers.
  if jsonb_typeof(new.items) is distinct from 'array' then
    return new;
  end if;

  select coalesce(jsonb_agg(
    case when jsonb_typeof(line.item) = 'object' then
      (line.item - 'hsn') || case when product.hsn is not null
        then jsonb_build_object('hsn', product.hsn)
        else '{}'::jsonb
      end
    else line.item end
    order by line.position
  ), '[]'::jsonb)
  into new.items
  from jsonb_array_elements(new.items) with ordinality as line(item, position)
  left join public.products as product on product.id = case
    when line.item->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (line.item->>'id')::uuid
    else null
  end;

  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION private.kgn_require_published_product_hsn()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  require_hsn boolean;
begin
  new.hsn := nullif(btrim(new.hsn), '');
  if tg_op = 'INSERT' then
    require_hsn := new.published is true;
  else
    require_hsn := new.published is true and
      (old.published is distinct from true or new.hsn is distinct from old.hsn);
  end if;
  if require_hsn and (new.hsn is null or new.hsn !~ '^[0-9]{4}([0-9]{2}){0,2}$') then
    raise exception 'A valid product HSN is required before publication'
      using errcode = '23514', constraint = 'kgn_published_product_hsn';
  end if;
  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION public.kgn_validate_catalog_v34()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare path text; k text; v jsonb; selling numeric;
begin
 if cardinality(new.image_paths)>4 then raise exception 'Maximum 4 catalogue photos'; end if;
 foreach path in array new.image_paths loop
  if path is null or path !~ '^products/[0-9a-f-]{36}\.jpg$' then raise exception 'Invalid catalogue image path'; end if;
 end loop;
 if cardinality(new.image_paths)<>(select count(distinct x) from unnest(new.image_paths) x) then raise exception 'Duplicate catalogue photo'; end if;
 if cardinality(new.image_paths)>0 then new.image_path:=new.image_paths[1]; end if;
 if jsonb_typeof(new.size_original_rates)<>'object' then raise exception 'Invalid original prices'; end if;
 for k,v in select * from jsonb_each(new.size_original_rates) loop
  if jsonb_typeof(v)<>'number' or not (new.size_rates ? k) or not (k=any(new.size_options)) then raise exception 'Original price requires an available size and selling price'; end if;
  selling:=(new.size_rates->>k)::numeric;
  if selling<=0 or (v::text)::numeric<selling or (v::text)::numeric>99999999 or round((v::text)::numeric,2)<>(v::text)::numeric then raise exception 'Original price must be at least selling price, with up to 2 decimals'; end if;
 end loop;
 return new;
end $function$;


CREATE TRIGGER kgn_bill_payment_evidence_immutable BEFORE DELETE OR UPDATE ON private.kgn_bill_payment_evidence FOR EACH ROW EXECUTE FUNCTION private.kgn_prevent_bill_mutation();

CREATE TRIGGER kgn_bill_signer_assets_immutable BEFORE DELETE OR UPDATE ON private.kgn_bill_signer_assets FOR EACH ROW EXECUTE FUNCTION private.kgn_prevent_bill_mutation();

CREATE TRIGGER kgn_issued_bill_immutable BEFORE DELETE OR UPDATE ON private.kgn_issued_composition_bills FOR EACH ROW EXECUTE FUNCTION private.kgn_prevent_bill_mutation();

CREATE CONSTRAINT TRIGGER kgn_auto_bill_on_payment_event AFTER INSERT ON public.kgn_order_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((new.status = 'payment_verified'::text)) EXECUTE FUNCTION private.kgn_auto_bill_order_change();

CREATE TRIGGER kgn_whatsapp_on_payment_verified AFTER INSERT ON public.kgn_order_events FOR EACH ROW WHEN ((new.status = 'payment_verified'::text)) EXECUTE FUNCTION private.kgn_whatsapp_on_payment_verified();

CREATE CONSTRAINT TRIGGER kgn_auto_bill_on_order AFTER INSERT OR UPDATE ON public.kgn_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION private.kgn_auto_bill_order_change();

CREATE TRIGGER kgn_order_closure BEFORE UPDATE OF status ON public.kgn_orders FOR EACH ROW EXECUTE FUNCTION private.kgn_stamp_order_closure();

CREATE TRIGGER kgn_order_hsn_snapshot BEFORE INSERT ON public.kgn_orders FOR EACH ROW EXECUTE FUNCTION private.kgn_snapshot_order_hsn();

CREATE TRIGGER kgn_product_publish_hsn BEFORE INSERT OR UPDATE OF published, hsn ON public.products FOR EACH ROW EXECUTE FUNCTION private.kgn_require_published_product_hsn();

CREATE TRIGGER kgn_validate_catalog_v34 BEFORE INSERT OR UPDATE OF image_paths, size_original_rates, size_rates, size_options ON public.products FOR EACH ROW EXECUTE FUNCTION kgn_validate_catalog_v34();

CREATE POLICY "kgn_catalog_access_delete" ON private."kgn_whatsapp_catalog_access" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "kgn_catalog_access_insert" ON private."kgn_whatsapp_catalog_access" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_kgn_admin() AS is_kgn_admin) AND (expires_at <= (statement_timestamp() + '00:15:00'::interval))));

CREATE POLICY "kgn_catalog_access_select" ON private."kgn_whatsapp_catalog_access" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "kgn_catalog_access_update" ON private."kgn_whatsapp_catalog_access" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_kgn_admin() AS is_kgn_admin) AND (expires_at <= (statement_timestamp() + '00:15:00'::interval))));

CREATE POLICY "kgn_admin_self_read" ON public."admin_users" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "kgn_inventory_admin_read" ON public."inventory_movements" AS PERMISSIVE FOR SELECT TO "authenticated" USING (( SELECT private.is_kgn_admin() AS is_kgn_admin));

CREATE POLICY "kgn_events_admin_read" ON public."kgn_order_events" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM admin_users
  WHERE (admin_users.user_id = ( SELECT auth.uid() AS uid)))));

CREATE POLICY "kgn_order_retention_owner" ON public."kgn_orders" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (( SELECT private.is_kgn_admin() AS is_kgn_admin)) WITH CHECK (( SELECT private.is_kgn_admin() AS is_kgn_admin));

CREATE POLICY "kgn_orders_admin_read" ON public."kgn_orders" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM admin_users
  WHERE (admin_users.user_id = ( SELECT auth.uid() AS uid)))));

CREATE POLICY "retailer_owner_review" ON public."kgn_retailers" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (( SELECT private.is_kgn_admin() AS is_kgn_admin)) WITH CHECK (( SELECT private.is_kgn_admin() AS is_kgn_admin));

CREATE POLICY "retailer_self_read" ON public."kgn_retailers" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.is_kgn_admin() AS is_kgn_admin)));

CREATE POLICY "kgn_approved_catalog_read" ON public."products" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((published AND ( SELECT private.kgn_retailer_allowed() AS kgn_retailer_allowed)));

CREATE POLICY "kgn_price_access_boundary" ON public."products" AS RESTRICTIVE FOR SELECT TO "anon","authenticated" USING (( SELECT private.kgn_catalog_access() AS kgn_catalog_access));

CREATE POLICY "kgn_product_admin_delete" ON public."products" AS PERMISSIVE FOR DELETE TO "authenticated" USING (( SELECT private.is_kgn_admin() AS is_kgn_admin));

CREATE POLICY "kgn_product_admin_insert" ON public."products" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (( SELECT private.is_kgn_admin() AS is_kgn_admin));

CREATE POLICY "kgn_product_admin_read" ON public."products" AS PERMISSIVE FOR SELECT TO "authenticated" USING (( SELECT private.is_kgn_admin() AS is_kgn_admin));

CREATE POLICY "kgn_product_admin_update" ON public."products" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (( SELECT private.is_kgn_admin() AS is_kgn_admin)) WITH CHECK (( SELECT private.is_kgn_admin() AS is_kgn_admin));

CREATE POLICY "kgn_product_public_read" ON public."products" AS PERMISSIVE FOR SELECT TO "anon","authenticated" USING ((published = true));

GRANT USAGE ON SCHEMA auth,private,storage TO anon,authenticated,service_role;

GRANT SELECT ON public.admin_users,public.products,public.kgn_retailers,public.kgn_orders,public.kgn_order_events,public.inventory_movements TO authenticated;

GRANT SELECT ON public.products TO anon;

GRANT INSERT,UPDATE,DELETE ON public.products TO authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA public,private,storage TO service_role;

GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON FUNCTION private.is_kgn_admin() FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION private.is_kgn_admin() TO authenticated;

REVOKE ALL ON FUNCTION private.kgn_capture_bill_payment(uuid) FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON FUNCTION private.kgn_maybe_issue_composition_bill(uuid) FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON FUNCTION private.kgn_retailer_allowed() FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION private.kgn_retailer_allowed() TO authenticated;

REVOKE ALL ON FUNCTION public.kgn_apply_whatsapp_catalog_visibility(text, text, boolean) FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.kgn_apply_whatsapp_catalog_visibility(text, text, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.kgn_can_add_whatsapp_catalog_product(text) FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.kgn_can_add_whatsapp_catalog_product(text) TO service_role;

REVOKE ALL ON FUNCTION public.kgn_manage_order(uuid, text, bigint, text, text, text) FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.kgn_manage_order(uuid, text, bigint, text, text, text) TO authenticated;

GRANT EXECUTE ON FUNCTION public.kgn_manage_order(uuid, text, bigint, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.kgn_stock_action(uuid, text, integer, text) FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.kgn_stock_action(uuid, text, integer, text) TO authenticated;

GRANT EXECUTE ON FUNCTION public.kgn_stock_action(uuid, text, integer, text) TO service_role;

REVOKE ALL ON FUNCTION public.kgn_whatsapp_catalog_draft(text, text, text, jsonb) FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.kgn_whatsapp_catalog_draft(text, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION private.kgn_catalog_access() FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION private.kgn_catalog_access() TO anon;

GRANT EXECUTE ON FUNCTION private.kgn_catalog_access() TO authenticated;
