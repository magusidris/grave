-- Pusara R1 schema. PostgreSQL 18 (uuidv7 built-in).
-- Uang disimpan sebagai bigint rupiah tanpa desimal; waktu memakai timestamptz UTC.

CREATE TABLE degrees (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE identity_types (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE relationships (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE banks (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  short_name text NOT NULL
);

CREATE TABLE payment_methods (
  id bigserial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE provinces (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE cities (
  id integer PRIMARY KEY,
  province_id integer NOT NULL REFERENCES provinces(id),
  name text NOT NULL
);

CREATE TABLE districts (
  id integer PRIMARY KEY,
  city_id integer NOT NULL REFERENCES cities(id),
  name text NOT NULL
);

CREATE TABLE sites (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  code varchar(8) NOT NULL UNIQUE,
  name text NOT NULL,
  address text NOT NULL DEFAULT '',
  phone text,
  email text,
  website text,
  description text,
  timezone text NOT NULL DEFAULT 'Asia/Makassar',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sites_code_format CHECK (code ~ '^[A-Z0-9]{3,8}$')
);

CREATE TABLE site_bank_accounts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  bank_id bigint NOT NULL REFERENCES banks(id),
  account_number text NOT NULL,
  account_holder text NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX site_bank_accounts_one_primary ON site_bank_accounts(site_id) WHERE is_primary;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id),
  name text NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('developer', 'owner', 'manager', 'finance')),
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX users_email_lower_uq ON users(lower(email));

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id),
  code text NOT NULL UNIQUE,
  full_name text NOT NULL,
  degree_id bigint REFERENCES degrees(id),
  identity_type_id bigint REFERENCES identity_types(id),
  identity_number text,
  phone text NOT NULL,
  email text,
  address text,
  province_id integer REFERENCES provinces(id),
  city_id integer REFERENCES cities(id),
  district_id integer REFERENCES districts(id),
  notes text,
  archived_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX customers_identity_uq ON customers(site_id, lower(identity_number)) WHERE identity_number IS NOT NULL;
CREATE INDEX customers_site_idx ON customers(site_id, archived_at);

CREATE TABLE emergency_contacts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  relationship_id bigint REFERENCES relationships(id),
  name text NOT NULL,
  phone text NOT NULL,
  email text,
  address text,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE clusters (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id),
  code varchar(4) NOT NULL,
  name text NOT NULL,
  description text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT clusters_code_format CHECK (code ~ '^[A-Z]{2,4}$'),
  UNIQUE (site_id, code),
  UNIQUE (site_id, name)
);

CREATE TABLE blocks (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  cluster_id uuid NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
  name varchar(2) NOT NULL,
  capacity integer NOT NULL DEFAULT 40 CHECK (capacity BETWEEN 1 AND 500),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blocks_name_format CHECK (name ~ '^[A-Z0-9]{1,2}$'),
  UNIQUE (cluster_id, name)
);

CREATE TABLE plot_types (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id),
  name text NOT NULL,
  width_cm integer NOT NULL CHECK (width_cm > 0),
  height_cm integer NOT NULL CHECK (height_cm > 0),
  price bigint NOT NULL CHECK (price > 0),
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, name)
);

CREATE TABLE plots (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id),
  block_id uuid NOT NULL REFERENCES blocks(id),
  plot_type_id uuid NOT NULL REFERENCES plot_types(id),
  code text NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'sold', 'blocked')),
  block_reason text,
  blocked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, code),
  UNIQUE (block_id, sequence)
);

CREATE INDEX plots_site_status_idx ON plots(site_id, status);
CREATE INDEX plots_block_idx ON plots(block_id);
CREATE INDEX plots_type_idx ON plots(plot_type_id);

CREATE TABLE booking_requests (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  phone text NOT NULL,
  email text,
  plot_id uuid REFERENCES plots(id),
  message text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed', 'converted')),
  converted_order_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX booking_requests_site_status_idx ON booking_requests(site_id, status, created_at DESC);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id),
  code text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES customers(id),
  plot_id uuid NOT NULL REFERENCES plots(id),
  plot_type_id uuid NOT NULL REFERENCES plot_types(id),
  plot_type_name text NOT NULL,
  unit_price bigint NOT NULL CHECK (unit_price >= 0),
  admin_fee bigint NOT NULL DEFAULT 0 CHECK (admin_fee >= 0),
  total_amount bigint NOT NULL CHECK (total_amount > 0),
  scheme text NOT NULL CHECK (scheme IN ('full', 'installment')),
  status text NOT NULL DEFAULT 'booking' CHECK (status IN ('booking', 'active', 'completed', 'cancelled', 'expired')),
  expires_at timestamptz,
  notes text,
  idempotency_key text,
  idempotency_hash text,
  request_id uuid REFERENCES booking_requests(id),
  created_by uuid REFERENCES users(id),
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orders_total_matches CHECK (total_amount = unit_price + admin_fee)
);

