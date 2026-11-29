-- =============================================================================
-- Owner supply (workstream OWNER)
--   1. whatsapp_inbound            raw WhatsApp Cloud API inbound audit log
--      + public.find_user_id_by_phone() (service_role only)
--   2. listing_units               PG / bed-level inventory
--   3. referral_codes / referrals  owner referral program
--      + qualification trigger on listings (status -> published)
--      + public.claim_referral_reward() (service_role only; inserts into
--        public.featured_boosts, which is created by workstream MONEY in
--        20261128120500 — plpgsql resolves it at call time)
--   4. listing_photo_verifications on-site camera captures
--   5. listing_videos + storage bucket `listing-videos`
-- Idempotent: safe to re-run.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. WhatsApp inbound audit
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.whatsapp_inbound (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wa_message_id text UNIQUE,
  from_phone text NOT NULL,
  message_type text NOT NULL DEFAULT 'unknown',
  body text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  matched_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received','draft_created','photo_attached','unknown_sender','ignored','rate_limited','error')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS whatsapp_inbound_user_created_idx
  ON public.whatsapp_inbound (matched_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS whatsapp_inbound_listing_idx ON public.whatsapp_inbound (listing_id);
CREATE INDEX IF NOT EXISTS whatsapp_inbound_phone_created_idx
  ON public.whatsapp_inbound (from_phone, created_at DESC);

GRANT ALL ON public.whatsapp_inbound TO service_role;
GRANT SELECT ON public.whatsapp_inbound TO authenticated;
ALTER TABLE public.whatsapp_inbound ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "whatsapp_inbound_admin_read" ON public.whatsapp_inbound;
CREATE POLICY "whatsapp_inbound_admin_read" ON public.whatsapp_inbound
  FOR SELECT TO authenticated
  USING (private.has_role(auth.uid(), 'admin'::public.app_role));

-- Map a WhatsApp sender (digits only, e.g. 919876543210) to a Nestly user
-- with a CONFIRMED phone. service_role only.
CREATE OR REPLACE FUNCTION public.find_user_id_by_phone(_digits text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id
    FROM auth.users u
   WHERE u.phone IS NOT NULL
     AND u.phone_confirmed_at IS NOT NULL
     AND regexp_replace(u.phone, '\D', '', 'g') = regexp_replace(coalesce(_digits, ''), '\D', '', 'g')
     AND length(regexp_replace(coalesce(_digits, ''), '\D', '', 'g')) >= 8
   ORDER BY u.created_at
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.find_user_id_by_phone(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_user_id_by_phone(text) TO service_role;

-- -----------------------------------------------------------------------------
-- 2. listing_units (PG / bed-level inventory)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.listing_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
  sharing text NOT NULL DEFAULT 'double' CHECK (sharing IN ('single','double','triple','quad')),
  beds_total int NOT NULL DEFAULT 1 CHECK (beds_total BETWEEN 1 AND 12),
  beds_available int NOT NULL DEFAULT 0 CHECK (beds_available >= 0),
  rent_per_bed int NOT NULL CHECK (rent_per_bed BETWEEN 0 AND 10000000),
  deposit int CHECK (deposit IS NULL OR deposit BETWEEN 0 AND 100000000),
  attached_bath boolean NOT NULL DEFAULT false,
  ac boolean NOT NULL DEFAULT false,
  notes text CHECK (notes IS NULL OR char_length(notes) <= 300),
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_units_beds_chk CHECK (beds_available <= beds_total)
);
CREATE INDEX IF NOT EXISTS listing_units_listing_sort_idx ON public.listing_units (listing_id, sort);

GRANT SELECT ON public.listing_units TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.listing_units TO authenticated;
GRANT ALL ON public.listing_units TO service_role;
ALTER TABLE public.listing_units ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "listing_units_read" ON public.listing_units;
CREATE POLICY "listing_units_read" ON public.listing_units
  FOR SELECT TO anon, authenticated
  USING (EXISTS (
    SELECT 1 FROM public.listings l
     WHERE l.id = listing_units.listing_id
       AND (l.status = 'published' OR l.owner_id = auth.uid())
  ));

DROP POLICY IF EXISTS "listing_units_owner_insert" ON public.listing_units;
CREATE POLICY "listing_units_owner_insert" ON public.listing_units
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.listings l WHERE l.id = listing_units.listing_id AND l.owner_id = auth.uid()
  ));

DROP POLICY IF EXISTS "listing_units_owner_update" ON public.listing_units;
CREATE POLICY "listing_units_owner_update" ON public.listing_units
  FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.listings l WHERE l.id = listing_units.listing_id AND l.owner_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.listings l WHERE l.id = listing_units.listing_id AND l.owner_id = auth.uid()
  ));

