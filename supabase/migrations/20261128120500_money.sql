-- =============================================================================
-- MONEY: featured-listing boosts (Razorpay), rent tracking via UPI + HRA
-- receipts, and move-in service lead requests.
--
-- Idempotent. All writes to these tables go through server functions using the
-- service role (supabaseAdmin) after explicit ownership checks; end users only
-- get SELECT on their own rows. Nestly never holds rent money: rent_payments is
-- a ledger of what tenants/landlords record, not a payment rail.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- payments: Razorpay orders for Nestly's own paid features.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('boost', 'service')),
  razorpay_order_id text NOT NULL UNIQUE,
  razorpay_payment_id text,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'paid', 'failed', 'refunded')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);
CREATE INDEX IF NOT EXISTS payments_user_idx ON public.payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payments_status_idx ON public.payments (status);
CREATE INDEX IF NOT EXISTS payments_payment_id_idx ON public.payments (razorpay_payment_id);

GRANT SELECT ON public.payments TO authenticated;
GRANT ALL ON public.payments TO service_role;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own payments" ON public.payments;
CREATE POLICY "Users view own payments" ON public.payments
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR private.has_role(auth.uid(), 'admin'::public.app_role));

-- -----------------------------------------------------------------------------
-- featured_boosts: one row per featured window on a listing.
-- source: 'paid' (Razorpay), 'referral' (inserted by the referral feature),
--         'admin' (staff-granted).
-- payment_id is UNIQUE so the checkout callback and the webhook can both try
-- to activate the same payment without creating two boosts.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.featured_boosts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('paid', 'referral', 'admin')),
  payment_id uuid UNIQUE REFERENCES public.payments(id) ON DELETE SET NULL,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS featured_boosts_listing_idx ON public.featured_boosts (listing_id, ends_at DESC);
CREATE INDEX IF NOT EXISTS featured_boosts_user_idx ON public.featured_boosts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS featured_boosts_ends_idx ON public.featured_boosts (ends_at);

GRANT SELECT ON public.featured_boosts TO authenticated;
GRANT ALL ON public.featured_boosts TO service_role;
ALTER TABLE public.featured_boosts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners view boosts on their listings" ON public.featured_boosts;
CREATE POLICY "Owners view boosts on their listings" ON public.featured_boosts
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.listings l WHERE l.id = featured_boosts.listing_id AND l.owner_id = auth.uid())
    OR private.has_role(auth.uid(), 'admin'::public.app_role)
  );

