-- EnterpriseX schema. Money is stored as integer paise (bigint). Journal, stock ledger, audit log are append-only.
CREATE TABLE organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, currency text NOT NULL DEFAULT 'INR', match_tolerance_bps int NOT NULL DEFAULT 200);
CREATE TABLE warehouses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, code text NOT NULL, name text NOT NULL, UNIQUE (org_id, code));
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations,
  email text NOT NULL UNIQUE, name text NOT NULL, password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('procurement','warehouse','sales','finance','manager','admin')),
  department text, warehouse_id uuid REFERENCES warehouses,
  approval_limit bigint NOT NULL DEFAULT 0 CHECK (approval_limit >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')), token_version int NOT NULL DEFAULT 0);
CREATE TABLE refresh_tokens (token_hash text PRIMARY KEY, family uuid NOT NULL, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE TABLE counters (org_id uuid NOT NULL, key text NOT NULL, n int NOT NULL DEFAULT 0, PRIMARY KEY (org_id, key));

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, code text NOT NULL, name text NOT NULL,
  type text NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense')), active boolean NOT NULL DEFAULT true, UNIQUE (org_id, code));
CREATE TABLE fiscal_periods (org_id uuid NOT NULL REFERENCES organizations, period text NOT NULL CHECK (period ~ '^\d{4}-\d{2}$'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')), closed_by uuid, closed_at timestamptz, PRIMARY KEY (org_id, period));
CREATE TABLE journal_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, entry_no text NOT NULL,
  entry_date date NOT NULL, period text NOT NULL, memo text NOT NULL, source_key text NOT NULL, reversal_of uuid REFERENCES journal_entries,
  created_by uuid REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (org_id, entry_no), UNIQUE (org_id, source_key));
CREATE TABLE journal_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entry_id uuid NOT NULL REFERENCES journal_entries, account_id uuid NOT NULL REFERENCES accounts,
  debit bigint NOT NULL DEFAULT 0 CHECK (debit >= 0), credit bigint NOT NULL DEFAULT 0 CHECK (credit >= 0), memo text,
  CHECK ((debit = 0) <> (credit = 0)));
CREATE INDEX ON journal_lines (entry_id); CREATE INDEX ON journal_lines (account_id);
CREATE INDEX ON journal_entries (org_id, period);

CREATE TABLE vendors (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, code text NOT NULL, name text NOT NULL, email text, terms_days int NOT NULL DEFAULT 30 CHECK (terms_days BETWEEN 0 AND 365), active boolean NOT NULL DEFAULT true, UNIQUE (org_id, code));
CREATE TABLE customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, code text NOT NULL, name text NOT NULL, email text, credit_limit bigint NOT NULL DEFAULT 0 CHECK (credit_limit >= 0), terms_days int NOT NULL DEFAULT 30, active boolean NOT NULL DEFAULT true, UNIQUE (org_id, code));
CREATE TABLE items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, sku text NOT NULL, name text NOT NULL, uom text NOT NULL DEFAULT 'pcs',
  sale_price bigint NOT NULL CHECK (sale_price >= 0), tax_bps int NOT NULL DEFAULT 1800 CHECK (tax_bps BETWEEN 0 AND 5000), reorder_level int NOT NULL DEFAULT 0, reorder_qty int NOT NULL DEFAULT 0, active boolean NOT NULL DEFAULT true, UNIQUE (org_id, sku));

CREATE TABLE purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, po_no text NOT NULL, vendor_id uuid NOT NULL REFERENCES vendors,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','rejected','partially_received','received','billed','cancelled')),
  subtotal bigint NOT NULL, tax bigint NOT NULL, total bigint NOT NULL, requested_by uuid NOT NULL REFERENCES users, approved_by uuid REFERENCES users, approved_at timestamptz,
  via_ai boolean NOT NULL DEFAULT false, notes text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (org_id, po_no));
CREATE TABLE po_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), po_id uuid NOT NULL REFERENCES purchase_orders ON DELETE CASCADE, item_id uuid NOT NULL REFERENCES items,
  qty int NOT NULL CHECK (qty > 0), unit_cost bigint NOT NULL CHECK (unit_cost >= 0), tax_bps int NOT NULL, tax bigint NOT NULL,
  received_qty int NOT NULL DEFAULT 0, billed_qty int NOT NULL DEFAULT 0,
  CHECK (received_qty BETWEEN 0 AND qty), CHECK (billed_qty BETWEEN 0 AND received_qty));
CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, entity_type text NOT NULL, entity_id uuid NOT NULL, entity_ref text NOT NULL,
  amount bigint NOT NULL, requested_by uuid NOT NULL REFERENCES users, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by uuid REFERENCES users, decided_at timestamptz, comment text, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX one_pending_approval ON approvals (entity_type, entity_id) WHERE status = 'pending';

CREATE TABLE stock_levels (org_id uuid NOT NULL, item_id uuid NOT NULL REFERENCES items, warehouse_id uuid NOT NULL REFERENCES warehouses,
  qty int NOT NULL DEFAULT 0 CHECK (qty >= 0), value bigint NOT NULL DEFAULT 0 CHECK (value >= 0), PRIMARY KEY (item_id, warehouse_id),
  CHECK (qty > 0 OR value = 0));
CREATE TABLE stock_ledger (
  id bigserial PRIMARY KEY, org_id uuid NOT NULL, item_id uuid NOT NULL REFERENCES items, warehouse_id uuid NOT NULL REFERENCES warehouses,
  qty_delta int NOT NULL CHECK (qty_delta <> 0), value_delta bigint NOT NULL, balance_qty int NOT NULL, balance_value bigint NOT NULL,
  source_key text NOT NULL, created_by uuid, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (source_key, item_id, warehouse_id));
CREATE INDEX ON stock_ledger (item_id, warehouse_id, id);

CREATE TABLE goods_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, grn_no text NOT NULL, po_id uuid NOT NULL REFERENCES purchase_orders,
  warehouse_id uuid NOT NULL REFERENCES warehouses, status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')), value bigint NOT NULL,
  idempotency_key text NOT NULL, received_by uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (org_id, grn_no), UNIQUE (org_id, idempotency_key));
CREATE TABLE grn_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), grn_id uuid NOT NULL REFERENCES goods_receipts ON DELETE CASCADE, po_line_id uuid NOT NULL REFERENCES po_lines, item_id uuid NOT NULL REFERENCES items, qty int NOT NULL CHECK (qty > 0), unit_cost bigint NOT NULL);

CREATE TABLE vendor_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, vendor_id uuid NOT NULL REFERENCES vendors, po_id uuid NOT NULL REFERENCES purchase_orders,
  bill_no text NOT NULL, bill_date date NOT NULL, due_date date NOT NULL, subtotal bigint NOT NULL, tax bigint NOT NULL, total bigint NOT NULL, price_variance bigint NOT NULL DEFAULT 0,
  paid bigint NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','paid','void')), created_by uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (paid BETWEEN 0 AND total),
  UNIQUE (org_id, vendor_id, bill_no));  -- a vendor invoice number can be posted only once
CREATE TABLE bill_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bill_id uuid NOT NULL REFERENCES vendor_bills ON DELETE CASCADE, po_line_id uuid NOT NULL REFERENCES po_lines, qty int NOT NULL CHECK (qty > 0), unit_cost bigint NOT NULL, tax bigint NOT NULL);

CREATE TABLE sales_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, so_no text NOT NULL, customer_id uuid NOT NULL REFERENCES customers, warehouse_id uuid NOT NULL REFERENCES warehouses,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','partially_shipped','shipped','invoiced','cancelled')), subtotal bigint NOT NULL, tax bigint NOT NULL, total bigint NOT NULL,
  created_by uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (org_id, so_no));
CREATE TABLE so_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), so_id uuid NOT NULL REFERENCES sales_orders ON DELETE CASCADE, item_id uuid NOT NULL REFERENCES items, qty int NOT NULL CHECK (qty > 0),
  unit_price bigint NOT NULL CHECK (unit_price >= 0), tax_bps int NOT NULL, shipped_qty int NOT NULL DEFAULT 0, invoiced_qty int NOT NULL DEFAULT 0, ship_cost bigint NOT NULL DEFAULT 0,
  CHECK (shipped_qty BETWEEN 0 AND qty), CHECK (invoiced_qty BETWEEN 0 AND shipped_qty));
