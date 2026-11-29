import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { dbError, getAdminDb, isMissingRelation, FEATURE_UNAVAILABLE_MSG } from "@/lib/money-db";
import { VPA_REGEX } from "@/lib/upi";

// Rent tracking: tenancies + a ledger of rent payments. Nestly never holds or
// moves money — tenants pay the landlord's UPI ID directly and record the UTR;
// the landlord confirms. All writes go through the service role after explicit
// owner/tenant checks (RLS gives users read-only access to their own rows).

export type TenancyRole = "owner" | "tenant";
export type RentMethod = "upi" | "bank" | "cash" | "other";

export interface TenancyRow {
  id: string;
  listing_id: string | null;
  owner_id: string;
  tenant_id: string | null;
  tenant_name: string;
  tenant_email: string;
  landlord_name: string;
  property_address: string;
  rent: number;
  due_day: number;
  start_date: string;
  end_date: string | null;
  owner_upi_id: string | null;
  owner_pan: string | null;
  status: "active" | "ended";
  conversation_id: string | null;
  invite_sent_at: string | null;
  created_at: string;
}

export interface RentPaymentRow {
  id: string;
  tenancy_id: string;
  period: string;
  amount: number;
  paid_on: string;
  method: RentMethod;
  reference: string | null;
  marked_by: string | null;
  confirmed_by_owner: boolean;
  confirmed_at: string | null;
  created_at: string;
}

const TENANCY_COLS =
  "id, listing_id, owner_id, tenant_id, tenant_name, tenant_email, landlord_name, property_address, rent, due_day, start_date, end_date, owner_upi_id, owner_pan, status, conversation_id, invite_sent_at, created_at";

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const periodStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");

function claimsEmail(ctx: { claims?: unknown }): string | null {
  const e = (ctx.claims as { email?: string } | undefined)?.email;
  return e ? e.toLowerCase() : null;
}

async function loadTenancy(id: string): Promise<TenancyRow> {
  const db = await getAdminDb();
  const { data, error } = await db
    .from("tenancies")
    .select(TENANCY_COLS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw dbError(error);
  if (!data) throw new Error("Tenancy not found.");
  return data as unknown as TenancyRow;
}

function roleOf(t: TenancyRow, userId: string): TenancyRole | null {
  if (t.owner_id === userId) return "owner";
  if (t.tenant_id === userId) return "tenant";
  return null;
}

// ---------------------------------------------------------------------------

export interface TenancyListItem extends TenancyRow {
  role: TenancyRole;
  lastPeriodPaid: string | null;
  pendingConfirmations: number;
}

export const listMyTenancies = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ unavailable: boolean; items: TenancyListItem[] }> => {
    const db = await getAdminDb();
    const { data, error } = await db
      .from("tenancies")
      .select(TENANCY_COLS)
      .or(`owner_id.eq.${context.userId},tenant_id.eq.${context.userId}`)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      if (isMissingRelation(error)) return { unavailable: true, items: [] };
      throw dbError(error);
    }
    const rows = (data ?? []) as unknown as TenancyRow[];
    let pays: RentPaymentRow[] = [];
    if (rows.length) {
      const p = await db
        .from("rent_payments")
        .select("*")
        .in(
          "tenancy_id",
          rows.map((r) => r.id),
        )
        .order("period", { ascending: false })
        .limit(2000);
      if (p.error) {
        if (isMissingRelation(p.error)) return { unavailable: true, items: [] };
        throw dbError(p.error);
      }
      pays = (p.data ?? []) as RentPaymentRow[];
    }
    return {
      unavailable: false,
      items: rows.map((t) => {
        const mine = pays.filter((x) => x.tenancy_id === t.id);
        return {
          ...t,
          role: roleOf(t, context.userId)!,
          lastPeriodPaid: mine.find((x) => x.confirmed_by_owner)?.period ?? null,
          pendingConfirmations: mine.filter((x) => !x.confirmed_by_owner).length,
        };
      }),
    };
  });

