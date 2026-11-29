# Nestly: Launch Checklist (manual steps)

The code for Phases 0–4 of `PRODUCTION_PLAN.md` is in the repo. The steps below need **your** accounts or dashboards; code can't do them.

## 1. Apply the database migration (required, security fixes)

`supabase/migrations/20261119120000_production_hardening.sql`

The database is managed by Lovable Cloud, so apply the migration from Lovable: ask the Lovable agent to run this migration file, or paste it into Lovable Cloud's SQL editor. It is idempotent, so running it twice is safe.

Until it's applied:
- **Reporting:** users see "Reporting isn't available yet".
- **ID upload on the verify page:** fails, because the `verification-docs` bucket doesn't exist yet.
- **Direct database access:** someone bypassing the app can still abuse permissions. The app's own server code already enforces the rules.

## 2. Auth settings (Lovable Cloud → Users / Auth settings)

- **URLs:**
  - Site URL = your production URL.
  - Redirect URLs: `https://<domain>/**`, your Vercel preview URLs and `http://localhost:*/**`.
- **Google sign-in:** create an OAuth client in Google Cloud and enable the Google provider. The authorised redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`.
- **Phone OTP:** enable the Phone provider with an SMS provider (MSG91 or Twilio). Indian SMS needs DLT-registered sender ID and templates. Until then the phone tabs show "Phone sign-in isn't available yet — use email".
- **Email:** keep confirmations on and set up custom SMTP (the built-in sender is heavily rate-limited). Brand the confirm, reset-password and change-phone templates.
- **Delete the old shared demo account** `demo@nestly.app` and its data.
- **Make yourself an admin:**

  ```sql
  insert into public.user_roles (user_id, role)
  values ('<your-user-id>', 'admin');
  ```

## 3. Vercel environment variables

| Variable | Needed for |
|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID` | already set (build time) |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | public listings, sitemap, admin. **Required:** public pages show errors without the service-role key. |
| `PUBLIC_SITE_URL`, `VITE_SITE_URL` | canonical URLs, sitemap, email links |
| `CRON_SECRET` | daily saved-search alert job (Vercel Cron sends it automatically once set) |
| `RESEND_API_KEY`, `EMAIL_FROM` | email notifications (messages, tours, alerts). Without them, emails are silently skipped. |
| `AI_API_URL`, `AI_API_KEY`, `AI_MODEL` (OpenAI-compatible) or `LOVABLE_API_KEY` | AI search & listing autofill |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | shared rate limiting (falls back to per-instance memory) |
| `VITE_SENTRY_DSN` | error monitoring (optional) |

See `.env.example` for details.

## 4. Content and legal

- **Placeholders:** replace them in `src/lib/site.ts`: support email, grievance officer, legal entity name and address.
- **Lawyer review:** have `/terms` and `/privacy` reviewed.
- **Custom domain:** when you move to one, update the `Sitemap:` line in `public/robots.txt`.

## 5. Inventory

Public pages now show **only real published listings**. The 42 sample listings are gone, so the site is empty until owners post. Onboard real owners before inviting seekers.

## Known limitations

- **Login checks happen in the browser.** Visiting a protected page while signed out triggers a harmless React hydration warning before redirecting to `/auth`.
- **Saved searches** don't yet store the min-price, bedroom or place filters.
- **Search page** is rendered in the browser; home and listing pages are server-rendered.
- **Not started:** Phase 5 growth features (neighbourhood pages, benchmarking, offers, roommates, groups, Hindi/Marathi, payments).


---

# v2 features: extra setup

## A. Apply the new migrations, in this order

Apply them after `20261119120000_production_hardening.sql`. All are idempotent.

1. `20261128120200_owner_supply.sql`: PG units, referrals, verified photos, video tours, WhatsApp inbox, `listing-videos` bucket
2. `20261128120300_trust.sql`: risk flags and scam trigger, review ratings and replies, rental agreements, tenant verification
3. `20261128120400_renter_tools.sql`: offers, video-tour columns, roommates, rent groups
4. `20261128120500_money.sql`: payments, featured boosts, tenancies, rent payments, service requests
5. `20261128120600_reach.sql`: notifications, notification prefs, push subscriptions

Until each one is applied, its features show "coming soon" and the rest of the site works normally.

Note: after `trust.sql`, review writes go only through server functions.

## B. Optional integrations (each is inert until its env vars are set)

| Feature | Env vars | Also needed |
|---|---|---|
| Razorpay boosts | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay account. Webhook URL: `/api/public/hooks/razorpay`. Confirm prices/GST in `src/lib/pricing.ts`. |
| Web push | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `VITE_VAPID_PUBLIC_KEY` | Generate keys: `npx web-push generate-vapid-keys` |
| WhatsApp notifications + listing import | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_TEMPLATE_*` | Meta Business account, approved utility templates. Webhook: `/api/public/hooks/whatsapp` |
| Routed commute times | `OSRM_URL` (+ `OSRM_PROFILE_*`) | Your own OSRM server. The public demo server is not for production. |
| Service requests | `SERVICES_NOTIFY_EMAIL`, `SERVICE_*_URL` partner links | Partners (movers, cleaning, furniture). Deposit protection is a waitlist only. |
| Crons | `CRON_SECRET` (already listed) | Daily: saved-search alerts, boost expiry, rent reminders (`vercel.json`) |

## C. Human review before launch

- **Hindi and Marathi translations** (`src/lib/i18n/hi.ts`, `mr.ts`): a native speaker should review them. Wave-1 feature screens, legal pages and listing content are English only.
- **Neighbourhood descriptions and metro/campus coordinates** (`src/lib/cities.ts`): check them for accuracy.
- **Leave & licence agreement template and stamp-duty estimate**: needs a lawyer's review.
- **Tenant police-verification links**: confirm the current official portal URLs.
- **Pricing, GST, and receipt wording**: needs a CA's review.

## D. Known limits

- **Video tours:** use public meet.jit.si rooms, with no lobby or password.
- **Verified photos:** rely on device GPS and time, which can be spoofed. The wording is honest about this.
- **Offer expiry:** happens lazily, when offers are viewed.
- **Area pages:** load at most 4,000 listings per city into memory. Move this to SQL at scale.