DROP POLICY IF EXISTS "listing_units_owner_delete" ON public.listing_units;
CREATE POLICY "listing_units_owner_delete" ON public.listing_units
  FOR DELETE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.listings l WHERE l.id = listing_units.listing_id AND l.owner_id = auth.uid()
  ));

DROP POLICY IF EXISTS "listing_units_admin_all" ON public.listing_units;
CREATE POLICY "listing_units_admin_all" ON public.listing_units
  FOR ALL TO authenticated
  USING (private.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (private.has_role(auth.uid(), 'admin'::public.app_role));

DROP TRIGGER IF EXISTS listing_units_set_updated_at ON public.listing_units;
CREATE TRIGGER listing_units_set_updated_at BEFORE UPDATE ON public.listing_units
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. Referrals
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referral_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{4,16}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.referral_codes TO authenticated;
GRANT ALL ON public.referral_codes TO service_role;
ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "referral_codes_self_read" ON public.referral_codes;
CREATE POLICY "referral_codes_self_read" ON public.referral_codes
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR private.has_role(auth.uid(), 'admin'::public.app_role));
-- Writes go through server functions (service role) only.

CREATE TABLE IF NOT EXISTS public.referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL REFERENCES public.referral_codes(code) ON UPDATE CASCADE ON DELETE CASCADE,
  referrer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referred_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','qualified','rewarded')),
  qualified_at timestamptz,
  rewarded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referrals_not_self CHECK (referrer_id <> referred_user_id)
);
CREATE INDEX IF NOT EXISTS referrals_referrer_status_idx ON public.referrals (referrer_id, status);
CREATE INDEX IF NOT EXISTS referrals_code_idx ON public.referrals (code);

GRANT SELECT ON public.referrals TO authenticated;
GRANT ALL ON public.referrals TO service_role;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "referrals_participant_read" ON public.referrals;
CREATE POLICY "referrals_participant_read" ON public.referrals
  FOR SELECT TO authenticated
  USING (
    referrer_id = auth.uid()
    OR referred_user_id = auth.uid()
    OR private.has_role(auth.uid(), 'admin'::public.app_role)
  );

-- Qualification: the referred user publishes their first listing.
CREATE OR REPLACE FUNCTION public.referrals_qualify_on_publish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'published'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published') THEN
    UPDATE public.referrals
       SET status = 'qualified', qualified_at = now()
     WHERE referred_user_id = NEW.owner_id
       AND status = 'pending';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.referrals_qualify_on_publish() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS referrals_qualify_on_publish_trg ON public.listings;
CREATE TRIGGER referrals_qualify_on_publish_trg
  AFTER INSERT OR UPDATE OF status ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.referrals_qualify_on_publish();