CREATE UNIQUE INDEX orders_one_active_per_plot ON orders(plot_id) WHERE status IN ('booking', 'active', 'completed');
CREATE UNIQUE INDEX orders_idempotency_uq ON orders(site_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX orders_site_status_idx ON orders(site_id, status, created_at DESC);
CREATE INDEX orders_customer_idx ON orders(customer_id);
CREATE INDEX orders_plot_idx ON orders(plot_id);

ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_converted_order_fk FOREIGN KEY (converted_order_id) REFERENCES orders(id);

CREATE TABLE payment_agreements (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  total_amount bigint NOT NULL CHECK (total_amount > 0),
  down_payment bigint NOT NULL CHECK (down_payment > 0),
  tenor integer NOT NULL CHECK (tenor BETWEEN 1 AND 36),
  installment_amount bigint NOT NULL CHECK (installment_amount > 0),
  final_installment_amount bigint NOT NULL CHECK (final_installment_amount > 0),
  order_date date NOT NULL,
  last_payment_date date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'overdue', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agreements_sum_matches CHECK (
    down_payment + installment_amount * (tenor - 1) + final_installment_amount = total_amount
  )
);

CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id),
  order_id uuid NOT NULL REFERENCES orders(id),
  code text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('full', 'down_payment', 'installment')),
  installment_no integer CHECK (installment_no IS NULL OR installment_no > 0),
  total_amount bigint NOT NULL CHECK (total_amount > 0),
  paid_amount bigint NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'partially_paid', 'paid', 'overdue', 'void')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoices_paid_not_over CHECK (paid_amount <= total_amount),
  CONSTRAINT invoices_void_has_no_paid CHECK (status <> 'void' OR paid_amount = 0)
);

CREATE UNIQUE INDEX invoices_order_kind_uq ON invoices(order_id, kind) WHERE kind IN ('full', 'down_payment');
CREATE UNIQUE INDEX invoices_order_installment_uq ON invoices(order_id, installment_no) WHERE kind = 'installment';
CREATE INDEX invoices_site_status_idx ON invoices(site_id, status, due_date);
CREATE INDEX invoices_order_idx ON invoices(order_id);
CREATE INDEX invoices_due_idx ON invoices(due_date);

CREATE TABLE installment_schedules (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  agreement_id uuid NOT NULL REFERENCES payment_agreements(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL UNIQUE REFERENCES invoices(id),
  installment_no integer NOT NULL CHECK (installment_no > 0),
  due_date date NOT NULL,
  amount_due bigint NOT NULL CHECK (amount_due > 0),
  amount_paid bigint NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'overdue', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agreement_id, installment_no)
);

CREATE INDEX installment_schedules_agreement_idx ON installment_schedules(agreement_id, installment_no);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  site_id uuid NOT NULL REFERENCES sites(id),
  invoice_id uuid NOT NULL REFERENCES invoices(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  code text NOT NULL UNIQUE,
  amount bigint NOT NULL CHECK (amount > 0),
  paid_at date NOT NULL,
  payment_method_id bigint NOT NULL REFERENCES payment_methods(id),
  reference text,
  notes text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'voided')),
  idempotency_key text,
  idempotency_hash text,
  recorded_by uuid NOT NULL REFERENCES users(id),
  confirmed_by uuid REFERENCES users(id),
  confirmed_at timestamptz,
  rejected_by uuid REFERENCES users(id),
  rejected_at timestamptz,
  reject_reason text,
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX payments_idempotency_uq ON payments(site_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX payments_invoice_idx ON payments(invoice_id, status);
CREATE INDEX payments_site_status_idx ON payments(site_id, status, paid_at DESC);
CREATE INDEX payments_paid_at_idx ON payments(paid_at);

CREATE TABLE burials (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  plot_id uuid NOT NULL UNIQUE REFERENCES plots(id),
  order_id uuid NOT NULL REFERENCES orders(id),
  deceased_name text NOT NULL,
  deceased_nik text,
  birth_date date,
  death_date date NOT NULL,
  burial_date date NOT NULL,
  notes text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT burials_date_order CHECK (death_date <= burial_date)
);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  site_id uuid REFERENCES sites(id),
  actor_id uuid REFERENCES users(id),
  actor_name text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  summary text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_logs_site_idx ON audit_logs(site_id, created_at DESC);
CREATE INDEX audit_logs_entity_idx ON audit_logs(entity_type, entity_id);

CREATE TABLE code_sequences (
  key text PRIMARY KEY,
  value bigint NOT NULL DEFAULT 0
);

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'sites', 'site_bank_accounts', 'users', 'customers', 'clusters', 'blocks',
    'plot_types', 'plots', 'booking_requests', 'orders', 'payment_agreements',
    'invoices', 'installment_schedules', 'payments'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
END;
$$;
