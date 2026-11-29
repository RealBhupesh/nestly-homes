// Server-only: persist a risk flag for admin review. Never throws.
import type { SupabaseClient } from "@supabase/supabase-js";

export type RiskTargetType = "listing" | "message" | "user";

export interface RecordRiskFlagInput {
  targetType: RiskTargetType;
  targetId: string;
  score: number;
  reasons: string[];
  userId?: string | null;
}

export async function recordRiskFlag(input: RecordRiskFlagInput): Promise<{ ok: boolean }> {
  try {
    if (!input.targetId || !input.reasons?.length) return { ok: false };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as SupabaseClient;
    const { error } = await db.from("risk_flags").insert({
      target_type: input.targetType,
      target_id: String(input.targetId).slice(0, 200),
      score: Math.max(0, Math.min(100, Math.round(input.score || 0))),
      reasons: input.reasons.slice(0, 20).map((r) => String(r).slice(0, 300)),
      user_id: input.userId ?? null,
      source: "app",
    });
    if (error) {
      console.warn("[risk] could not record flag:", error.message);
      return { ok: false };
    }
    return { ok: true };
  } catch (e) {
    console.warn("[risk] recordRiskFlag failed:", e instanceof Error ? e.message : e);
    return { ok: false };
  }
}
