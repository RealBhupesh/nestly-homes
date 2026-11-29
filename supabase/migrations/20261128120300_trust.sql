-- =============================================================================
-- Trust & safety (wave 1, TRUST)
--   * risk_flags            : scam/risk signals for admin review (admin-only)
--   * listings risk trigger : SQL heuristics on publish (phone in text, price
--                             far below comps, contact phone reused by owners)
--   * listing_reviews       : verified-stay columns, structured ratings,
--                             owner reply; writes move to server functions
--   * rental_agreements     : leave & licence agreement drafts (participants)
--   * tenant_verifications  : police tenant-verification checklist (own rows)
-- Idempotent: safe to re-run.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. risk_flags
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.risk_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type text NOT NULL CHECK (target_type IN ('listing','message','user')),
  target_id text NOT NULL,
  score integer NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  reasons text[] NOT NULL DEFAULT '{}',
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','reviewed','actioned','dismissed')),
  source text NOT NULL DEFAULT 'app',
  note text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS risk_flags_status_created_idx
  ON public.risk_flags (status, created_at DESC);
CREATE INDEX IF NOT EXISTS risk_flags_target_idx
  ON public.risk_flags (target_type, target_id);
CREATE INDEX IF NOT EXISTS risk_flags_user_idx
  ON public.risk_flags (user_id);

GRANT SELECT, UPDATE ON public.risk_flags TO authenticated;
GRANT ALL ON public.risk_flags TO service_role;

ALTER TABLE public.risk_flags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "risk_flags_admin_read" ON public.risk_flags;
CREATE POLICY "risk_flags_admin_read" ON public.risk_flags
  FOR SELECT TO authenticated
  USING (private.has_role(auth.uid(), 'admin'::public.app_role));