export const getTenancy = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ tenancyId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = await getAdminDb();
    const probe = await db
      .from("tenancies")
      .select(TENANCY_COLS)
      .eq("id", data.tenancyId)
      .maybeSingle();
    if (probe.error) {
      if (isMissingRelation(probe.error)) return { unavailable: true as const };
      throw dbError(probe.error);
    }
    const t = probe.data as unknown as TenancyRow | null;
    if (!t) throw new Error("Tenancy not found.");
    const role = roleOf(t, context.userId);
    if (!role) {
      // Possibly an invited tenant who hasn't claimed it yet. Only reveal
      // anything to the invited email address.
      if (t.tenant_id || claimsEmail(context) !== t.tenant_email.toLowerCase())
        throw new Error("Tenancy not found.");
      return {
        unavailable: false as const,
        claimable: true as const,
        landlordName: t.landlord_name,
        propertyAddress: t.property_address,
      };
    }
    const p = await db
      .from("rent_payments")
      .select("*")
      .eq("tenancy_id", t.id)
      .order("period", { ascending: false })
      .limit(600);
    if (p.error) throw dbError(p.error);
    return {
      unavailable: false as const,
      claimable: false as const,
      role,
      tenancy: t,
      payments: (p.data ?? []) as RentPaymentRow[],
    };
  });

/** Prefill a new tenancy from an inbox conversation the caller owns. */
export const getTenancyPrefill = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ conversationId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = await getAdminDb();
    const { data: conv, error } = await db
      .from("conversations")
      .select("id, listing_id, seeker_id, owner_id")
      .eq("id", data.conversationId)
      .maybeSingle();
    if (error || !conv) throw new Error("Conversation not found.");
    const c = conv as { id: string; listing_id: string; seeker_id: string; owner_id: string };
    if (String(c.owner_id) !== context.userId) throw new Error("Only the owner can do this.");

    const [listing, seekerProfile, ownerProfile, seekerUser] = await Promise.all([
      db
        .from("listings")
        .select("id, title, address_line, city, price_amount")
        .eq("id", c.listing_id)
        .maybeSingle(),
      db.from("profiles").select("display_name").eq("id", c.seeker_id).maybeSingle(),
      db.from("profiles").select("display_name").eq("id", context.userId).maybeSingle(),
      db.auth.admin.getUserById(c.seeker_id).catch(() => ({ data: { user: null } })),
    ]);
    const l = listing.data as {
      id: string;
      title: string;
      address_line: string;
      city: string;
      price_amount: number;
    } | null;
    return {
      conversationId: c.id,
      listingId: l?.id ?? null,
      listingTitle: l?.title ?? null,
      propertyAddress: l ? `${l.address_line}, ${l.city}` : "",
      rent: l?.price_amount ?? null,
      tenantName: (seekerProfile.data as { display_name?: string } | null)?.display_name ?? "",
      tenantEmail: seekerUser.data?.user?.email ?? "",
      landlordName: (ownerProfile.data as { display_name?: string } | null)?.display_name ?? "",
    };
  });

/** Owner's own listings (for the tenancy form's listing picker). */
export const listMyListingsForTenancy = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await getAdminDb();
    const { data } = await db
      .from("listings")
      .select("id, title, address_line, city, price_amount, mode")
      .eq("owner_id", context.userId)
      .order("updated_at", { ascending: false })
      .limit(200);
    return (data ?? []) as {
      id: string;
      title: string;
      address_line: string;
      city: string;
      price_amount: number;
      mode: string;
    }[];
  });

const tenancyInput = z.object({
  listingId: z.string().uuid().nullable().optional(),
  conversationId: z.string().uuid().nullable().optional(),
  tenantName: z.string().trim().min(1).max(120),
  tenantEmail: z.string().trim().toLowerCase().email().max(254),
  landlordName: z.string().trim().min(1).max(120),
  propertyAddress: z.string().trim().min(3).max(400),
  rent: z.number().int().min(1).max(10_000_000),
  dueDay: z.number().int().min(1).max(28),
  startDate: dateStr,
  endDate: dateStr.nullable().optional(),
  ownerUpiId: z
    .string()
    .trim()
    .regex(VPA_REGEX, "That doesn't look like a UPI ID (name@bank)")
    .nullable()
    .optional(),
  ownerPan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(PAN_RE, "PAN should look like ABCDE1234F")
    .nullable()
    .optional(),
  sendInvite: z.boolean().default(true),
});

