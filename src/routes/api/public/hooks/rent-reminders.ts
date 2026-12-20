import { createFileRoute } from "@tanstack/react-router";

// Daily rent reminder job (Vercel Cron, see vercel.json).
// Auth: `Authorization: Bearer ${CRON_SECRET}`.
//
//   curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/public/hooks/rent-reminders
//
// Emails the tenant of every active tenancy whose due day is 3 days from today
// (India time), unless rent for that month is already recorded. Each tenancy
// gets at most one reminder per period (tenancies.last_reminder_period).

interface Row {
  id: string;
  tenant_email: string;
  tenant_name: string;
  landlord_name: string;
  property_address: string;
  rent: number;
  due_day: number;
  start_date: string;
  end_date: string | null;
  owner_upi_id: string | null;
  last_reminder_period: string | null;
}

async function run(request: Request): Promise<Response> {
  const { isCronAuthorized, jsonResponse, getAdminDb, isMissingRelation } =
    await import("@/lib/money-db");
  if (!(await isCronAuthorized(request))) {
    if (!process.env.CRON_SECRET) console.error("[rent-reminders] CRON_SECRET is not set.");
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const { reminderTarget, dueDateFor, periodOfDate, periodLabel } = await import("@/lib/rent-math");
  const { sendEmail, renderEmail, escapeHtml, absoluteSiteUrl } = await import("@/lib/email");

  const target = reminderTarget(new Date(), 3);
  const db = await getAdminDb();
  const { fetchAllRows } = await import("@/lib/db-paging");
  const { data, error } = await fetchAllRows<Row>(
    (from, to) =>
      db
        .from("tenancies")
        .select(
          "id, tenant_email, tenant_name, landlord_name, property_address, rent, due_day, start_date, end_date, owner_upi_id, last_reminder_period",
        )
        .eq("status", "active")
        .eq("due_day", target.day)
        .order("id", { ascending: true })
        .range(from, to),
    { label: "rent-reminders tenancies" },
  );
  if (error) {
    if (isMissingRelation(error)) return jsonResponse({ ok: true, skipped: "tables missing" });
    console.error("[rent-reminders] query failed:", error.message);
    return jsonResponse({ error: "Query failed" }, 500);
  }
  const rows = ((data ?? []) as Row[]).filter(
    (t) =>
      t.last_reminder_period !== target.period &&
      periodOfDate(t.start_date) <= target.period &&
      (!t.end_date || periodOfDate(t.end_date) >= target.period),
  );

  let paid = new Set<string>();
  if (rows.length) {
    const p = await db
      .from("rent_payments")
      .select("tenancy_id")
      .eq("period", target.period)
      .in(
        "tenancy_id",
        rows.map((r) => r.id),
      );
    if (p.error) {
      console.error("[rent-reminders] payments query failed:", p.error.message);
      return jsonResponse({ error: "Query failed" }, 500);
    }
    paid = new Set((p.data ?? []).map((x) => (x as { tenancy_id: string }).tenancy_id));
  }

  let emailed = 0;
  for (const t of rows) {
    if (paid.has(t.id)) continue;
    const url = absoluteSiteUrl(`/dashboard/rent/${t.id}`);
    const due = dueDateFor(target.period, t.due_day);
    const amount = `₹${t.rent.toLocaleString("en-IN")}`;
    const ok = await sendEmail({
      to: t.tenant_email,
      subject: `Rent of ${amount} is due on ${due}`,
      html: renderEmail({
        heading: `Rent for ${periodLabel(target.period)} is due in 3 days`,
        bodyHtml: `<p>Hi ${escapeHtml(t.tenant_name)},</p><p>A reminder that rent of <strong>${escapeHtml(amount)}</strong> for ${escapeHtml(t.property_address)} is due on <strong>${escapeHtml(due)}</strong>.</p>${t.owner_upi_id ? `<p>You can pay ${escapeHtml(t.landlord_name)} directly by UPI from Nestly, then record the UTR reference so they can confirm it.</p>` : ""}<p style="color:#6b7280">Nestly never holds rent money; payments go straight to your landlord.</p>`,
        cta: { label: "Pay rent", url },
        footer: "You're getting this because your landlord set up rent tracking on Nestly.",
      }),
      text: `Rent of ${amount} for ${t.property_address} is due on ${due}. ${url}`,
    });
    if (ok) emailed++;
    // Record even when email isn't configured, so a retry later today doesn't spam.
    await db.from("tenancies").update({ last_reminder_period: target.period }).eq("id", t.id);
  }

  return jsonResponse({
    ok: true,
    targetDay: target.day,
    period: target.period,
    due: rows.length,
    alreadyPaid: paid.size,
    emailed,
  });
}

export const Route = createFileRoute("/api/public/hooks/rent-reminders")({
  server: {
    handlers: {
      GET: async ({ request }) => run(request),
      POST: async ({ request }) => run(request),
    },
  },
});