-- -----------------------------------------------------------------------------
-- tenancies: an owner ↔ tenant rental arrangement tracked on Nestly.
-- listing_id is TEXT (like conversations.listing_id) and optional, so
-- off-platform tenancies can be tracked too.
-- owner_pan is optional: employers usually ask for the landlord's PAN for HRA
-- only when annual rent exceeds ₹1,00,000.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tenancies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id text,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  tenant_name text NOT NULL CHECK (char_length(tenant_name) BETWEEN 1 AND 120),
  tenant_email text NOT NULL CHECK (char_length(tenant_email) BETWEEN 3 AND 254),
  landlord_name text NOT NULL CHECK (char_length(landlord_name) BETWEEN 1 AND 120),
  property_address text NOT NULL CHECK (char_length(property_address) BETWEEN 3 AND 400),
  rent integer NOT NULL CHECK (rent > 0 AND rent <= 10000000),
  due_day smallint NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  start_date date NOT NULL,
  end_date date,
  owner_upi_id text,
  owner_pan text CHECK (owner_pan IS NULL OR owner_pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  conversation_id uuid,
  invite_token text,
  invite_sent_at timestamptz,
  last_reminder_period text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS tenancies_owner_idx ON public.tenancies (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tenancies_tenant_idx ON public.tenancies (tenant_id);
CREATE INDEX IF NOT EXISTS tenancies_tenant_email_idx ON public.tenancies (lower(tenant_email));
CREATE INDEX IF NOT EXISTS tenancies_status_due_idx ON public.tenancies (status, due_day);
CREATE INDEX IF NOT EXISTS tenancies_listing_idx ON public.tenancies (listing_id);

DROP TRIGGER IF EXISTS tenancies_touch_updated_at ON public.tenancies;
CREATE TRIGGER tenancies_touch_updated_at
  BEFORE UPDATE ON public.tenancies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- invite_token must never be readable by the tenant/owner via PostgREST;
-- only grant the non-secret columns to authenticated.
REVOKE ALL ON public.tenancies FROM authenticated, anon;
GRANT SELECT (
  id, listing_id, owner_id, tenant_id, tenant_name, tenant_email, landlord_name,
  property_address, rent, due_day, start_date, end_date, owner_upi_id, owner_pan,
  status, conversation_id, invite_sent_at, created_at, updated_at
) ON public.tenancies TO authenticated;
GRANT ALL ON public.tenancies TO service_role;
ALTER TABLE public.tenancies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Parties view their tenancies" ON public.tenancies;
CREATE POLICY "Parties view their tenancies" ON public.tenancies
  FOR SELECT TO authenticated
  USING (
    owner_id = auth.uid()
    OR tenant_id = auth.uid()
    OR private.has_role(auth.uid(), 'admin'::public.app_role)
  );

-- -----------------------------------------------------------------------------
-- rent_payments: one row per tenancy per month (YYYY-MM).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rent_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenancy_id uuid NOT NULL REFERENCES public.tenancies(id) ON DELETE CASCADE,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  amount integer NOT NULL CHECK (amount > 0 AND amount <= 10000000),
  paid_on date NOT NULL,
  method text NOT NULL CHECK (method IN ('upi', 'bank', 'cash', 'other')),
  reference text CHECK (reference IS NULL OR char_length(reference) <= 100),
  marked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  confirmed_by_owner boolean NOT NULL DEFAULT false,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenancy_id, period)
);
CREATE INDEX IF NOT EXISTS rent_payments_tenancy_idx ON public.rent_payments (tenancy_id, period DESC);

GRANT SELECT ON public.rent_payments TO authenticated;
GRANT ALL ON public.rent_payments TO service_role;
ALTER TABLE public.rent_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Parties view rent payments" ON public.rent_payments;
CREATE POLICY "Parties view rent payments" ON public.rent_payments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.tenancies t
      WHERE t.id = rent_payments.tenancy_id
        AND (t.owner_id = auth.uid() OR t.tenant_id = auth.uid())
    )
    OR private.has_role(auth.uid(), 'admin'::public.app_role)
  );

-- -----------------------------------------------------------------------------
-- service_requests: leads for move-in services (movers, cleaning, ...).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  service text NOT NULL CHECK (service IN (
    'movers', 'cleaning', 'furniture_rental', 'deposit_protection',
    'agreement_registration', 'police_verification'
  )),
  city text NOT NULL CHECK (char_length(city) BETWEEN 1 AND 80),
  area text CHECK (area IS NULL OR char_length(area) <= 120),
  preferred_date date,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  contact_phone text CHECK (contact_phone IS NULL OR char_length(contact_phone) <= 20),
  contact_email text CHECK (contact_email IS NULL OR char_length(contact_email) <= 254),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'fulfilled', 'cancelled')),
  admin_note text CHECK (admin_note IS NULL OR char_length(admin_note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_requests_user_idx ON public.service_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS service_requests_status_idx ON public.service_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS service_requests_service_idx ON public.service_requests (service);

DROP TRIGGER IF EXISTS service_requests_touch_updated_at ON public.service_requests;
CREATE TRIGGER service_requests_touch_updated_at
  BEFORE UPDATE ON public.service_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

GRANT SELECT ON public.service_requests TO authenticated;
GRANT ALL ON public.service_requests TO service_role;
ALTER TABLE public.service_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own service requests" ON public.service_requests;
CREATE POLICY "Users view own service requests" ON public.service_requests
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR private.has_role(auth.uid(), 'admin'::public.app_role));