export const createTenancy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => tenancyInput.parse(input))
  .handler(async ({ data, context }) => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(`tenancy-create:${context.userId}`, 20, 3600);
    if (data.endDate && data.endDate < data.startDate)
      throw new Error("End date must be after the start date.");
    const db = await getAdminDb();
    if (data.listingId) {
      const { data: l } = await db
        .from("listings")
        .select("owner_id")
        .eq("id", data.listingId)
        .maybeSingle();
      if (!l || (l as { owner_id: string }).owner_id !== context.userId)
        throw new Error("You can only link your own listing.");
    }
    if (data.conversationId) {
      const { data: c } = await db
        .from("conversations")
        .select("owner_id")
        .eq("id", data.conversationId)
        .maybeSingle();
      if (!c || String((c as { owner_id: string }).owner_id) !== context.userId)
        throw new Error("Conversation not found.");
    }
    const { data: row, error } = await db
      .from("tenancies")
      .insert({
        listing_id: data.listingId ?? null,
        conversation_id: data.conversationId ?? null,
        owner_id: context.userId,
        tenant_name: data.tenantName,
        tenant_email: data.tenantEmail,
        landlord_name: data.landlordName,
        property_address: data.propertyAddress,
        rent: data.rent,
        due_day: data.dueDay,
        start_date: data.startDate,
        end_date: data.endDate ?? null,
        owner_upi_id: data.ownerUpiId || null,
        owner_pan: data.ownerPan || null,
      })
      .select("id")
      .single();
    if (error) throw dbError(error, "Couldn't save the tenancy.");
    const id = (row as { id: string }).id;
    let invited = false;
    if (data.sendInvite) invited = (await sendInviteEmail(id, context.userId)).sent;
    return { id, invited };
  });

const updateInput = z.object({
  tenancyId: z.string().uuid(),
  tenantName: z.string().trim().min(1).max(120).optional(),
  tenantEmail: z.string().trim().toLowerCase().email().max(254).optional(),
  landlordName: z.string().trim().min(1).max(120).optional(),
  propertyAddress: z.string().trim().min(3).max(400).optional(),
  rent: z.number().int().min(1).max(10_000_000).optional(),
  dueDay: z.number().int().min(1).max(28).optional(),
  endDate: dateStr.nullable().optional(),
  ownerUpiId: z.string().trim().regex(VPA_REGEX).nullable().optional(),
  ownerPan: z.string().trim().toUpperCase().regex(PAN_RE).nullable().optional(),
  status: z.enum(["active", "ended"]).optional(),
});

export const updateTenancy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => updateInput.parse(input))
  .handler(async ({ data, context }) => {
    const t = await loadTenancy(data.tenancyId);
    if (t.owner_id !== context.userId) throw new Error("Only the landlord can edit this.");
    const patch: Record<string, unknown> = {};
    if (data.tenantName !== undefined) patch.tenant_name = data.tenantName;
    if (data.tenantEmail !== undefined && data.tenantEmail !== t.tenant_email) {
      patch.tenant_email = data.tenantEmail;
      // A new email invalidates any outstanding invite.
      patch.invite_token = null;
    }
    if (data.landlordName !== undefined) patch.landlord_name = data.landlordName;
    if (data.propertyAddress !== undefined) patch.property_address = data.propertyAddress;
    if (data.rent !== undefined) patch.rent = data.rent;
    if (data.dueDay !== undefined) patch.due_day = data.dueDay;
    if (data.endDate !== undefined) {
      if (data.endDate && data.endDate < t.start_date)
        throw new Error("End date must be after the start date.");
      patch.end_date = data.endDate;
    }
    if (data.ownerUpiId !== undefined) patch.owner_upi_id = data.ownerUpiId || null;
    if (data.ownerPan !== undefined) patch.owner_pan = data.ownerPan || null;
    if (data.status !== undefined) patch.status = data.status;
    if (!Object.keys(patch).length) return { ok: true };
    const db = await getAdminDb();
    const { error } = await db.from("tenancies").update(patch).eq("id", t.id);
    if (error) throw dbError(error, "Couldn't update the tenancy.");
    return { ok: true };
  });