-- Reward: 3 qualified referrals -> one 7-day featured boost (source 'referral').
-- Atomic: locks the referrer's qualified rows so concurrent claims can't
-- double-spend. Requires public.featured_boosts (workstream MONEY); if that
-- table is missing the call raises 42P01 and nothing is changed.
CREATE OR REPLACE FUNCTION public.claim_referral_reward(_user_id uuid, _listing_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ids uuid[];
  v_boost uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.listings
     WHERE id = _listing_id AND owner_id = _user_id AND status = 'published'
  ) THEN
    RAISE EXCEPTION 'Pick one of your published listings' USING ERRCODE = 'P0001';
  END IF;

  SELECT array_agg(id) INTO v_ids FROM (
    SELECT id FROM public.referrals
     WHERE referrer_id = _user_id AND status = 'qualified'
     ORDER BY qualified_at NULLS LAST, created_at
     LIMIT 3
     FOR UPDATE
  ) q;

  IF v_ids IS NULL OR array_length(v_ids, 1) < 3 THEN
    RAISE EXCEPTION 'You need 3 qualified referrals to claim a boost' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.featured_boosts (listing_id, user_id, source, starts_at, ends_at)
  VALUES (_listing_id, _user_id, 'referral', now(), now() + interval '7 days')
  RETURNING id INTO v_boost;

  UPDATE public.referrals
     SET status = 'rewarded', rewarded_at = now()
   WHERE id = ANY (v_ids);

  RETURN v_boost;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_referral_reward(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_referral_reward(uuid, uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Verified (on-site camera) photos
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.listing_photo_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id uuid NOT NULL UNIQUE REFERENCES public.listing_photos(id) ON DELETE CASCADE,
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  captured_at timestamptz NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  accuracy_m double precision,
  distance_m double precision,
  capture_method text NOT NULL DEFAULT 'camera' CHECK (capture_method IN ('camera','file_capture')),
  verified boolean NOT NULL DEFAULT false,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listing_photo_verifications_listing_idx
  ON public.listing_photo_verifications (listing_id, verified);

GRANT SELECT ON public.listing_photo_verifications TO authenticated;
GRANT ALL ON public.listing_photo_verifications TO service_role;
ALTER TABLE public.listing_photo_verifications ENABLE ROW LEVEL SECURITY;

-- Owners/admins read; writes only via server functions (service role), which
-- compute distance and the verified flag server-side.
DROP POLICY IF EXISTS "listing_photo_verifications_owner_read" ON public.listing_photo_verifications;
CREATE POLICY "listing_photo_verifications_owner_read" ON public.listing_photo_verifications
  FOR SELECT TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.listings l
             WHERE l.id = listing_photo_verifications.listing_id AND l.owner_id = auth.uid())
    OR private.has_role(auth.uid(), 'admin'::public.app_role)
  );

-- -----------------------------------------------------------------------------
-- 5. Video tours
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.listing_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL UNIQUE REFERENCES public.listings(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  path text NOT NULL,
  poster_path text,
  duration_s numeric(5,1) NOT NULL CHECK (duration_s > 0 AND duration_s <= 61),
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes <= 52428800),
  mime_type text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listing_videos_owner_idx ON public.listing_videos (owner_id);

GRANT SELECT ON public.listing_videos TO anon, authenticated;
GRANT ALL ON public.listing_videos TO service_role;
ALTER TABLE public.listing_videos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "listing_videos_read" ON public.listing_videos;
CREATE POLICY "listing_videos_read" ON public.listing_videos
  FOR SELECT TO anon, authenticated
  USING (EXISTS (
    SELECT 1 FROM public.listings l
     WHERE l.id = listing_videos.listing_id
       AND (l.status = 'published' OR l.owner_id = auth.uid())
  ));
-- Writes via server functions (service role) after path/ownership checks.

-- Bucket: private, readable for published listings or the owner (same model
-- as listing-photos). Path layout: {owner_id}/{listing_id}/{file}.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'listing-videos', 'listing-videos', false, 52428800,
  ARRAY['video/mp4','video/webm','video/quicktime','image/webp','image/jpeg']
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "listing_videos_obj_read" ON storage.objects;
CREATE POLICY "listing_videos_obj_read" ON storage.objects
  FOR SELECT TO public
  USING (
    bucket_id = 'listing-videos'
    AND (
      (auth.uid() IS NOT NULL AND (storage.foldername(name))[1] = auth.uid()::text)
      OR EXISTS (
        SELECT 1 FROM public.listings l
         WHERE l.id::text = (storage.foldername(name))[2]
           AND l.status = 'published'
      )
    )
  );

DROP POLICY IF EXISTS "listing_videos_obj_insert" ON storage.objects;
CREATE POLICY "listing_videos_obj_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'listing-videos'
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND EXISTS (
      SELECT 1 FROM public.listings l
       WHERE l.id::text = (storage.foldername(name))[2] AND l.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "listing_videos_obj_update" ON storage.objects;
CREATE POLICY "listing_videos_obj_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'listing-videos' AND (storage.foldername(name))[1] = auth.uid()::text)
  WITH CHECK (bucket_id = 'listing-videos' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "listing_videos_obj_delete" ON storage.objects;
CREATE POLICY "listing_videos_obj_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'listing-videos' AND (storage.foldername(name))[1] = auth.uid()::text);
