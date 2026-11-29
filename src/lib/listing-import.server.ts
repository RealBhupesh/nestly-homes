// Server-only: message → listing draft, using AI when configured and the
// regex parser otherwise (or when the AI call fails).

import {
  IMPORT_AI_SYSTEM,
  parseListingMessage,
  sanitizeAiDraft,
  type ImportedDraft,
} from "@/lib/listing-import";

export interface ExtractResult {
  draft: ImportedDraft;
  source: "ai" | "parser";
  /** Set when AI was configured but failed and we fell back. */
  aiError?: string;
}

export async function extractDraft(text: string, imageUrls: string[] = []): Promise<ExtractResult> {
  const fallback = parseListingMessage(text);
  const { isAiConfigured, chatCompletion, parseModelJson } = await import("@/lib/ai.server");
  if (!isAiConfigured()) return { draft: fallback, source: "parser" };
  try {
    const today = new Date().toISOString().slice(0, 10);
    const raw = await chatCompletion({
      json: true,
      timeoutMs: 30_000,
      messages: [
        { role: "system", content: IMPORT_AI_SYSTEM },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Today is ${today}. Owner's message:\n"""\n${text.slice(0, 4000)}\n"""`,
            },
            ...imageUrls.slice(0, 4).map((url) => ({ type: "image_url", image_url: { url } })),
          ],
        },
      ],
    });
    const parsed = parseModelJson(raw);
    if (Object.keys(parsed).length === 0) return { draft: fallback, source: "parser" };
    return { draft: sanitizeAiDraft(parsed, fallback), source: "ai" };
  } catch (err) {
    return {
      draft: fallback,
      source: "parser",
      aiError: err instanceof Error ? err.message : "AI request failed",
    };
  }
}