async function sendInviteEmail(
  tenancyId: string,
  ownerId: string,
): Promise<{ sent: boolean; url: string | null }> {
  const t = await loadTenancy(tenancyId);
  if (t.owner_id !== ownerId) throw new Error("Only the landlord can invite.");
  if (t.tenant_id) return { sent: false, url: null };
  const token = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, "");
  const db = await getAdminDb();
  const { error } = await db
    .from("tenancies")
    .update({ invite_token: token, invite_sent_at: new Date().toISOString() })
    .eq("id", t.id);
  if (error) throw dbError(error);
  const { sendEmail, renderEmail, escapeHtml, absoluteSiteUrl } = await import("@/lib/email");
  const url = absoluteSiteUrl(`/dashboard/rent/${t.id}?invite=${token}`);
  const sent = await sendEmail({
    to: t.tenant_email,
    subject: `${t.landlord_name} invited you to track rent on Nestly`,
    html: renderEmail({
      heading: "Track your rent on Nestly",
      bodyHtml: `<p>${escapeHtml(t.landlord_name)} has set up rent tracking for <strong>${escapeHtml(t.property_address)}</strong>.</p><p>You'll be able to pay by UPI straight to your landlord, record payments, and download rent receipts for HRA. Nestly never holds your money.</p><p style="color:#6b7280">Sign in with this email address (${escapeHtml(t.tenant_email)}) to accept.</p>`,
      cta: { label: "Accept invite", url },
      footer: "You're getting this because a landlord entered your email on Nestly.",
    }),
    text: `${t.landlord_name} invited you to track rent for ${t.property_address} on Nestly: ${url}`,
  });
  return { sent, url };
}

export const sendTenancyInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ tenancyId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(`tenancy-invite:${context.userId}`, 10, 3600);
    // The landlord may also share the link themselves (e.g. on WhatsApp).
    const { sent, url } = await sendInviteEmail(data.tenancyId, context.userId);
    const { isEmailConfigured } = await import("@/lib/email");
    return { sent, url, emailConfigured: isEmailConfigured() };
  });

export const claimTenancy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ tenancyId: z.string().uuid(), token: z.string().min(32).max(128) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(`tenancy-claim:${context.userId}`, 10, 3600);
    const db = await getAdminDb();
    const { data: row, error } = await db
      .from("tenancies")
      .select("id, owner_id, tenant_id, tenant_email, invite_token")
      .eq("id", data.tenancyId)
      .maybeSingle();
    if (error) throw dbError(error);
    const t = row as {
      id: string;
      owner_id: string;
      tenant_id: string | null;
      tenant_email: string;
      invite_token: string | null;
    } | null;
    if (!t) throw new Error("Invite not found.");
    if (t.tenant_id === context.userId) return { ok: true };
    if (t.owner_id === context.userId) throw new Error("You're the landlord on this tenancy.");
    if (t.tenant_id) throw new Error("This invite has already been accepted.");
    const { timingSafeEqualStr } = await import("@/lib/razorpay");
    if (!t.invite_token || !timingSafeEqualStr(t.invite_token, data.token))
      throw new Error(
        "This invite link is invalid or has expired. Ask your landlord to resend it.",
      );
    const email = claimsEmail(context);
    if (!email || email !== t.tenant_email.toLowerCase())
      throw new Error(
        `This invite was sent to a different email address. Sign in with that address, or ask your landlord to update it.`,
      );
    const upd = await db
      .from("tenancies")
      .update({ tenant_id: context.userId, invite_token: null })
      .eq("id", t.id)
      .is("tenant_id", null);
    if (upd.error) throw dbError(upd.error);
    return { ok: true };
  });