CREATE TABLE shipments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, ship_no text NOT NULL, so_id uuid NOT NULL REFERENCES sales_orders, warehouse_id uuid NOT NULL REFERENCES warehouses,
  cogs bigint NOT NULL, idempotency_key text NOT NULL, created_by uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (org_id, ship_no), UNIQUE (org_id, idempotency_key));
CREATE TABLE shipment_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shipment_id uuid NOT NULL REFERENCES shipments ON DELETE CASCADE, so_line_id uuid NOT NULL REFERENCES so_lines, item_id uuid NOT NULL REFERENCES items, qty int NOT NULL CHECK (qty > 0), cost bigint NOT NULL);
CREATE TABLE sales_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, inv_no text NOT NULL, so_id uuid NOT NULL REFERENCES sales_orders, customer_id uuid NOT NULL REFERENCES customers,
  invoice_date date NOT NULL, due_date date NOT NULL, subtotal bigint NOT NULL, tax bigint NOT NULL, total bigint NOT NULL, paid bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','paid')), idempotency_key text NOT NULL, created_by uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (paid BETWEEN 0 AND total), UNIQUE (org_id, inv_no), UNIQUE (org_id, idempotency_key));
CREATE TABLE sales_invoice_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES sales_invoices ON DELETE CASCADE, so_line_id uuid NOT NULL REFERENCES so_lines, qty int NOT NULL CHECK (qty > 0), unit_price bigint NOT NULL, tax bigint NOT NULL);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations, pay_no text NOT NULL, direction text NOT NULL CHECK (direction IN ('in','out')),
  bill_id uuid REFERENCES vendor_bills, invoice_id uuid REFERENCES sales_invoices, amount bigint NOT NULL CHECK (amount > 0), method text NOT NULL DEFAULT 'bank_transfer', reference text,
  idempotency_key text NOT NULL, created_by uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((direction = 'out' AND bill_id IS NOT NULL AND invoice_id IS NULL) OR (direction = 'in' AND invoice_id IS NOT NULL AND bill_id IS NULL)),
  UNIQUE (org_id, pay_no), UNIQUE (org_id, idempotency_key));

CREATE TABLE audit_log (id bigserial PRIMARY KEY, org_id uuid, actor_id uuid, action text NOT NULL, entity_type text, entity_id text, meta jsonb NOT NULL DEFAULT '{}', request_id text, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON audit_log (org_id, id DESC);
CREATE TABLE ai_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, user_id uuid NOT NULL, prompt_id text NOT NULL, intent text, provider text NOT NULL, ok boolean NOT NULL, source_count int NOT NULL DEFAULT 0,
  latency_ms int NOT NULL, error text, request_id text, created_at timestamptz NOT NULL DEFAULT now(), feedback text CHECK (feedback IN ('up','down')), correction text);

-- Data integrity enforced by the database itself, not only by application code.
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'append-only table %', TG_TABLE_NAME; END $$;
CREATE TRIGGER no_change BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER no_change BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER no_change BEFORE UPDATE OR DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER no_change BEFORE UPDATE OR DELETE ON stock_ledger FOR EACH ROW EXECUTE FUNCTION forbid_change();
-- A journal entry must balance when the transaction commits (deferred, so lines can be inserted one by one).
CREATE FUNCTION check_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d bigint; c bigint; BEGIN
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0) INTO d, c FROM journal_lines WHERE entry_id = NEW.entry_id;
  IF d <> c THEN RAISE EXCEPTION 'Journal entry is not balanced (debit %, credit %)', d, c USING ERRCODE = '23514'; END IF; RETURN NULL; END $$;
CREATE CONSTRAINT TRIGGER balanced AFTER INSERT ON journal_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_entry_balanced();
-- Posting into a closed period is refused at the database level too.
CREATE FUNCTION check_period_open() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF EXISTS (SELECT 1 FROM fiscal_periods WHERE org_id = NEW.org_id AND period = NEW.period AND status = 'closed') THEN RAISE EXCEPTION 'Period % is closed', NEW.period USING ERRCODE = '23514'; END IF; RETURN NEW; END $$;
CREATE TRIGGER period_open BEFORE INSERT ON journal_entries FOR EACH ROW EXECUTE FUNCTION check_period_open();
