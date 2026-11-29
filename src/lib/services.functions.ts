import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  SERVICES,
  SERVICE_IDS,
  SERVICE_REQUEST_STATUSES,
  getService,
  type ServiceId,
  type ServiceRequestStatus,
} from "@/lib/services-catalog";
import {
  assertAdmin,
  dbError,
  getAdminDb,
  isMissingRelation,
  logAudit,
  serverEnv,
} from "@/lib/money-db";

// Move-in services as honest lead flows: requests are stored and emailed to
// the team. Optional partner URLs (env) add an outbound booking link.

function safeHttpsUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Public: partner links per service (null when not configured). */
export const getServicePartnerLinks = createServerFn({ method: "GET" }).handler(
  async (): Promise<Record<ServiceId, string | null>> => {
    const out = {} as Record<ServiceId, string | null>;
    for (const s of SERVICES)
      out[s.id] = s.partnerEnv ? safeHttpsUrl(serverEnv(s.partnerEnv)) : null;
    return out;
  },
);

const requestSchema = z.object({
  service: z.enum(SERVICE_IDS),
  city: z.string().trim().min(1).max(80),
  area: z.string().trim().max(120).optional().nullable(),
  preferredDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  contactPhone: z
    .string()
    .trim()
    .regex(/^[+0-9 ()-]{7,20}$/, "Enter a valid phone number")
    .optional()
    .nullable(),
  contactEmail: z.string().trim().email().max(254).optional().nullable(),
  // Honeypot: real users never fill this.
  website: z.string().max(0).optional(),
});

export const submitServiceRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => requestSchema.parse(input))
  .handler(async ({ data, context }) => {
    if (!data.contactPhone && !data.contactEmail)
      throw new Error("Add a phone number or email so we can reach you.");
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(
      `service-req:${context.userId}`,
      8,
      3600,
      "You've sent several requests recently. Please try again later.",
    );
    const def = getService(data.service)!;
    const db = await getAdminDb();
    const { data: row, error } = await db
      .from("service_requests")
      .insert({
        user_id: context.userId,
        service: data.service,
        city: data.city,
        area: data.area || null,
        preferred_date: def.wantsDate ? data.preferredDate || null : null,
        details: { notes: data.notes || null, mode: def.mode },
        contact_phone: data.contactPhone || null,
        contact_email: data.contactEmail || null,
      })
      .select("id")
      .single();
    if (error) throw dbError(error, "Couldn't send your request. Please try again.");

    const to = serverEnv("SERVICES_NOTIFY_EMAIL");
    if (to) {
      const { sendEmail, renderEmail, escapeHtml, absoluteSiteUrl } = await import("@/lib/email");
      const lines = [
        ["Service", def.title + (def.mode === "waitlist" ? " (waitlist)" : "")],
        ["City / area", `${data.city}${data.area ? ` · ${data.area}` : ""}`],
        ["Preferred date", data.preferredDate || "—"],
        ["Phone", data.contactPhone || "—"],
        ["Email", data.contactEmail || "—"],
        ["Notes", data.notes || "—"],
      ];
      await sendEmail({
        to,
        subject: `New ${def.mode === "waitlist" ? "waitlist signup" : "service request"}: ${def.title}`,
        html: renderEmail({
          heading: `New request: ${def.title}`,
          bodyHtml: `<table style="font-size:14px">${lines
            .map(
              ([k, v]) =>
                `<tr><td style="padding:2px 12px 2px 0;color:#6b7280">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`,
            )
            .join("")}</table>`,
          cta: { label: "Open in admin", url: absoluteSiteUrl("/admin/services") },
          footer: "Internal notification.",
        }),
        replyTo: data.contactEmail || undefined,
      });
    }
    return { ok: true, id: (row as { id: string }).id };
  });

export interface ServiceRequestRow {
  id: string;
  user_id: string | null;
  service: ServiceId;
  city: string;
  area: string | null;
  preferred_date: string | null;
  details: { notes?: string | null; mode?: string } | null;
  contact_phone: string | null;
  contact_email: string | null;
  status: ServiceRequestStatus;
  admin_note: string | null;
  created_at: string;
}

export const listMyServiceRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ unavailable: boolean; rows: ServiceRequestRow[] }> => {
    const db = await getAdminDb();
    const { data, error } = await db
      .from("service_requests")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) {
      if (isMissingRelation(error)) return { unavailable: true, rows: [] };
      throw dbError(error);
    }
    return { unavailable: false, rows: (data ?? []) as ServiceRequestRow[] };
  });

export const listServiceRequestsAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        status: z.enum([...SERVICE_REQUEST_STATUSES, "all"]).default("new"),
        service: z.enum([...SERVICE_IDS, "all"]).default("all"),
      })
      .parse(input ?? {}),
  )
  .handler(
    async ({ data, context }): Promise<{ unavailable: boolean; rows: ServiceRequestRow[] }> => {
      await assertAdmin(context);
      const db = await getAdminDb();
      let q = db
        .from("service_requests")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(300);
      if (data.status !== "all") q = q.eq("status", data.status);
      if (data.service !== "all") q = q.eq("service", data.service);
      const { data: rows, error } = await q;
      if (error) {
        if (isMissingRelation(error)) return { unavailable: true, rows: [] };
        throw dbError(error);
      }
      return { unavailable: false, rows: (rows ?? []) as ServiceRequestRow[] };
    },
  );

export const updateServiceRequestAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(SERVICE_REQUEST_STATUSES).optional(),
        adminNote: z.string().trim().max(2000).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const db = await getAdminDb();
    const patch: Record<string, unknown> = {};
    if (data.status) patch.status = data.status;
    if (data.adminNote !== undefined) patch.admin_note = data.adminNote || null;
    const { error } = await db.from("service_requests").update(patch).eq("id", data.id);
    if (error) throw dbError(error);
    await logAudit(db, context.userId, "service_request.update", "service_request", data.id, patch);
    return { ok: true };
  });
