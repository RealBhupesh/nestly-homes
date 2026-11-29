import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ImagePlus, Loader2, MessageCircle, Sparkles, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createImportedDraft, extractListingDraft } from "@/lib/listing-import.functions";
import type { ImportedDraft } from "@/lib/listing-import";
import { MAX_IMPORT_CHARS } from "@/lib/listing-import";
import { AMENITY_OPTIONS, FURNISHINGS, PROPERTY_TYPES } from "@/lib/listing-schema";
import {
  checkImageFile,
  extensionForMime,
  fitWithin,
  prepareImageForUpload,
} from "@/lib/image-upload";
import { pageHead } from "@/lib/site";

export const Route = createFileRoute("/_authenticated/dashboard/import")({
  component: ImportPage,
  head: () =>
    pageHead({
      title: "Import a listing from WhatsApp",
      description: "Paste your WhatsApp listing message and get a ready-to-review Nestly draft.",
      path: "/dashboard/import",
    }),
});

const SIGNED_URL_SECONDS = 60 * 60 * 24 * 365 * 10;
const MAX_PHOTOS = 8;
const AI_PHOTOS = 4;

const EXAMPLE = `2BHK semi-furnished flat for rent in Baner
Rent 28k, deposit 1 lakh
1050 sqft · 2 bathrooms · covered parking · lift · power backup
Available from 1st Dec. Family/working professionals preferred.`;

/** Small WebP data URL for the AI (keeps the request well under body limits). */
async function toAiDataUrl(file: File): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const { width, height } = fitWithin(bmp.width, bmp.height, 1024);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, width, height);
    bmp.close();
    const url = canvas.toDataURL("image/webp", 0.7);
    if (url.startsWith("data:image/webp")) return url.length < 700_000 ? url : null;
    const jpg = canvas.toDataURL("image/jpeg", 0.7);
    return jpg.length < 700_000 ? jpg : null;
  } catch {
    return null;
  }
}

