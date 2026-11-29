import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { BedDouble, Loader2, Plus, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  getMyListingUnits,
  saveListingUnits,
  SHARING_BEDS,
  SHARING_LABEL,
  SHARING_TYPES,
  type ListingUnit,
  type SharingType,
} from "@/lib/listing-units.functions";
import { FEATURE_SOON, isUnavailable } from "@/lib/supply-db";
import { NeedsDraft } from "./NeedsDraft";

type Draft = Omit<ListingUnit, "id" | "listing_id" | "sort"> & { id?: string; key: string };

const newKey = () => Math.random().toString(36).slice(2, 10);

function blank(index: number): Draft {
  return {
    key: newKey(),
    label: `Room ${index + 1}`,
    sharing: "double",
    beds_total: 2,
    beds_available: 2,
    rent_per_bed: 0,
    deposit: null,
    attached_bath: false,
    ac: false,
    notes: null,
  };
}

interface Props {
  listingId?: string;
  /** Creates the draft listing if needed and returns its id. */
  ensureListing: () => Promise<string>;
  onUnitsChange?: (count: number) => void;
}

/** Owner editor for PG / room-level inventory (rooms, sharing, beds, rent per bed). */
export function UnitsManager({ listingId, ensureListing, onUnitsChange }: Props) {
  const load = useServerFn(getMyListingUnits);
  const save = useServerFn(saveListingUnits);
  const [rows, setRows] = useState<Draft[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "unavailable" | "error">(
    listingId ? "loading" : "ready",
  );
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!listingId) return;
    let alive = true;
    setState("loading");
    load({ data: { listingId } })
      .then((res) => {
        if (!alive) return;
        if (isUnavailable(res)) return setState("unavailable");
        setRows(res.units.map((u) => ({ ...u, key: u.id })));
        onUnitsChange?.(res.units.length);
        setState("ready");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId]);

  const patch = (key: string, p: Partial<Draft>) => {
    setDirty(true);
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    setDirty(true);
    setRows((rs) => {
      const copy = [...rs];
      [copy[i], copy[j]] = [copy[j], copy[i]];
      return copy;
    });
  };

  async function persist() {
    setSaving(true);
    try {
      if (!listingId) return;
      const id = listingId;
      const res = await save({
        data: {
          listingId: id,
          units: rows.map((r) => ({
            id: r.id,
            label: r.label,
            sharing: r.sharing,
            beds_total: r.beds_total,
            beds_available: Math.min(r.beds_available, r.beds_total),
            rent_per_bed: r.rent_per_bed,
            deposit: r.deposit,
            attached_bath: r.attached_bath,
            ac: r.ac,
            notes: r.notes,
          })),
        },
      });
      if (isUnavailable(res)) {
        setState("unavailable");
        return;
      }
      setRows(res.units.map((u) => ({ ...u, key: u.id })));
      onUnitsChange?.(res.units.length);
      setDirty(false);
      toast.success("Rooms saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save rooms");
    } finally {
      setSaving(false);
    }
  }

  const totals = rows.reduce(
    (a, r) => ({
      beds: a.beds + r.beds_total,
      free: a.free + Math.min(r.beds_available, r.beds_total),
    }),
    { beds: 0, free: 0 },
  );

  return (
    <div className="border-t border-black/[0.08] pt-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-md">
          <p className="text-[10px] font-medium uppercase tracking-[0.2em] text-black/45">
            Rooms & beds · recommended for PGs
          </p>
          <h4 className="mt-1.5 text-[16px] font-medium leading-snug text-black">
            Bed availability
          </h4>
          <p className="mt-1 text-[12.5px] leading-relaxed text-black/55">
            List each room with its sharing type and free beds. Seekers see live availability and
            "from ₹X/bed" on your listing. Update beds as they fill up.
          </p>
        </div>
        {rows.length > 0 && (
          <span className="shrink-0 text-[11px] tabular-nums text-black/50">
            {totals.free}/{totals.beds} beds free
          </span>
        )}
      </div>

      {!listingId && <NeedsDraft what="rooms and beds" ensureListing={ensureListing} />}

      {state === "loading" && (
        <p className="flex items-center gap-2 text-[12.5px] text-black/50">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading rooms…
        </p>
      )}
      {state === "unavailable" && (
        <p className="rounded-xl border border-dashed border-black/15 bg-white p-4 text-[12.5px] text-black/55">
          {FEATURE_SOON}
        </p>
      )}
      {state === "error" && (
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-[12.5px] text-red-700">
          Couldn't load rooms. Refresh to try again.
        </p>
      )}

      {listingId && state === "ready" && (
        <div className="space-y-3">
          {rows.length === 0 && (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-black/15 bg-white p-6 text-center">
              <BedDouble className="mb-2 h-5 w-5 text-black/30" strokeWidth={1.5} />
              <p className="text-[13px] text-black/60">No rooms added yet.</p>
            </div>
          )}
          {rows.map((r, i) => (
            <fieldset
              key={r.key}
              className="rounded-xl border border-black/10 bg-white p-4"
              aria-label={r.label || `Room ${i + 1}`}
            >
              <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr]">
                <div className="space-y-1">
                  <Label
                    htmlFor={`u-label-${r.key}`}
                    className="text-[10.5px] uppercase tracking-[0.14em] text-black/50"
                  >
                    Room name
                  </Label>
                  <Input
                    id={`u-label-${r.key}`}
                    value={r.label}
                    maxLength={60}
                    onChange={(e) => patch(r.key, { label: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10.5px] uppercase tracking-[0.14em] text-black/50">
                    Sharing
                  </Label>
                  <Select
                    value={r.sharing}
                    onValueChange={(v) => {
                      const s = v as SharingType;
                      const beds = SHARING_BEDS[s];
                      patch(r.key, {
                        sharing: s,
                        beds_total: beds,
                        beds_available: Math.min(r.beds_available, beds),
                      });
                    }}
                  >
                    <SelectTrigger aria-label="Sharing type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SHARING_TYPES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {SHARING_LABEL[s]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <NumField
                  id={`u-total-${r.key}`}
                  label="Beds"
                  value={r.beds_total}
                  min={1}
                  max={12}
                  onChange={(n) =>
                    patch(r.key, {
                      beds_total: n ?? 1,
                      beds_available: Math.min(r.beds_available, n ?? 1),
                    })
                  }
                />
                <NumField
                  id={`u-free-${r.key}`}
                  label="Free beds"
                  value={r.beds_available}
                  min={0}
                  max={r.beds_total}
                  onChange={(n) => patch(r.key, { beds_available: Math.min(n ?? 0, r.beds_total) })}
                />
                <NumField
                  id={`u-rent-${r.key}`}
                  label="Rent / bed (₹)"
                  value={r.rent_per_bed || null}
                  min={0}
                  onChange={(n) => patch(r.key, { rent_per_bed: n ?? 0 })}
                />
                <NumField
                  id={`u-dep-${r.key}`}
                  label="Deposit (₹)"
                  value={r.deposit}
                  min={0}
                  onChange={(n) => patch(r.key, { deposit: n })}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                <label className="inline-flex items-center gap-2 text-[12.5px] text-black/70">
                  <Switch
                    checked={r.attached_bath}
                    onCheckedChange={(v) => patch(r.key, { attached_bath: v })}
                  />
                  Attached bath
                </label>
                <label className="inline-flex items-center gap-2 text-[12.5px] text-black/70">
                  <Switch checked={r.ac} onCheckedChange={(v) => patch(r.key, { ac: v })} />
                  AC
                </label>
                <div className="ml-auto flex items-center gap-1">
                  <IconBtn label="Move up" onClick={() => move(i, -1)} disabled={i === 0}>
                    <ArrowUp className="h-3.5 w-3.5" />
                  </IconBtn>
                  <IconBtn
                    label="Move down"
                    onClick={() => move(i, 1)}
                    disabled={i === rows.length - 1}
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </IconBtn>
                  <IconBtn
                    label={`Remove ${r.label || "room"}`}
                    onClick={() => {
                      setDirty(true);
                      setRows((rs) => rs.filter((x) => x.key !== r.key));
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-red-600" />
                  </IconBtn>
                </div>
              </div>
              <Input
                className="mt-3"
                value={r.notes ?? ""}
                maxLength={300}
                placeholder="Notes (optional) — e.g. girls only, window side, study table"
                aria-label="Room notes"
                onChange={(e) => patch(r.key, { notes: e.target.value || null })}
              />
            </fieldset>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                setDirty(true);
                setRows((rs) => [...rs, blank(rs.length)]);
              }}
              disabled={rows.length >= 60}
              className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-black transition hover:border-black disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" /> Add room
            </button>
            {(dirty || rows.length > 0) && (
              <button
                type="button"
                onClick={persist}
                disabled={saving || !dirty}
                className="inline-flex items-center gap-1.5 rounded-full bg-black px-4 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-black/85 disabled:opacity-40"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {dirty ? "Save rooms" : "Saved"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function NumField({
  id,
  label,
  value,
  min,
  max,
  onChange,
}: {
  id: string;
  label: string;
  value: number | null;
  min?: number;
  max?: number;
  onChange: (n: number | null) => void;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-[10.5px] uppercase tracking-[0.14em] text-black/50">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value ?? ""}
        onChange={(e) =>
          onChange(e.target.value === "" ? null : Math.max(min ?? 0, Number(e.target.value)))
        }
      />
    </div>
  );
}

function IconBtn({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="grid h-8 w-8 place-items-center rounded-full text-black/60 transition hover:bg-black/[0.05] hover:text-black disabled:opacity-30"
    >
      {children}
    </button>
  );
}
