import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { enforceRateLimit } from "@/lib/rate-limit";
import { FEATURE_UNAVAILABLE, UUID_RE, asDb, getAdminDb, isMissingRelation } from "@/lib/trust-db";
import {
  agreementDataSchema,
  defaultAgreement,
  missingForFinal,
  normalizeAgreement,
  type AgreementData,
} from "@/lib/agreement-template";

// Leave & licence agreement drafts (public.rental_agreements) and police
// tenant-verification checklists (public.tenant_verifications).
// Both use the caller's RLS-scoped client; participants are derived server-side.

export interface AgreementRow {
  id: string;
  created_by: string;
  owner_id: string | null;
  tenant_id: string | null;
  listing_id: string | null;
  conversation_id: string | null;
  title: string;
  data: AgreementData;
  status: "draft" | "final";
  created_at: string;
  updated_at: string;
}

type Unavailable = { unavailable: true };

function friendly(err: { message?: string; code?: string } | null): Error {
  if (isMissingRelation(err)) return new Error(FEATURE_UNAVAILABLE);
  return new Error("Something went wrong. Please try again.");
}

export const listMyAgreements = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ agreements: AgreementRow[] } | Unavailable> => {
    const { data, error } = await asDb(context.supabase)
      .from("rental_agreements")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingRelation(error)) return { unavailable: true };
      throw friendly(error);
    }
    return {
      agreements: ((data ?? []) as AgreementRow[]).map((a) => ({
        ...a,
        data: normalizeAgreement(a.data),
      })),
    };
  });

export const getAgreement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ agreement: AgreementRow | null } | Unavailable> => {
    const { data: row, error } = await asDb(context.supabase)
      .from("rental_agreements")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (error) {
      if (isMissingRelation(error)) return { unavailable: true };
      throw friendly(error);
    }
    if (!row) return { agreement: null };
    const a = row as AgreementRow;
    return { agreement: { ...a, data: normalizeAgreement(a.data) } };
  });

/**
 * Prefill a new agreement from a conversation the caller is part of:
 * licensor = listing owner, licensee = seeker, plus property + money terms.
 */
export const getAgreementPrefill = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ conversationId: z.string().uuid() }).parse(input))
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      data: AgreementData;
      listingId: string | null;
      conversationId: string;
      title: string;
    } | null> => {
      const user = asDb(context.supabase);
      // RLS: only participants can read the conversation.
      const { data: conv } = await user
        .from("conversations")
        .select("id, listing_id, seeker_id, owner_id, owner_name, listing_title")
        .eq("id", data.conversationId)
        .maybeSingle();
      const c = conv as {
        id: string;
        listing_id: string;
        seeker_id: string;
        owner_id: string | null;
        owner_name: string | null;
        listing_title: string | null;
      } | null;
      if (!c) return null;

      const admin = await getAdminDb();
      const [listingRes, profilesRes] = await Promise.all([
        UUID_RE.test(c.listing_id)
          ? admin
              .from("listings")
              .select(
                "id, title, address_line, city, postal_code, price_amount, deposit_amount, bedrooms, property_type, area_sqft, furnishing, amenities",
              )
              .eq("id", c.listing_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        admin
          .from("profiles")
          .select("id, display_name")
          .in("id", [c.seeker_id, c.owner_id].filter(Boolean) as string[]),
      ]);
      const l = listingRes.data as {
        title: string;
        address_line: string;
        city: string;
        postal_code: string | null;
        price_amount: number;
        deposit_amount: number | null;
        bedrooms: number;
        property_type: string;
        area_sqft: number | null;
        furnishing: string;
      } | null;
      const names = new Map(
        ((profilesRes.data ?? []) as { id: string; display_name: string | null }[]).map((p) => [
          p.id,
          p.display_name ?? "",
        ]),
      );

      const d = defaultAgreement();
      d.licensor.name = c.owner_name?.trim() || (c.owner_id ? names.get(c.owner_id) : "") || "";
      d.licensee.name = names.get(c.seeker_id) ?? "";
      if (l) {
        d.property.address = l.address_line ?? "";
        d.property.city = l.city ?? "Pune";
        d.property.pincode = l.postal_code ?? "";
        d.property.description = `${l.bedrooms} BHK ${l.property_type} (${l.furnishing})`;
        d.property.carpetAreaSqft = l.area_sqft ? String(l.area_sqft) : "";
        d.rent = l.price_amount ?? 0;
        d.deposit = l.deposit_amount ?? 0;
      }
      // If an offer was accepted in this conversation, use its agreed terms.
      // (offers table comes from the renter-tools migration; probe gracefully.)
      try {
        const { data: offer, error: offerErr } = await admin
          .from("offers")
          .select("rent, deposit, move_in, duration_months")
          .eq("conversation_id", c.id)
          .eq("status", "accepted")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const o = offerErr
          ? null
          : (offer as {
              rent: number;
              deposit: number | null;
              move_in: string | null;
              duration_months: number | null;
            } | null);
        if (o) {
          d.rent = o.rent;
          if (o.deposit != null) d.deposit = o.deposit;
          if (o.move_in) d.startDate = o.move_in;
          if (o.duration_months) d.periodMonths = Math.min(60, o.duration_months);
        }
      } catch {
        // offers not available yet
      }
      return {
        data: d,
        listingId: c.listing_id,
        conversationId: c.id,
        title: `Leave and licence — ${l?.title ?? c.listing_title ?? "Nestly home"}`.slice(0, 200),
      };
    },
  );

const saveSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(200),
  data: agreementDataSchema,
  status: z.enum(["draft", "final"]).default("draft"),
  /** Used only when creating: which side the creator is on (no conversation). */
  role: z.enum(["licensor", "licensee"]).default("licensor"),
  conversationId: z.string().uuid().optional().nullable(),
});

export const saveAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => saveSchema.parse(input))
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    await enforceRateLimit(`agreement:${context.userId}`, 60, 3600);
    if (data.status === "final") {
      const missing = missingForFinal(data.data);
      if (missing.length) throw new Error(`Fill these before finalising: ${missing.join(", ")}`);
    }
    const user = asDb(context.supabase);

    if (data.id) {
      const { data: row, error } = await user
        .from("rental_agreements")
        .update({ title: data.title, data: data.data, status: data.status })
        .eq("id", data.id)
        .select("id")
        .maybeSingle();
      if (error) throw friendly(error);
      if (!row) throw new Error("Agreement not found.");
      return { id: (row as { id: string }).id };
    }

    let ownerId: string | null = data.role === "licensor" ? context.userId : null;
    let tenantId: string | null = data.role === "licensee" ? context.userId : null;
    let listingId: string | null = null;
    let conversationId: string | null = null;
    if (data.conversationId) {
      const { data: conv } = await user
        .from("conversations")
        .select("id, listing_id, seeker_id, owner_id")
        .eq("id", data.conversationId)
        .maybeSingle();
      const c = conv as {
        id: string;
        listing_id: string;
        seeker_id: string;
        owner_id: string | null;
      } | null;
      if (c) {
        ownerId = c.owner_id;
        tenantId = c.seeker_id;
        listingId = c.listing_id;
        conversationId = c.id;
      }
    }

    const { data: row, error } = await user
      .from("rental_agreements")
      .insert({
        created_by: context.userId,
        owner_id: ownerId,
        tenant_id: tenantId,
        listing_id: listingId,
        conversation_id: conversationId,
        title: data.title,
        data: data.data,
        status: data.status,
      })
      .select("id")
      .single();
    if (error) throw friendly(error);
    return { id: (row as { id: string }).id };
  });

export const deleteAgreement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await asDb(context.supabase)
      .from("rental_agreements")
      .delete()
      .eq("id", data.id)
      .eq("created_by", context.userId);
    if (error) throw friendly(error);
    return { ok: true as const };
  });

// ---------------------------------------------------------------------------
// Tenant (police) verification checklist
// ---------------------------------------------------------------------------

export const VERIFICATION_STEPS = [
  { key: "agreement_signed", label: "Leave & licence agreement signed and registered" },
  { key: "documents_collected", label: "Collected self-attested ID + address proof and a photo" },
  { key: "form_filled", label: "Filled the tenant information form" },
  { key: "submitted", label: "Submitted online / at the local police station" },
  { key: "acknowledgement", label: "Saved the acknowledgement / reference number" },
] as const;
export type VerificationStepKey = (typeof VERIFICATION_STEPS)[number]["key"];

export interface TenantVerificationRow {
  id: string;
  user_id: string;
  agreement_id: string | null;
  tenant_name: string | null;
  property_address: string | null;
  form_data: Record<string, string>;
  checklist: Partial<Record<VerificationStepKey, boolean>>;
  status: "in_progress" | "submitted" | "completed";
  police_reference: string | null;
  created_at: string;
  updated_at: string;
}

export const listMyTenantVerifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ rows: TenantVerificationRow[] } | Unavailable> => {
    const { data, error } = await asDb(context.supabase)
      .from("tenant_verifications")
      .select("*")
      .eq("user_id", context.userId)
      .order("updated_at", { ascending: false })
      .limit(50);
    if (error) {
      if (isMissingRelation(error)) return { unavailable: true };
      throw friendly(error);
    }
    return { rows: (data ?? []) as TenantVerificationRow[] };
  });

const verificationSchema = z.object({
  id: z.string().uuid().optional(),
  agreementId: z.string().uuid().optional().nullable(),
  tenantName: z.string().trim().max(200).default(""),
  propertyAddress: z.string().trim().max(600).default(""),
  formData: z.record(z.string().max(60), z.string().max(600)).default({}),
  checklist: z.record(z.string().max(40), z.boolean()).default({}),
  status: z.enum(["in_progress", "submitted", "completed"]).default("in_progress"),
  policeReference: z.string().trim().max(120).optional().nullable(),
});

export const saveTenantVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => verificationSchema.parse(input))
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    await enforceRateLimit(`tenant-verif:${context.userId}`, 60, 3600);
    if (Object.keys(data.formData).length > 40) throw new Error("Too many fields.");
    const payload = {
      user_id: context.userId,
      agreement_id: data.agreementId ?? null,
      tenant_name: data.tenantName || null,
      property_address: data.propertyAddress || null,
      form_data: data.formData,
      checklist: data.checklist,
      status: data.status,
      police_reference: data.policeReference || null,
    };
    const user = asDb(context.supabase);
    const res = data.id
      ? await user
          .from("tenant_verifications")
          .update(payload)
          .eq("id", data.id)
          .eq("user_id", context.userId)
          .select("id")
          .maybeSingle()
      : await user.from("tenant_verifications").insert(payload).select("id").single();
    if (res.error) throw friendly(res.error);
    if (!res.data) throw new Error("Checklist not found.");
    return { id: (res.data as { id: string }).id };
  });

export const deleteTenantVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await asDb(context.supabase)
      .from("tenant_verifications")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw friendly(error);
    return { ok: true as const };
  });