DROP POLICY IF EXISTS "risk_flags_admin_update" ON public.risk_flags;
CREATE POLICY "risk_flags_admin_update" ON public.risk_flags
  FOR UPDATE TO authenticated
  USING (private.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (private.has_role(auth.uid(), 'admin'::public.app_role));

DROP TRIGGER IF EXISTS risk_flags_touch_updated_at ON public.risk_flags;
CREATE TRIGGER risk_flags_touch_updated_at
  BEFORE UPDATE ON public.risk_flags
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. Listing risk trigger (runs when a listing is published or edited while
--    published). Never blocks the write: all errors are swallowed.
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS listings_risk_comps_idx
  ON public.listings (city, property_type, bedrooms, mode)
  WHERE status = 'published';
CREATE INDEX IF NOT EXISTS listings_contact_phone_idx
  ON public.listings (contact_phone)
  WHERE contact_phone IS NOT NULL;

CREATE OR REPLACE FUNCTION public.listings_risk_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reasons text[] := '{}';
  v_score integer := 0;
  v_text text;
  v_median numeric;
  v_comps integer;
  v_owners integer;
  v_phone text;
BEGIN
  IF NEW.status <> 'published' THEN
    RETURN NEW;
  END IF;
  -- On UPDATE, only re-check when it was just published or risky fields changed.
  IF TG_OP = 'UPDATE' AND OLD.status = 'published'
     AND NEW.description IS NOT DISTINCT FROM OLD.description
     AND NEW.title IS NOT DISTINCT FROM OLD.title
     AND NEW.price_amount IS NOT DISTINCT FROM OLD.price_amount
     AND NEW.contact_phone IS NOT DISTINCT FROM OLD.contact_phone THEN
    RETURN NEW;
  END IF;

  BEGIN
    v_text := coalesce(NEW.title, '') || ' ' || coalesce(NEW.description, '');

    -- (a) Indian mobile number in the listing text.
    IF v_text ~ '(\+?91[ -]?)?[6-9][0-9]{2}[ -]?[0-9]{3}[ -]?[0-9]{4}' THEN
      v_reasons := v_reasons || 'Phone number in listing text'::text;
      v_score := v_score + 15;
    END IF;

    -- (b) Payment / off-platform wording.
    IF v_text ~* '(upi|paytm|g ?pay|google ?pay|phone ?pe|qr code|whats ?app)' THEN
      v_reasons := v_reasons || 'Mentions UPI/Paytm/GPay/WhatsApp in listing text'::text;
      v_score := v_score + 15;
    END IF;

    -- (c) Price < 60% of the median of >= 5 comparable published listings.
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY l.price_amount), count(*)
      INTO v_median, v_comps
      FROM public.listings l
     WHERE l.status = 'published'
       AND l.id <> NEW.id
       AND l.mode = NEW.mode
       AND lower(l.city) = lower(NEW.city)
       AND l.property_type = NEW.property_type
       AND l.bedrooms = NEW.bedrooms
       AND l.price_amount > 0;
    IF v_comps >= 5 AND v_median > 0 AND NEW.price_amount > 0
       AND NEW.price_amount < v_median * 0.6 THEN
      v_reasons := v_reasons || format(
        'Price %s is %s%% below the median (%s) of %s similar listings',
        NEW.price_amount,
        round((1 - NEW.price_amount / v_median) * 100),
        round(v_median),
        v_comps
      );
      v_score := v_score + 30;
    END IF;

    -- (d) Same contact phone used by >= 3 distinct owners.
    v_phone := regexp_replace(coalesce(NEW.contact_phone, ''), '[^0-9]', '', 'g');
    IF length(v_phone) >= 10 THEN
      v_phone := right(v_phone, 10);
      SELECT count(DISTINCT l.owner_id) INTO v_owners
        FROM public.listings l
       WHERE l.contact_phone IS NOT NULL
         AND right(regexp_replace(l.contact_phone, '[^0-9]', '', 'g'), 10) = v_phone;
      IF v_owners >= 3 THEN
        v_reasons := v_reasons || format('Contact phone shared by %s different accounts', v_owners);
        v_score := v_score + 35;
      END IF;
    END IF;

    -- (e) Description copy-pasted from another owner's listing.
    IF length(coalesce(NEW.description, '')) >= 120 AND EXISTS (
      SELECT 1 FROM public.listings l
       WHERE l.id <> NEW.id
         AND l.owner_id <> NEW.owner_id
         AND md5(lower(regexp_replace(l.description, '\s+', ' ', 'g')))
           = md5(lower(regexp_replace(NEW.description, '\s+', ' ', 'g')))
    ) THEN
      v_reasons := v_reasons || 'Description is identical to another owner''s listing'::text;
      v_score := v_score + 25;
    END IF;

    IF array_length(v_reasons, 1) IS NOT NULL THEN
      -- Don't stack duplicate open flags for the same listing.
      IF NOT EXISTS (
        SELECT 1 FROM public.risk_flags f
         WHERE f.target_type = 'listing'
           AND f.target_id = NEW.id::text
           AND f.source = 'db_trigger'
           AND f.status = 'open'
           AND f.reasons = v_reasons
      ) THEN
        INSERT INTO public.risk_flags (target_type, target_id, score, reasons, user_id, source)
        VALUES ('listing', NEW.id::text, least(v_score, 100), v_reasons, NEW.owner_id, 'db_trigger');
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'listings_risk_check failed: %', SQLERRM;
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.listings_risk_check() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS listings_risk_check ON public.listings;
CREATE TRIGGER listings_risk_check
  AFTER INSERT OR UPDATE ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.listings_risk_check();

