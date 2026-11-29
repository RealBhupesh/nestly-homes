-- =============================================================================
-- Renter tools (wave 1, RENTER):
--   1. Offers in chat            : public.offers, messages.offer_id, messages.risk_reasons
--   2. Video-call tours          : tour_slots.tour_mode, tour_bookings.tour_mode / meeting_url
--   3. Roommate matching         : roommate_profiles, roommate_likes, roommate_matches,
--                                  roommate_messages
--   4. Split-rent groups         : rent_groups, rent_group_members, rent_group_invites,
--                                  rent_group_shortlist, rent_group_votes
--
-- Idempotent: IF NOT EXISTS / DROP ... IF EXISTS / CREATE OR REPLACE.
-- Writes that need cross-user checks (offers, invites, matches) go through the
-- server (service role); RLS below is the defence-in-depth layer for direct
-- client access.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS private;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 1. Offers
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  listing_id TEXT NOT NULL,
  seeker_id UUID NOT NULL,
  owner_id UUID NOT NULL,
  rent INTEGER NOT NULL CHECK (rent > 0 AND rent <= 100000000),
  deposit INTEGER CHECK (deposit IS NULL OR (deposit >= 0 AND deposit <= 1000000000)),
  move_in DATE,
  duration_months SMALLINT CHECK (duration_months IS NULL OR duration_months BETWEEN 1 AND 60),
  message TEXT CHECK (message IS NULL OR char_length(message) <= 1000),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','countered','accepted','declined','withdrawn','expired')),
  parent_offer_id UUID REFERENCES public.offers(id) ON DELETE SET NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ
);

GRANT SELECT ON public.offers TO authenticated;
GRANT ALL ON public.offers TO service_role;
ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "offers_participants_read" ON public.offers;
CREATE POLICY "offers_participants_read" ON public.offers
  FOR SELECT TO authenticated
  USING (seeker_id = auth.uid() OR owner_id = auth.uid());