export const recordRentPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        tenancyId: z.string().uuid(),
        period: periodStr,
        amount: z.number().int().min(1).max(10_000_000),
        paidOn: dateStr,
        method: z.enum(["upi", "bank", "cash", "other"]),
        reference: z.string().trim().max(100).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(`rent-record:${context.userId}`, 60, 3600);
    const t = await loadTenancy(data.tenancyId);
    const role = roleOf(t, context.userId);
    if (!role) throw new Error("Not your tenancy.");
    if (data.method === "upi" && role === "tenant" && !data.reference)
      throw new Error("Add the UPI reference (UTR) so your landlord can match the payment.");
    const db = await getAdminDb();
    const existing = await db
      .from("rent_payments")
      .select("id, confirmed_by_owner")
      .eq("tenancy_id", t.id)
      .eq("period", data.period)
      .maybeSingle();
    if (existing.error) throw dbError(existing.error);
    const ex = existing.data as { id: string; confirmed_by_owner: boolean } | null;
    if (ex?.confirmed_by_owner && role === "tenant")
      throw new Error("Your landlord has already confirmed this month.");
    const isOwner = role === "owner";
    const row = {
      tenancy_id: t.id,
      period: data.period,
      amount: data.amount,
      paid_on: data.paidOn,
      method: data.method,
      reference: data.reference || null,
      marked_by: context.userId,
      confirmed_by_owner: isOwner,
      confirmed_at: isOwner ? new Date().toISOString() : null,
    };
    const res = ex
      ? await db.from("rent_payments").update(row).eq("id", ex.id)
      : await db.from("rent_payments").insert(row);
    if (res.error) throw dbError(res.error, "Couldn't record the payment.");

    if (!isOwner) {
      // Let the landlord know (best effort).
      try {
        const { sendEmail, renderEmail, escapeHtml, absoluteSiteUrl } = await import("@/lib/email");
        const { data: u } = await db.auth.admin.getUserById(t.owner_id);
        const to = u?.user?.email;
        if (to) {
          await sendEmail({
            to,
            subject: `${t.tenant_name} marked rent for ${data.period} as paid`,
            html: renderEmail({
              heading: "Please confirm a rent payment",
              bodyHtml: `<p>${escapeHtml(t.tenant_name)} recorded ₹${data.amount.toLocaleString("en-IN")} for ${escapeHtml(data.period)} (${escapeHtml(data.method.toUpperCase())}${data.reference ? `, ref ${escapeHtml(data.reference)}` : ""}).</p><p>Check your bank or UPI app, then confirm it on Nestly so it appears on rent receipts.</p>`,
              cta: { label: "Review payment", url: absoluteSiteUrl(`/dashboard/rent/${t.id}`) },
            }),
          });
        }
      } catch {
        // ignore
      }
    }
    return { ok: true, confirmed: isOwner };
  });

export const confirmRentPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ paymentId: z.string().uuid(), action: z.enum(["confirm", "reject"]) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = await getAdminDb();
    const { data: p, error } = await db
      .from("rent_payments")
      .select("id, tenancy_id, confirmed_by_owner")
      .eq("id", data.paymentId)
      .maybeSingle();
    if (error) throw dbError(error);
    if (!p) throw new Error("Payment not found.");
    const pay = p as { id: string; tenancy_id: string; confirmed_by_owner: boolean };
    const t = await loadTenancy(pay.tenancy_id);
    if (t.owner_id !== context.userId) throw new Error("Only the landlord can confirm payments.");
    if (data.action === "confirm") {
      const u = await db
        .from("rent_payments")
        .update({ confirmed_by_owner: true, confirmed_at: new Date().toISOString() })
        .eq("id", pay.id);
      if (u.error) throw dbError(u.error);
    } else {
      const d = await db.from("rent_payments").delete().eq("id", pay.id);
      if (d.error) throw dbError(d.error);
    }
    return { ok: true };
  });

export { FEATURE_UNAVAILABLE_MSG };
