# Nestly: Next Plan

_29 Nov 2026 · Follows `PRODUCTION_PLAN.md` (Phases 0–4, done) and the v2 feature build (done)_

## Where we are

All planned features are built and merged to `main`. Almost none of it has been exercised against the real database or live third-party services yet.

The next stretch is less about new features and more about:
1. **switching on and proving** what exists,
2. **paying down the shortcuts** taken to ship it,
3. **then** growing, guided by real usage data.

| Phase | Goal | Effort | Who |
|---|---|---|---|
| A. Go-live activation | Real database, real logins, real integrations working | 3–5 days | Mostly you (dashboards/accounts) + me (fixes) |
| B. Verify & harden | Prove every feature works end to end; remove known weak spots | ~2 weeks | Me |
| C. Launch & learn | Real owners and renters on the site; measure the funnel | 2–4 weeks | You (onboarding) + me (analytics, fixes) |
| D. Grow | Build the next features, based on data | ongoing | Both |

---

## Phase A: Go-live activation (blocking)

Nothing below needs new code. Most of it is configuration only you can do.

| # | Task | Why it matters |
|---|---|---|
| A1 | Confirm the Vercel production deploy of `main` is green | Last deploy status is unverified |
| A2 | Apply the **6 migrations** in Lovable, in order (`20261119120000` → `20261128120600`) | Security fixes + every v2 feature depend on them |
| A3 | Set `SUPABASE_SERVICE_ROLE_KEY`, `PUBLIC_SITE_URL`, `CRON_SECRET` in Vercel | Public listing pages and crons fail without them |
| A4 | Auth: Site URL + redirect URLs; enable Google; enable Phone (MSG91/Twilio + DLT); custom SMTP | Sign-up/login reliability |
| A5 | Make yourself admin; delete the old `demo@nestly.app` user | Moderation access; remove leftover shared data |
| A6 | Fill placeholders in `src/lib/site.ts` (support email, grievance officer, legal entity) | Legal requirement (IT Rules, DPDP) |
| A7 | Email (Resend) keys | Message/tour/alert notifications |
| A8 | Optional, when ready: Razorpay, VAPID push keys, WhatsApp Business, OSRM | Each feature stays switched off until configured |

**Done when:** you can sign up, post a listing, see it on the home page, message yourself from a second account, and book a tour, all on the live site.

---

## Phase B: Verify & harden (≈ 2 weeks)

### B1. End-to-end testing against a real database (highest priority)

Every v2 feature was written and type-checked but never run against Postgres.

- **Staging environment:** a second Supabase project (staging) and a Vercel preview environment pointed at it. Then we never test on production data.
- **SQL migrations:** run all migrations on staging and fix any SQL errors.
- **RLS tests (pgTAP):** prove user A can't read or modify user B's messages, offers, tenancies, agreements, groups or roommate chats. Prove only admins can set verified/featured.
- **Playwright e2e on staging, covering these flows:**
  - sign up → post listing → search → message → tour
  - offer → accept → agreement → tenancy → rent receipt
  - roommate like → match → chat
  - rent group invite → vote
  - boost purchase (Razorpay test mode)
- **CI:** add the e2e suite to GitHub Actions, run against previews.

### B2. Decision: stay on Lovable Cloud or move to your own Supabase project

The database lives in Lovable Cloud, which is why I couldn't apply migrations or test directly.

| Move to your own Supabase | Stay on Lovable Cloud |
|---|---|
| Full control: Supabase CLI migrations, branching/staging, backups (PITR), direct testing | Keep editing visually in Lovable |
| One-time data + auth migration | Migrations stay manual via Lovable |

**Recommendation:** move once you have real users you can't afford to lose. Ideally do it now, while data is small.

### B3. Shortcuts to pay down

