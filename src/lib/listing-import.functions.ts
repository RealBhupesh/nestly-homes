import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { draftToListingRow, MAX_IMPORT_CHARS, type ImportedDraft } from "@/lib/listing-import";
import { AMENITY_OPTIONS, FURNISHINGS, PROPERTY_TYPES } from "@/lib/listing-schema";

// In-app WhatsApp listing importer (/dashboard/import).
// 1) extractListingDraft: message (+ optional photos as small data URLs) → draft fields.
// 2) createImportedDraft: owner reviews/edits, then a DRAFT listing is created
//    (never published) and they continue in the normal ListingForm.

const dataUrl = z
  .string()
  .max(700_000)
  .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Unsupported image");

export const extractListingDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        text: z.string().trim().min(10, "Paste the full listing message").max(MAX_IMPORT_CHARS),
        images: z.array(dataUrl).max(4).default([]),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(
      `import:extract:${context.userId}`,
      20,
      3600,
      "You've imported a lot this hour. Please try again later.",
    );
    const { extractDraft } = await import("@/lib/listing-import.server");
    const result = await extractDraft(data.text, data.images);
    return result;
  });

const draftSchema = z.object({
  title: z.string().trim().min(4).max(120),
  description: z.string().trim().max(4000).default(""),
  mode: z.enum(["rent", "sale"]),
  property_type: z.enum(PROPERTY_TYPES),
  furnishing: z.enum(FURNISHINGS),
  bedrooms: z.coerce.number().int().min(0).max(20),
  bathrooms: z.coerce.number().int().min(0).max(20),
  area_sqft: z.coerce.number().int().min(0).max(100000).nullable(),
  price_amount: z.coerce.number().int().min(0).max(1_000_000_000),
  deposit_amount: z.coerce.number().int().min(0).max(1_000_000_000).nullable(),
  locality: z.string().trim().max(80).nullable(),
  address_line: z.string().trim().max(240).nullable(),
  city: z.string().trim().min(2).max(80),
  amenities: z.array(z.enum(AMENITY_OPTIONS)).max(AMENITY_OPTIONS.length),
  available_from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  contact_phone: z.string().trim().max(30).nullable(),
});

export const createImportedDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => draftSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(
      `import:create:${context.userId}`,
      15,
      3600,
      "You've created a lot of drafts this hour. Please try again later.",
    );
    const row = draftToListingRow(data as ImportedDraft, context.userId);
    // User-scoped client: RLS enforces owner_id = auth.uid().
    const { data: created, error } = await (context.supabase as any)
      .from("listings")
      .insert(row)
      .select("id")
      .single();
    if (error || !created) {
      console.error("[import] create draft failed:", error?.message);
      throw new Error("Could not create the draft. Please try again.");
    }
    return { id: (created as { id: string }).id };
  });