function ImportPage() {
  const { user } = Route.useRouteContext();
  const navigate = useNavigate();
  const extract = useServerFn(extractListingDraft);
  const create = useServerFn(createImportedDraft);
  const fileRef = useRef<HTMLInputElement>(null);

  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [draft, setDraft] = useState<ImportedDraft | null>(null);
  const [source, setSource] = useState<"ai" | "parser" | null>(null);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "extract" | "create">(null);
  const [step, setStep] = useState("");

  function addFiles(list: FileList | null) {
    if (!list) return;
    const next: File[] = [];
    for (const f of Array.from(list)) {
      const c = checkImageFile(f);
      if (!c.ok) toast.error(c.reason);
      else next.push(f);
    }
    setFiles((cur) => [...cur, ...next].slice(0, MAX_PHOTOS));
    if (fileRef.current) fileRef.current.value = "";
  }

  async function runExtract() {
    if (text.trim().length < 10) {
      toast.error("Paste the full listing message first.");
      return;
    }
    setBusy("extract");
    try {
      const images = (await Promise.all(files.slice(0, AI_PHOTOS).map(toAiDataUrl))).filter(
        (x): x is string => !!x,
      );
      const res = await extract({ data: { text, images } });
      setDraft(res.draft);
      setSource(res.source);
      setAiNote(res.aiError ?? null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't read that message");
    } finally {
      setBusy(null);
    }
  }

  async function uploadPhotos(listingId: string) {
    let cover: string | null = null;
    for (let i = 0; i < files.length; i++) {
      setStep(`Uploading photo ${i + 1} of ${files.length}…`);
      const file = files[i];
      try {
        const blob = await prepareImageForUpload(file);
        const type = blob.type || file.type;
        if (!checkImageFile({ name: file.name, type, size: blob.size }).ok) continue;
        const path = `${user.id}/${listingId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extensionForMime(type)}`;
        const up = await supabase.storage
          .from("listing-photos")
          .upload(path, blob, { cacheControl: "31536000", upsert: false, contentType: type });
        if (up.error) continue;
        const { data: signed } = await supabase.storage
          .from("listing-photos")
          .createSignedUrl(path, SIGNED_URL_SECONDS);
        const url = signed?.signedUrl ?? "";
        const { error } = await supabase.from("listing_photos").insert({
          listing_id: listingId,
          owner_id: user.id,
          storage_path: path,
          url,
          position: i,
        });
        if (error) {
          await supabase.storage.from("listing-photos").remove([path]);
          continue;
        }
        cover ??= url;
      } catch {
        /* skip this photo */
      }
    }
    if (cover)
      await supabase.from("listings").update({ cover_photo_url: cover }).eq("id", listingId);
  }

  async function createDraft() {
    if (!draft) return;
    if (draft.title.trim().length < 4) {
      toast.error("Give the listing a title (at least 4 characters).");
      return;
    }
    setBusy("create");
    try {
      setStep("Creating draft…");
      const { id } = await create({ data: draft });
      if (files.length) await uploadPhotos(id);
      toast.success("Draft created — review everything, then publish when ready.");
      navigate({ to: "/dashboard/$id/edit", params: { id } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create the draft");
    } finally {
      setBusy(null);
      setStep("");
    }
  }

  const set = <K extends keyof ImportedDraft>(k: K, v: ImportedDraft[K]) =>
    setDraft((d) => (d ? { ...d, [k]: v } : d));
  const num = (v: string) => (v === "" ? null : Math.max(0, Math.round(Number(v))));

  return (
    <div className="space-y-8">
      <header className="border-b border-border/70 pb-8">
        <p className="text-[11px] tracking-wide text-ink/50">
          <Link to="/dashboard" className="hover:text-ink">
            Listings
          </Link>{" "}
          / Import
        </p>
        <h1 className="mt-2 text-3xl font-medium tracking-tight text-ink sm:text-4xl">
          Import from WhatsApp
        </h1>
        <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-ink/55">
          Paste the message you already send to groups and brokers. We'll turn it into a draft —
          nothing goes live until you review and publish it.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-4 rounded-3xl border border-border/60 bg-card p-5 sm:p-6">
          <div className="space-y-1.5">
            <div className="flex items-end justify-between">
              <Label htmlFor="wa-text" className="text-[12px] font-medium text-ink">
                Listing message
              </Label>
              <button
                type="button"
                onClick={() => setText(EXAMPLE)}
                className="text-[11.5px] text-ink/55 underline underline-offset-4 hover:text-ink"
              >
                Use an example
              </button>
            </div>
            <Textarea
              id="wa-text"
              rows={10}
              maxLength={MAX_IMPORT_CHARS}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="🏠 2BHK for rent in Wakad, ₹22k/month, deposit 60k, semi-furnished, available 1 Jan…"
            />
            <p className="text-right text-[11px] text-ink/40">
              {text.length}/{MAX_IMPORT_CHARS}
            </p>
          </div>

          <div>
            <p className="text-[12px] font-medium text-ink">Photos (optional)</p>
            <p className="text-[11.5px] text-ink/50">
              Up to {MAX_PHOTOS}. They're added to the draft; the first {AI_PHOTOS} also help the AI
              fill in details.
            </p>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {files.map((f, i) => (
                <div
                  key={`${f.name}-${i}`}
                  className="relative overflow-hidden rounded-lg border border-border/60"
                >
                  <Thumb file={f} alt={`Photo ${i + 1}`} />
                  <button
                    type="button"
                    aria-label={`Remove photo ${i + 1}`}
                    onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
                    className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-white/90 text-ink"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {files.length < MAX_PHOTOS && (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="grid aspect-square place-items-center rounded-lg border border-dashed border-border text-ink/45 hover:border-ink hover:text-ink"
                  aria-label="Add photos"
                >
                  <ImagePlus className="h-5 w-5" />
                </button>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => addFiles(e.target.files)}
            />
          </div>

          <button
            type="button"
            onClick={runExtract}
            disabled={busy !== null}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-ink px-5 py-2.5 text-[13px] font-medium text-cream transition hover:bg-ink/85 disabled:opacity-50"
          >
            {busy === "extract" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {busy === "extract" ? "Reading your message…" : draft ? "Read again" : "Read message"}
          </button>

          <div className="flex gap-2 rounded-2xl bg-muted/60 p-3 text-[11.5px] leading-relaxed text-ink/60">
            <MessageCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              If Nestly's WhatsApp number is set up for your account, you can also forward the
              message there from the phone number verified on your account — we'll reply with a link
              to the draft.
            </span>
          </div>
        </section>

        <section className="rounded-3xl border border-border/60 bg-card p-5 sm:p-6">
          {!draft ? (
            <div className="grid h-full min-h-60 place-items-center text-center">
              <div>
                <Sparkles className="mx-auto h-6 w-6 text-ink/30" />
                <p className="mt-3 text-[13px] text-ink/55">
                  The extracted details will appear here for you to check.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-medium text-ink">Check the details</h2>
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] text-ink/60">
                  {source === "ai" ? "Read by AI" : "Read by basic parser"}
                </span>
              </div>
              {source === "parser" && (
                <p className="rounded-xl bg-amber-50 p-2.5 text-[11.5px] text-amber-800">
                  {aiNote
                    ? `AI wasn't available (${aiNote}), so only rent, deposit, BHK, locality and a few basics were picked up.`
                    : "AI isn't configured, so only rent, deposit, BHK, locality and a few basics were picked up."}{" "}
                  Fill in the rest below.
                </p>
              )}

              <F label="Title" id="d-title">
                <Input
                  id="d-title"
                  value={draft.title}
                  maxLength={120}
                  onChange={(e) => set("title", e.target.value)}
                />
              </F>
              <div className="grid grid-cols-2 gap-3">
                <F label="Mode" id="d-mode">
                  <Select
                    value={draft.mode}
                    onValueChange={(v) => set("mode", v as "rent" | "sale")}
                  >
                    <SelectTrigger id="d-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="rent">For rent</SelectItem>
                      <SelectItem value="sale">For sale</SelectItem>
                    </SelectContent>
                  </Select>
                </F>
                <F label="Type" id="d-type">
                  <Select
                    value={draft.property_type}
                    onValueChange={(v) => set("property_type", v as ImportedDraft["property_type"])}
                  >
                    <SelectTrigger id="d-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PROPERTY_TYPES.map((t) => (
                        <SelectItem key={t} value={t} className="capitalize">
                          {t === "pg" ? "PG" : t}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </F>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <F label="Bedrooms (BHK)" id="d-bed">
                  <Input
                    id="d-bed"
                    type="number"
                    min={0}
                    max={20}
                    value={draft.bedrooms}
                    onChange={(e) => set("bedrooms", num(e.target.value) ?? 0)}
                  />
                </F>
                <F label="Bathrooms" id="d-bath">
                  <Input
                    id="d-bath"
                    type="number"
                    min={0}
                    max={20}
                    value={draft.bathrooms}
                    onChange={(e) => set("bathrooms", num(e.target.value) ?? 0)}
                  />
                </F>
                <F label="Area (sqft)" id="d-area">
                  <Input
                    id="d-area"
                    type="number"
                    min={0}
                    value={draft.area_sqft ?? ""}
                    onChange={(e) => set("area_sqft", num(e.target.value))}
                  />
                </F>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <F label={draft.mode === "rent" ? "Rent / month (₹)" : "Price (₹)"} id="d-price">
                  <Input
                    id="d-price"
                    type="number"
                    min={0}
                    value={draft.price_amount || ""}
                    onChange={(e) => set("price_amount", num(e.target.value) ?? 0)}
                  />
                </F>
                <F label={draft.mode === "rent" ? "Deposit (₹)" : "Booking amount (₹)"} id="d-dep">
                  <Input
                    id="d-dep"
                    type="number"
                    min={0}
                    value={draft.deposit_amount ?? ""}
                    onChange={(e) => set("deposit_amount", num(e.target.value))}
                  />
                </F>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <F label="Furnishing" id="d-furn">
                  <Select
                    value={draft.furnishing}
                    onValueChange={(v) => set("furnishing", v as ImportedDraft["furnishing"])}
                  >
                    <SelectTrigger id="d-furn">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FURNISHINGS.map((f) => (
                        <SelectItem key={f} value={f} className="capitalize">
                          {f === "semi" ? "Semi-furnished" : f}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </F>
                <F label="Available from" id="d-avail">
                  <Input
                    id="d-avail"
                    type="date"
                    value={draft.available_from ?? ""}
                    onChange={(e) => set("available_from", e.target.value || null)}
                  />
                </F>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <F label="Locality / address" id="d-addr">
                  <Input
                    id="d-addr"
                    value={draft.address_line ?? ""}
                    maxLength={240}
                    onChange={(e) => set("address_line", e.target.value || null)}
                  />
                </F>
                <F label="City" id="d-city">
                  <Input
                    id="d-city"
                    value={draft.city}
                    maxLength={80}
                    onChange={(e) => set("city", e.target.value)}
                  />
                </F>
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink/50">
                  Amenities
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {AMENITY_OPTIONS.map((a) => {
                    const on = draft.amenities.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          set(
                            "amenities",
                            on ? draft.amenities.filter((x) => x !== a) : [...draft.amenities, a],
                          )
                        }
                        className={`rounded-full border px-2.5 py-1 text-[11.5px] transition ${on ? "border-ink bg-ink text-cream" : "border-border bg-background text-ink/65 hover:border-ink"}`}
                      >
                        {a}
                      </button>
                    );
                  })}
                </div>
              </div>
              <F label="Description" id="d-desc">
                <Textarea
                  id="d-desc"
                  rows={5}
                  maxLength={4000}
                  value={draft.description}
                  onChange={(e) => set("description", e.target.value)}
                />
              </F>

              <button
                type="button"
                onClick={createDraft}
                disabled={busy !== null}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-[13px] font-medium text-primary-foreground disabled:opacity-50"
              >
                {busy === "create" && <Loader2 className="h-4 w-4 animate-spin" />}
                {busy === "create" ? step || "Creating…" : "Create draft & continue"}
              </button>
              <p className="text-center text-[11px] text-ink/45">
                Saved as a draft. You'll add the map pin and contact details next, then publish.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function F({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label
        htmlFor={id}
        className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink/50"
      >
        {label}
      </Label>
      {children}
    </div>
  );
}

function Thumb({ file, alt }: { file: File; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url ? <img src={url} alt={alt} className="aspect-square w-full object-cover" /> : null;
}