| Item | Today | Fix |
|---|---|---|
| Typed DB access | New tables use untyped casts; 121 lint warnings | Regenerate Supabase types after migrations, remove casts, turn `no-explicit-any` back to error |
| Rate limits & throttles | In-memory per server instance | Upstash Redis (env already supported) |
| Area pages | Load ≤ 4,000 listings into memory | SQL functions / materialized view for counts and medians |
| Offer expiry | Only when offers are viewed | Daily cron |
| Foreign keys | `listing_id` is TEXT with no FK in conversations, tours, reviews | Migrate back to UUID with FKs (now that seed IDs are gone) |
| Search page | Rendered in browser only | Server-render first page (SEO + speed) |
| Saved searches | Drop min price, beds, place filters | Extend schema + params |
| Protected-page redirect | Harmless hydration warning | Server-side session check (cookie-based auth) |
| WhatsApp | No inbound "STOP" opt-out | Handle STOP/START keywords (compliance) |
| Video tours | Public Jitsi rooms; MOV may not play everywhere | Jitsi lobby/JWT or Daily.co; transcode via Mux/Cloudflare Stream |

### B4. Quality pass

- **Performance:** Lighthouse budget (mobile ≥ 85). Lazy-load MapLibre (1 MB) only when the map is visible. Image CDN/resizing for listing photos.
- **Accessibility:** WCAG 2.1 AA audit covering focus traps, contrast and screen-reader labels on new components.
- **Observability:** set `VITE_SENTRY_DSN`; alert on cron failures and webhook errors; uptime monitor.
- **i18n coverage:** translate the v2 feature screens, dashboard, emails, WhatsApp templates; native-speaker review of Hindi/Marathi.

**Done when:** e2e suite is green on staging, RLS tests pass, zero lint errors with `any` as error, Lighthouse ≥ 85 on home, search and listing.

---

## Phase C: Launch & learn (2–4 weeks)

1. **Supply first:** onboard 50–200 genuine Pune owners and PG operators before marketing to renters. Tools to build:
   - Admin "invite owner" flow (pre-filled sign-up link, tracks who joined).
   - CSV bulk import for PG operators with many rooms.
2. **Product analytics (PostHog):** funnel search → listing view → contact → tour → offer → tenancy; owner funnel sign-up → first listing → first enquiry.
3. **Feedback loop:** in-app feedback widget, weekly review of reports, risk flags, and search queries with zero results.
4. **Soft launch:** invite-only for 1–2 colleges/IT parks (e.g. COEP, Hinjewadi), then open up.

**Launch metrics to watch:**
- Published listings.
- % of listings with ≥ 1 enquiry in 7 days.
- Median owner reply time.
- Searches with 0 results.
- Weekly active renters.

---

## Phase D: Grow (ongoing, prioritise with Phase C data)

| Priority | Feature | Why |
|---|---|---|
| High | **Auto-translate listing descriptions** (Hindi/Marathi) | UI is translated but listings aren't |
| High | **Smart recommendations** ("homes like ones you saved", matched alerts) | Raises contact rate |
| High | **Broker / PG operator accounts** (multi-property, team members) | Biggest supply lever in Pune |
| Medium | **Owner subscription plans** (beyond one-off boosts) + GST invoicing | Recurring revenue |
| Medium | **AI photo checks** (blurry/duplicate/stock-photo detection) | Trust + quality |
| Medium | **Draw-on-map search, rent heatmaps** | Differentiator vs big portals |
| Medium | **Next city** (flip `launched` in `src/lib/cities.ts`, local content) | Only after Pune works |
| Later | **DigiLocker / Aadhaar e-KYC** for verified owners | Stronger badge |
| Later | **Deposit escrow** with a regulated partner | Needs partner agreement |
| Later | **Native app** (Capacitor wrapper of the PWA first) | Only if PWA installs show demand |

---

## Decisions needed from you

1. **Hosting the database:** move to your own Supabase project now, later, or stay on Lovable Cloud? (B2)
2. **Staging:** OK to create a separate staging project? (needed for B1)
3. **Launch scope:** which campus/IT-park clusters for the soft launch?
4. **Monetisation timing:** turn on paid boosts at launch, or stay free until supply is healthy?
5. **Priorities:** which Phase D items matter most to you?

**Suggested next step:** you do Phase A (I can walk you through each screen). In parallel, I start B1 as soon as a staging database exists.
