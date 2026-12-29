BEGIN;
CREATE TABLE public.rpv_control_keycrm_orders (
 order_no text PRIMARY KEY CHECK(order_no ~ '^[0-9]{1,18}$'),
 source_at timestamptz NOT NULL, created_on date NOT NULL, kind text NOT NULL CHECK(kind IN ('active','closed','cancelled','other')),
 status text NOT NULL, client text NOT NULL, address text, manager_comment text, manager text,
 amount numeric, paid_crm numeric, expenses_crm numeric, margin_crm numeric, currency text, data jsonb NOT NULL,
 imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.rpv_control_keycrm_journal (
 source_key text PRIMARY KEY, order_no text NOT NULL REFERENCES public.rpv_control_keycrm_orders(order_no),
 label text NOT NULL, typ text NOT NULL, status text NOT NULL, amount numeric NOT NULL, corrected boolean NOT NULL,
 imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.rpv_control_contractor_ledger (
 ledger_id text PRIMARY KEY, payee text NOT NULL, payer text NOT NULL, object_label text NOT NULL, liability_date date,
 as_of date NOT NULL, opening numeric NOT NULL, balance numeric NOT NULL, reported_balance numeric, status text NOT NULL,
 source_ref text NOT NULL, source_updated_at timestamptz, imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.rpv_control_contractor_payments (
 request_id uuid PRIMARY KEY, ledger_id text NOT NULL REFERENCES public.rpv_control_contractor_ledger(ledger_id),
 payment_date date NOT NULL, amount numeric NOT NULL CHECK(amount>0), source_ref text NOT NULL, imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.rpv_control_ai_obligations (
 source_id bigint PRIMARY KEY, order_no text REFERENCES public.rpv_control_keycrm_orders(order_no), data jsonb NOT NULL,
 imported_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.rpv_control_contractor_order_links (
 ledger_id text NOT NULL REFERENCES public.rpv_control_contractor_ledger(ledger_id), order_no text NOT NULL REFERENCES public.rpv_control_keycrm_orders(order_no),
 evidence text NOT NULL, linked_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(ledger_id,order_no)
);
CREATE TABLE public.rpv_control_contractor_visits (
 order_no text NOT NULL REFERENCES public.rpv_control_keycrm_orders(order_no), supplier_phone text NOT NULL, evidence text,
 site_id uuid, buyer text, period_date date, status text, PRIMARY KEY(order_no,supplier_phone)
);
CREATE TABLE public.rpv_control_sync_meta (source text PRIMARY KEY, source_at timestamptz NOT NULL, row_count integer NOT NULL, imported_at timestamptz NOT NULL DEFAULT now(), note text);
DO $$DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['rpv_control_keycrm_orders','rpv_control_keycrm_journal','rpv_control_contractor_ledger','rpv_control_contractor_payments','rpv_control_ai_obligations','rpv_control_contractor_order_links','rpv_control_contractor_visits','rpv_control_sync_meta'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
 EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
 EXECUTE format('GRANT SELECT,INSERT,UPDATE ON public.%I TO service_role',t);
 EXECUTE format('CREATE POLICY owner_read ON public.%I FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id=(SELECT auth.uid()) AND a.role=''owner'' AND a.is_active))',t);
 END LOOP;END$$;
COMMIT;

-- Owner-only confirmed linkage
ALTER TABLE public.rpv_control_contractor_order_links ADD CONSTRAINT rpv_control_one_order_per_ledger UNIQUE(ledger_id);
ALTER TABLE public.rpv_control_contractor_order_links ADD CONSTRAINT rpv_control_link_evidence_length CHECK(length(trim(evidence)) BETWEEN 5 AND 300);
GRANT INSERT,DELETE ON public.rpv_control_contractor_order_links TO authenticated;
CREATE POLICY owner_link_insert ON public.rpv_control_contractor_order_links FOR INSERT TO authenticated WITH CHECK (EXISTS(SELECT 1 FROM public.admin_users a WHERE a.user_id=(SELECT auth.uid()) AND a.role='owner' AND a.is_active));
CREATE POLICY owner_link_delete ON public.rpv_control_contractor_order_links FOR DELETE TO authenticated USING (EXISTS(SELECT 1 FROM public.admin_users a WHERE a.user_id=(SELECT auth.uid()) AND a.role='owner' AND a.is_active));

-- Preserve address provenance; the CRM archive is a different source from the live address field.
ALTER TABLE public.rpv_control_keycrm_orders ADD COLUMN address_source text;