-- -----------------------------------------------------------------------------
-- 3. listing_reviews: verified-stay + structured ratings + owner reply.
--    All writes now go through server functions (service role) which enforce
--    eligibility, the 30-day edit window and owner-only replies, so direct
--    client INSERT/UPDATE is removed. Users may still delete their own review.
-- -----------------------------------------------------------------------------
ALTER TABLE public.listing_reviews
  ADD COLUMN IF NOT EXISTS rating_owner smallint CHECK (rating_owner BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS rating_accuracy smallint CHECK (rating_accuracy BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS rating_deposit smallint CHECK (rating_deposit BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS rating_maintenance smallint CHECK (rating_maintenance BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS is_past_tenant boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verified_visit boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verified_basis text
    CHECK (verified_basis IS NULL OR verified_basis IN ('tour','conversation','offer')),
  ADD COLUMN IF NOT EXISTS owner_reply text CHECK (owner_reply IS NULL OR char_length(owner_reply) <= 1500),
  ADD COLUMN IF NOT EXISTS owner_reply_at timestamptz;

DROP POLICY IF EXISTS "Users can post their own review" ON public.listing_reviews;
DROP POLICY IF EXISTS "Users can edit their own review" ON public.listing_reviews;

-- -----------------------------------------------------------------------------
-- 4. rental_agreements (leave & licence drafts)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rental_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  tenant_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  listing_id text,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  title text NOT NULL DEFAULT 'Leave and licence agreement'
    CHECK (char_length(title) BETWEEN 1 AND 200),
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','final')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rental_agreements_created_by_idx
  ON public.rental_agreements (created_by, updated_at DESC);
CREATE INDEX IF NOT EXISTS rental_agreements_owner_idx ON public.rental_agreements (owner_id);
CREATE INDEX IF NOT EXISTS rental_agreements_tenant_idx ON public.rental_agreements (tenant_id);
CREATE INDEX IF NOT EXISTS rental_agreements_conversation_idx
  ON public.rental_agreements (conversation_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rental_agreements TO authenticated;
GRANT ALL ON public.rental_agreements TO service_role;

ALTER TABLE public.rental_agreements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rental_agreements_participants_read" ON public.rental_agreements;
CREATE POLICY "rental_agreements_participants_read" ON public.rental_agreements
  FOR SELECT TO authenticated
  USING (auth.uid() IN (created_by, owner_id, tenant_id));

DROP POLICY IF EXISTS "rental_agreements_creator_insert" ON public.rental_agreements;
CREATE POLICY "rental_agreements_creator_insert" ON public.rental_agreements
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (owner_id IS NULL OR tenant_id IS NULL OR owner_id <> tenant_id)
    AND auth.uid() IN (created_by, owner_id, tenant_id)
  );

DROP POLICY IF EXISTS "rental_agreements_participants_update" ON public.rental_agreements;
CREATE POLICY "rental_agreements_participants_update" ON public.rental_agreements
  FOR UPDATE TO authenticated
  USING (auth.uid() IN (created_by, owner_id, tenant_id))
  WITH CHECK (auth.uid() IN (created_by, owner_id, tenant_id));

DROP POLICY IF EXISTS "rental_agreements_creator_delete" ON public.rental_agreements;
CREATE POLICY "rental_agreements_creator_delete" ON public.rental_agreements
  FOR DELETE TO authenticated
  USING (created_by = auth.uid());

DROP TRIGGER IF EXISTS rental_agreements_touch_updated_at ON public.rental_agreements;
CREATE TRIGGER rental_agreements_touch_updated_at
  BEFORE UPDATE ON public.rental_agreements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. tenant_verifications (police verification checklist; Nestly does not
--    perform verification itself)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tenant_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  agreement_id uuid REFERENCES public.rental_agreements(id) ON DELETE SET NULL,
  tenant_name text CHECK (tenant_name IS NULL OR char_length(tenant_name) <= 200),
  property_address text CHECK (property_address IS NULL OR char_length(property_address) <= 600),
  form_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress','submitted','completed')),
  police_reference text CHECK (police_reference IS NULL OR char_length(police_reference) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tenant_verifications_user_idx
  ON public.tenant_verifications (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS tenant_verifications_agreement_idx
  ON public.tenant_verifications (agreement_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.tenant_verifications TO authenticated;
GRANT ALL ON public.tenant_verifications TO service_role;

ALTER TABLE public.tenant_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_verifications_own_all" ON public.tenant_verifications;
CREATE POLICY "tenant_verifications_own_all" ON public.tenant_verifications
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP TRIGGER IF EXISTS tenant_verifications_touch_updated_at ON public.tenant_verifications;
CREATE TRIGGER tenant_verifications_touch_updated_at
  BEFORE UPDATE ON public.tenant_verifications
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Helpful indexes for eligibility / reputation queries
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS tour_bookings_listing_seeker_idx
  ON public.tour_bookings (listing_id, seeker_id);
CREATE INDEX IF NOT EXISTS conversations_owner_created_idx
  ON public.conversations (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS messages_conversation_created_idx
  ON public.messages (conversation_id, created_at);