CREATE INDEX IF NOT EXISTS offers_conversation_idx ON public.offers (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS offers_seeker_idx ON public.offers (seeker_id);
CREATE INDEX IF NOT EXISTS offers_owner_idx ON public.offers (owner_id);
CREATE INDEX IF NOT EXISTS offers_parent_idx ON public.offers (parent_offer_id);
CREATE INDEX IF NOT EXISTS offers_status_idx ON public.offers (status);

-- Messages: link to an offer + store scam-risk reasons (both server-written).
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS offer_id UUID;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS risk_reasons TEXT[];
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'messages_offer_id_fkey'
  ) THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT messages_offer_id_fkey
      FOREIGN KEY (offer_id) REFERENCES public.offers(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS messages_offer_idx ON public.messages (offer_id) WHERE offer_id IS NOT NULL;

-- Users may never set / change offer_id or risk_reasons themselves.
CREATE OR REPLACE FUNCTION public.messages_renter_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF private.is_trusted_request() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.offer_id := NULL;
    NEW.risk_reasons := NULL;
    RETURN NEW;
  END IF;
  IF NEW.offer_id IS DISTINCT FROM OLD.offer_id
     OR NEW.risk_reasons IS DISTINCT FROM OLD.risk_reasons THEN
    RAISE EXCEPTION 'Messages can''t be edited' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.messages_renter_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS messages_renter_guard_trg ON public.messages;
CREATE TRIGGER messages_renter_guard_trg
  BEFORE INSERT OR UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.messages_renter_guard();

-- -----------------------------------------------------------------------------
-- 2. Video-call tours
-- -----------------------------------------------------------------------------
ALTER TABLE public.tour_slots
  ADD COLUMN IF NOT EXISTS tour_mode TEXT NOT NULL DEFAULT 'in_person';
ALTER TABLE public.tour_bookings
  ADD COLUMN IF NOT EXISTS tour_mode TEXT NOT NULL DEFAULT 'in_person';
ALTER TABLE public.tour_bookings
  ADD COLUMN IF NOT EXISTS meeting_url TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tour_slots_tour_mode_check') THEN
    ALTER TABLE public.tour_slots
      ADD CONSTRAINT tour_slots_tour_mode_check CHECK (tour_mode IN ('in_person','video'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tour_bookings_tour_mode_check') THEN
    ALTER TABLE public.tour_bookings
      ADD CONSTRAINT tour_bookings_tour_mode_check CHECK (tour_mode IN ('in_person','video'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tour_bookings_meeting_url_check') THEN
    ALTER TABLE public.tour_bookings
      ADD CONSTRAINT tour_bookings_meeting_url_check
      CHECK (meeting_url IS NULL OR meeting_url ~ '^https://meet\.jit\.si/Nestly-[A-Za-z0-9]{16,64}$');
  END IF;
END $$;

-- Bookings on a slot inherit the slot's mode; users can't set/change the meeting URL.
CREATE OR REPLACE FUNCTION public.tour_bookings_mode_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mode text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.slot_id IS NOT NULL THEN
      SELECT s.tour_mode INTO v_mode FROM public.tour_slots s WHERE s.id = NEW.slot_id;
      IF v_mode IS NOT NULL THEN
        NEW.tour_mode := v_mode;
      END IF;
    END IF;
    IF NOT private.is_trusted_request() THEN
      NEW.meeting_url := NULL;
    END IF;
    RETURN NEW;
  END IF;
  IF private.is_trusted_request() THEN
    RETURN NEW;
  END IF;
  IF NEW.meeting_url IS DISTINCT FROM OLD.meeting_url
     OR NEW.tour_mode IS DISTINCT FROM OLD.tour_mode THEN
    RAISE EXCEPTION 'These booking fields can''t be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.tour_bookings_mode_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tour_bookings_mode_guard_trg ON public.tour_bookings;
CREATE TRIGGER tour_bookings_mode_guard_trg
  BEFORE INSERT OR UPDATE ON public.tour_bookings
  FOR EACH ROW EXECUTE FUNCTION public.tour_bookings_mode_guard();

-- -----------------------------------------------------------------------------
-- 3. Roommate matching
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.roommate_profiles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
  age_range TEXT CHECK (age_range IS NULL OR age_range IN ('18-21','22-25','26-30','31-35','36+')),
  gender TEXT NOT NULL DEFAULT 'prefer_not'
    CHECK (gender IN ('male','female','non_binary','prefer_not')),
  preferred_gender TEXT NOT NULL DEFAULT 'any'
    CHECK (preferred_gender IN ('any','male','female','non_binary')),
  city TEXT NOT NULL DEFAULT 'Pune' CHECK (char_length(city) BETWEEN 1 AND 80),
  preferred_areas TEXT[] NOT NULL DEFAULT '{}',
  budget_min INTEGER CHECK (budget_min IS NULL OR budget_min BETWEEN 0 AND 10000000),
  budget_max INTEGER CHECK (budget_max IS NULL OR budget_max BETWEEN 0 AND 10000000),
  move_in DATE,
  occupation TEXT CHECK (occupation IS NULL OR occupation IN ('student','working','other')),
  college_or_company TEXT CHECK (college_or_company IS NULL OR char_length(college_or_company) <= 120),
  smoking TEXT CHECK (smoking IS NULL OR smoking IN ('no','occasionally','yes')),
  drinking TEXT CHECK (drinking IS NULL OR drinking IN ('no','occasionally','yes')),
  food TEXT CHECK (food IS NULL OR food IN ('veg','eggetarian','non_veg')),
  pets TEXT CHECK (pets IS NULL OR pets IN ('has_pets','ok_with_pets','no_pets')),
  sleep TEXT CHECK (sleep IS NULL OR sleep IN ('early','late','flexible')),
  cleanliness SMALLINT CHECK (cleanliness IS NULL OR cleanliness BETWEEN 1 AND 5),
  guests TEXT CHECK (guests IS NULL OR guests IN ('rarely','sometimes','often')),
  wfh BOOLEAN,
  about TEXT CHECK (about IS NULL OR char_length(about) <= 1000),
  photo_url TEXT CHECK (photo_url IS NULL OR char_length(photo_url) <= 2000),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (budget_min IS NULL OR budget_max IS NULL OR budget_min <= budget_max),
  CHECK (cardinality(preferred_areas) <= 10)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.roommate_profiles TO authenticated;
GRANT ALL ON public.roommate_profiles TO service_role;
ALTER TABLE public.roommate_profiles ENABLE ROW LEVEL SECURITY;

-- Signed-in users see active profiles (no contact details are stored here).
DROP POLICY IF EXISTS "roommate_profiles_read" ON public.roommate_profiles;
CREATE POLICY "roommate_profiles_read" ON public.roommate_profiles
  FOR SELECT TO authenticated
  USING (is_active OR user_id = auth.uid());
DROP POLICY IF EXISTS "roommate_profiles_insert_own" ON public.roommate_profiles;
CREATE POLICY "roommate_profiles_insert_own" ON public.roommate_profiles
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "roommate_profiles_update_own" ON public.roommate_profiles;
CREATE POLICY "roommate_profiles_update_own" ON public.roommate_profiles
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "roommate_profiles_delete_own" ON public.roommate_profiles;
CREATE POLICY "roommate_profiles_delete_own" ON public.roommate_profiles
  FOR DELETE TO authenticated USING (user_id = auth.uid());

CREATE INDEX IF NOT EXISTS roommate_profiles_active_city_idx
  ON public.roommate_profiles (city, is_active);

DROP TRIGGER IF EXISTS roommate_profiles_set_updated_at ON public.roommate_profiles;
CREATE TRIGGER roommate_profiles_set_updated_at BEFORE UPDATE ON public.roommate_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.roommate_likes (
  from_user UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  to_user UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  liked BOOLEAN NOT NULL DEFAULT true, -- false = "pass"
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (from_user, to_user),
  CHECK (from_user <> to_user)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.roommate_likes TO authenticated;
GRANT ALL ON public.roommate_likes TO service_role;
ALTER TABLE public.roommate_likes ENABLE ROW LEVEL SECURITY;

-- You only ever see your own likes/passes (nobody learns who passed on them).
DROP POLICY IF EXISTS "roommate_likes_own_read" ON public.roommate_likes;
CREATE POLICY "roommate_likes_own_read" ON public.roommate_likes
  FOR SELECT TO authenticated USING (from_user = auth.uid());
DROP POLICY IF EXISTS "roommate_likes_own_insert" ON public.roommate_likes;
CREATE POLICY "roommate_likes_own_insert" ON public.roommate_likes
  FOR INSERT TO authenticated WITH CHECK (from_user = auth.uid());
DROP POLICY IF EXISTS "roommate_likes_own_update" ON public.roommate_likes;
CREATE POLICY "roommate_likes_own_update" ON public.roommate_likes
  FOR UPDATE TO authenticated USING (from_user = auth.uid()) WITH CHECK (from_user = auth.uid());
DROP POLICY IF EXISTS "roommate_likes_own_delete" ON public.roommate_likes;
CREATE POLICY "roommate_likes_own_delete" ON public.roommate_likes
  FOR DELETE TO authenticated USING (from_user = auth.uid());

CREATE INDEX IF NOT EXISTS roommate_likes_to_idx ON public.roommate_likes (to_user);

CREATE TABLE IF NOT EXISTS public.roommate_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_b UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_message_at TIMESTAMPTZ,
  CHECK (user_a < user_b),
  UNIQUE (user_a, user_b)
);

GRANT SELECT, DELETE ON public.roommate_matches TO authenticated;
GRANT ALL ON public.roommate_matches TO service_role;
ALTER TABLE public.roommate_matches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "roommate_matches_members_read" ON public.roommate_matches;
CREATE POLICY "roommate_matches_members_read" ON public.roommate_matches
  FOR SELECT TO authenticated USING (auth.uid() = user_a OR auth.uid() = user_b);
DROP POLICY IF EXISTS "roommate_matches_members_delete" ON public.roommate_matches;
CREATE POLICY "roommate_matches_members_delete" ON public.roommate_matches
  FOR DELETE TO authenticated USING (auth.uid() = user_a OR auth.uid() = user_b);

CREATE INDEX IF NOT EXISTS roommate_matches_b_idx ON public.roommate_matches (user_b);

-- Mutual like => match (runs as definer so it can see the other user's like).
CREATE OR REPLACE FUNCTION public.roommate_likes_make_match()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.liked AND EXISTS (
    SELECT 1 FROM public.roommate_likes l
     WHERE l.from_user = NEW.to_user AND l.to_user = NEW.from_user AND l.liked
  ) THEN
    INSERT INTO public.roommate_matches (user_a, user_b)
    VALUES (LEAST(NEW.from_user, NEW.to_user), GREATEST(NEW.from_user, NEW.to_user))
    ON CONFLICT (user_a, user_b) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.roommate_likes_make_match() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS roommate_likes_make_match_trg ON public.roommate_likes;
CREATE TRIGGER roommate_likes_make_match_trg
  AFTER INSERT OR UPDATE ON public.roommate_likes
  FOR EACH ROW EXECUTE FUNCTION public.roommate_likes_make_match();

CREATE TABLE IF NOT EXISTS public.roommate_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID NOT NULL REFERENCES public.roommate_matches(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  risk_reasons TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON public.roommate_messages TO authenticated;
GRANT ALL ON public.roommate_messages TO service_role;
ALTER TABLE public.roommate_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "roommate_messages_members_read" ON public.roommate_messages;
CREATE POLICY "roommate_messages_members_read" ON public.roommate_messages
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.roommate_matches m
     WHERE m.id = roommate_messages.match_id
       AND (m.user_a = auth.uid() OR m.user_b = auth.uid())
  ));
DROP POLICY IF EXISTS "roommate_messages_members_insert" ON public.roommate_messages;
CREATE POLICY "roommate_messages_members_insert" ON public.roommate_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND risk_reasons IS NULL
    AND EXISTS (
      SELECT 1 FROM public.roommate_matches m
       WHERE m.id = roommate_messages.match_id
         AND (m.user_a = auth.uid() OR m.user_b = auth.uid())
    )
  );

CREATE INDEX IF NOT EXISTS roommate_messages_match_idx
  ON public.roommate_messages (match_id, created_at);
CREATE INDEX IF NOT EXISTS roommate_messages_sender_idx ON public.roommate_messages (sender_id);

CREATE OR REPLACE FUNCTION public.roommate_messages_bump_match()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.roommate_matches SET last_message_at = NEW.created_at WHERE id = NEW.match_id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.roommate_messages_bump_match() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS roommate_messages_bump_match_trg ON public.roommate_messages;
CREATE TRIGGER roommate_messages_bump_match_trg
  AFTER INSERT ON public.roommate_messages
  FOR EACH ROW EXECUTE FUNCTION public.roommate_messages_bump_match();

-- -----------------------------------------------------------------------------
-- 4. Split-rent groups
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rent_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  city TEXT CHECK (city IS NULL OR char_length(city) <= 80),
  budget_total INTEGER CHECK (budget_total IS NULL OR budget_total BETWEEN 0 AND 100000000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rent_group_members (
  group_id UUID NOT NULL REFERENCES public.rent_groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  share_pct NUMERIC(5,2) CHECK (share_pct IS NULL OR (share_pct >= 0 AND share_pct <= 100)),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.rent_group_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.rent_groups(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE CHECK (char_length(token) BETWEEN 20 AND 100),
  email TEXT CHECK (email IS NULL OR char_length(email) <= 320),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  accepted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rent_group_shortlist (
  group_id UUID NOT NULL REFERENCES public.rent_groups(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  added_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, listing_id)
);

CREATE TABLE IF NOT EXISTS public.rent_group_votes (
  group_id UUID NOT NULL REFERENCES public.rent_groups(id) ON DELETE CASCADE,
  listing_id UUID NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  vote SMALLINT NOT NULL CHECK (vote IN (-1, 0, 1)),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, listing_id, user_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rent_groups TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rent_group_members TO authenticated;
GRANT SELECT ON public.rent_group_invites TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.rent_group_shortlist TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rent_group_votes TO authenticated;
GRANT ALL ON public.rent_groups, public.rent_group_members, public.rent_group_invites,
  public.rent_group_shortlist, public.rent_group_votes TO service_role;

ALTER TABLE public.rent_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_group_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_group_shortlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_group_votes ENABLE ROW LEVEL SECURITY;

-- Membership helpers (definer: avoids recursive RLS on rent_group_members).
CREATE OR REPLACE FUNCTION private.is_rent_group_member(p_group UUID, p_user UUID)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.rent_group_members m
     WHERE m.group_id = p_group AND m.user_id = p_user
  );
$$;
REVOKE ALL ON FUNCTION private.is_rent_group_member(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_rent_group_member(UUID, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.is_rent_group_owner(p_group UUID, p_user UUID)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.rent_group_members m
     WHERE m.group_id = p_group AND m.user_id = p_user AND m.role = 'owner'
  );
$$;
REVOKE ALL ON FUNCTION private.is_rent_group_owner(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_rent_group_owner(UUID, UUID) TO authenticated, service_role;

-- rent_groups
DROP POLICY IF EXISTS "rent_groups_members_read" ON public.rent_groups;
CREATE POLICY "rent_groups_members_read" ON public.rent_groups
  FOR SELECT TO authenticated
  USING (created_by = auth.uid() OR private.is_rent_group_member(id, auth.uid()));
DROP POLICY IF EXISTS "rent_groups_create" ON public.rent_groups;
CREATE POLICY "rent_groups_create" ON public.rent_groups
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
DROP POLICY IF EXISTS "rent_groups_owner_update" ON public.rent_groups;
CREATE POLICY "rent_groups_owner_update" ON public.rent_groups
  FOR UPDATE TO authenticated
  USING (private.is_rent_group_owner(id, auth.uid()))
  WITH CHECK (private.is_rent_group_owner(id, auth.uid()));
DROP POLICY IF EXISTS "rent_groups_owner_delete" ON public.rent_groups;
CREATE POLICY "rent_groups_owner_delete" ON public.rent_groups
  FOR DELETE TO authenticated USING (private.is_rent_group_owner(id, auth.uid()));

-- rent_group_members (joining happens via the server after an invite check)
DROP POLICY IF EXISTS "rent_group_members_read" ON public.rent_group_members;
CREATE POLICY "rent_group_members_read" ON public.rent_group_members
  FOR SELECT TO authenticated USING (private.is_rent_group_member(group_id, auth.uid()));
DROP POLICY IF EXISTS "rent_group_members_owner_update" ON public.rent_group_members;
CREATE POLICY "rent_group_members_owner_update" ON public.rent_group_members
  FOR UPDATE TO authenticated
  USING (private.is_rent_group_owner(group_id, auth.uid()))
  WITH CHECK (private.is_rent_group_owner(group_id, auth.uid()));
DROP POLICY IF EXISTS "rent_group_members_leave_or_remove" ON public.rent_group_members;
CREATE POLICY "rent_group_members_leave_or_remove" ON public.rent_group_members
  FOR DELETE TO authenticated
  USING (user_id = auth.uid() OR private.is_rent_group_owner(group_id, auth.uid()));

-- rent_group_invites (created / accepted by the server)
DROP POLICY IF EXISTS "rent_group_invites_members_read" ON public.rent_group_invites;
CREATE POLICY "rent_group_invites_members_read" ON public.rent_group_invites
  FOR SELECT TO authenticated USING (private.is_rent_group_member(group_id, auth.uid()));

-- rent_group_shortlist
DROP POLICY IF EXISTS "rent_group_shortlist_read" ON public.rent_group_shortlist;
CREATE POLICY "rent_group_shortlist_read" ON public.rent_group_shortlist
  FOR SELECT TO authenticated USING (private.is_rent_group_member(group_id, auth.uid()));
DROP POLICY IF EXISTS "rent_group_shortlist_insert" ON public.rent_group_shortlist;
CREATE POLICY "rent_group_shortlist_insert" ON public.rent_group_shortlist
  FOR INSERT TO authenticated
  WITH CHECK (added_by = auth.uid() AND private.is_rent_group_member(group_id, auth.uid()));
DROP POLICY IF EXISTS "rent_group_shortlist_delete" ON public.rent_group_shortlist;
CREATE POLICY "rent_group_shortlist_delete" ON public.rent_group_shortlist
  FOR DELETE TO authenticated USING (private.is_rent_group_member(group_id, auth.uid()));

-- rent_group_votes
DROP POLICY IF EXISTS "rent_group_votes_read" ON public.rent_group_votes;
CREATE POLICY "rent_group_votes_read" ON public.rent_group_votes
  FOR SELECT TO authenticated USING (private.is_rent_group_member(group_id, auth.uid()));
DROP POLICY IF EXISTS "rent_group_votes_insert" ON public.rent_group_votes;
CREATE POLICY "rent_group_votes_insert" ON public.rent_group_votes
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND private.is_rent_group_member(group_id, auth.uid()));
DROP POLICY IF EXISTS "rent_group_votes_update" ON public.rent_group_votes;
CREATE POLICY "rent_group_votes_update" ON public.rent_group_votes
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "rent_group_votes_delete" ON public.rent_group_votes;
CREATE POLICY "rent_group_votes_delete" ON public.rent_group_votes
  FOR DELETE TO authenticated USING (user_id = auth.uid());

CREATE INDEX IF NOT EXISTS rent_groups_created_by_idx ON public.rent_groups (created_by);
CREATE INDEX IF NOT EXISTS rent_group_members_user_idx ON public.rent_group_members (user_id);
CREATE INDEX IF NOT EXISTS rent_group_invites_group_idx ON public.rent_group_invites (group_id);
CREATE INDEX IF NOT EXISTS rent_group_shortlist_listing_idx ON public.rent_group_shortlist (listing_id);
CREATE INDEX IF NOT EXISTS rent_group_votes_listing_idx ON public.rent_group_votes (group_id, listing_id);

-- Max 5 members per group (locks the group row so concurrent joins serialize).
CREATE OR REPLACE FUNCTION public.rent_group_members_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  PERFORM 1 FROM public.rent_groups g WHERE g.id = NEW.group_id FOR UPDATE;
  SELECT count(*) INTO v_count FROM public.rent_group_members WHERE group_id = NEW.group_id;
  IF v_count >= 5 THEN
    RAISE EXCEPTION 'This group already has 5 members' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.rent_group_members_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS rent_group_members_limit_trg ON public.rent_group_members;
CREATE TRIGGER rent_group_members_limit_trg
  BEFORE INSERT ON public.rent_group_members
  FOR EACH ROW EXECUTE FUNCTION public.rent_group_members_limit();

-- -----------------------------------------------------------------------------
-- 5. Realtime
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['offers','roommate_messages','roommate_matches','rent_group_votes','rent_group_shortlist','rent_group_members']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;
