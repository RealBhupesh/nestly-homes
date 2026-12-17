import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/integrations/supabase/types";

// Exercise the actual handler and Supabase query builder with a synthetic,
// in-process PostgREST transport. No deployment, network or real accounts.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (fn: unknown) => fn,
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import {
  listMyBookings,
  setBookingStatus,
  type TourBookingRow,
  type TourBookingWithTime,
} from "@/lib/tours.functions";

const OWNER = "11111111-1111-4111-8111-111111111111";
const SEEKER = "22222222-2222-4222-8222-222222222222";
const KNOWN_SLOT = "33333333-3333-4333-8333-333333333333";
const HIDDEN_SLOT = "44444444-4444-4444-8444-444444444444";
const SLOT_TIME = { starts_at: "2030-09-01T03:30:00Z", ends_at: "2030-09-01T04:00:00Z" };
const PROPOSED = "2030-09-02T03:30:00Z";

const SAMPLE: TourBookingRow = {
  id: "booking-1",
  slot_id: KNOWN_SLOT,
  listing_id: "synthetic-listing",
  listing_title: "Synthetic property",
  owner_id: OWNER,
  seeker_id: SEEKER,
  status: "confirmed",
  party_size: 1,
  note: null,
  seeker_name: null,
  seeker_phone: null,
  proposed_at: null,
  created_at: "2030-08-01T03:30:00Z",
  updated_at: "2030-08-01T03:30:00Z",
};
const ROWS: TourBookingRow[] = [
  SAMPLE,
  { ...SAMPLE, id: "booking-2", slot_id: null, proposed_at: PROPOSED },
  { ...SAMPLE, id: "booking-3", slot_id: HIDDEN_SLOT },
];

function fixture({ legacy = false, fail = false } = {}) {
  const requests: { path: string; search: URLSearchParams; method: string }[] = [];
  const supabase = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        requests.push({ path: url.pathname, search: url.searchParams, method: init?.method ?? "" });
        if (url.pathname === "/rest/v1/tour_slots") {
          // Current main requests slot times separately. Keep this mock route
          // so the round-trip regression fails on the extra read itself.
          return Response.json([{ id: KNOWN_SLOT, ...SLOT_TIME }]);
        }
        if (url.pathname !== "/rest/v1/tour_bookings") throw new Error("Unexpected fixture path");
        const select = url.searchParams.get("select") ?? "";
        if (fail)
          return Response.json(
            { message: "Synthetic request rejected", code: "42501" },
            { status: 403 },
          );
        if (legacy && select.includes("meeting_url"))
          return Response.json(
            { message: "column tour_bookings.meeting_url does not exist", code: "42703" },
            { status: 400 },
          );
        const rows = legacy
          ? ROWS
          : ROWS.map((row) => ({
              ...row,
              tour_mode: "video",
              meeting_url: "https://fixture.invalid/room",
            }));
        const includesSlot = select.includes(
          "scheduled_slot:tour_slots!tour_bookings_slot_id_fkey(starts_at,ends_at)",
        );
        return Response.json(
          rows.map((row) =>
            includesSlot
              ? { ...row, scheduled_slot: row.slot_id === KNOWN_SLOT ? SLOT_TIME : null }
              : row,
          ),
        );
      },
    },
  });
  // ServerFn middleware is replaced above; its context is supplied directly.
  const handler = listMyBookings as unknown as (args: {
    context: { supabase: SupabaseClient<Database>; userId: string };
  }) => Promise<TourBookingWithTime[]>;
  return { read: () => handler({ context: { supabase, userId: SEEKER } }), requests };
}

describe("dashboard tour booking reads", () => {
  it("keeps bookings and calendar times in one PostgREST read", async () => {
    const fb = fixture();
    const returned = await fb.read();
    expect(returned.map((b) => b.id)).toEqual(ROWS.map((b) => b.id));
    expect(returned[0]).toMatchObject({
      slot_starts_at: SLOT_TIME.starts_at,
      slot_ends_at: SLOT_TIME.ends_at,
      tour_mode: "video",
      meeting_url: "https://fixture.invalid/room",
    });
    expect(returned[1]).toMatchObject({
      proposed_at: PROPOSED,
      slot_starts_at: null,
      slot_ends_at: null,
    });
    expect(returned[2]).toMatchObject({
      slot_id: HIDDEN_SLOT,
      slot_starts_at: null,
      slot_ends_at: null,
    });
    expect(returned[0]).not.toHaveProperty("scheduled_slot");
    expect(fb.requests.map(({ path }) => path)).toEqual(["/rest/v1/tour_bookings"]);
    expect(fb.requests[0].method).toBe("GET");
    expect(fb.requests[0].search.get("order")).toBe("created_at.desc");
    expect(fb.requests[0].search.get("limit")).toBe("200");
  });

  it("retains slot times when the video columns have not been migrated", async () => {
    const fb = fixture({ legacy: true });
    const rows = await fb.read();
    expect(rows[0]).toMatchObject({
      slot_starts_at: SLOT_TIME.starts_at,
      slot_ends_at: SLOT_TIME.ends_at,
    });
    expect(rows[0]).not.toHaveProperty("meeting_url");
    expect(fb.requests.map(({ path }) => path)).toEqual([
      "/rest/v1/tour_bookings",
      "/rest/v1/tour_bookings",
    ]);
    expect(fb.requests[0].search.get("select")).toContain("meeting_url");
    expect(fb.requests[1].search.get("select")).not.toContain("meeting_url");
  });

  it("propagates permission errors without retrying or guessing slot times", async () => {
    const fb = fixture({ fail: true });
    await expect(fb.read()).rejects.toThrow("Synthetic request rejected");
    expect(fb.requests).toHaveLength(1);
  });
});

const notification = vi.hoisted(() => ({
  postBookingMessage: vi.fn(async (_payload: unknown) => undefined),
  notifyTourEvent: vi.fn(async (_payload: unknown) => undefined),
  tourMessageBody: vi.fn(() => "Synthetic tour notification"),
}));
vi.mock("@/lib/notify.server", () => notification);

function statusFixture({
  alreadyCancelled = false,
  cancelBeforePatch = false,
  userId = OWNER,
} = {}) {
  vi.clearAllMocks();
  let stored: TourBookingRow = {
    ...SAMPLE,
    id: "55555555-5555-4555-8555-555555555555",
    slot_id: null,
    proposed_at: PROPOSED,
    status: alreadyCancelled ? "cancelled" : "requested",
  };
  const requests: { method: string; query: URLSearchParams }[] = [];
  const supabase = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname !== "/rest/v1/tour_bookings") throw new Error("Unexpected fixture path");
        const method = init?.method ?? "";
        requests.push({ method, query: url.searchParams });
        if (method === "GET") return Response.json(stored);
        if (method !== "PATCH") throw new Error("Unexpected fixture method");
        if (cancelBeforePatch)
          stored = { ...stored, status: "cancelled", updated_at: "2030-08-02T03:30:00Z" };

        const expectedStatus = url.searchParams.get("status");
        const expectedUpdate = url.searchParams.get("updated_at");
        const matches =
          (!expectedStatus || expectedStatus === `eq.${stored.status}`) &&
          (!expectedUpdate || expectedUpdate === `eq.${stored.updated_at}`);
        const patch = JSON.parse(String(init?.body)) as Pick<TourBookingRow, "status">;
        if (matches) stored = { ...stored, status: patch.status };
        if (!url.searchParams.has("select")) return new Response(null, { status: 204 });
        return Response.json(matches ? [{ id: stored.id }] : []);
      },
    },
  });
  const handler = setBookingStatus as unknown as (args: {
    context: { supabase: SupabaseClient<Database>; userId: string };
    data: {
      bookingId: string;
      status: "confirmed" | "cancelled";
      expectedStatus?: TourBookingRow["status"];
    };
  }) => Promise<{ ok: boolean }>;
  return {
    change: (status: "confirmed" | "cancelled", expectedStatus?: TourBookingRow["status"]) =>
      handler({
        context: { supabase, userId },
        data: { bookingId: stored.id, status, expectedStatus },
      }),
    requests,
    status: () => stored.status,
  };
}

describe("tour status races", () => {
  it("does not confirm a booking that a renter cancelled after the owner read it", async () => {
    const fb = statusFixture({ cancelBeforePatch: true });
    expect(await fb.change("confirmed", "requested")).toEqual({ ok: false, reason: "stale" });
    expect(fb.status()).toBe("cancelled");
    expect(fb.requests.map((request) => request.method)).toEqual(["GET", "PATCH"]);
    expect(fb.requests[1].query.get("status")).toBe("eq.requested");
    expect(fb.requests[1].query.get("updated_at")).toBe(`eq.${SAMPLE.updated_at}`);
    expect(notification.postBookingMessage).not.toHaveBeenCalled();
    expect(notification.notifyTourEvent).not.toHaveBeenCalled();
  });

  it("does not write if the owner dashboard has not seen the cancellation", async () => {
    const fb = statusFixture({ alreadyCancelled: true });
    expect(await fb.change("confirmed", "requested")).toEqual({ ok: false, reason: "stale" });
    expect(fb.status()).toBe("cancelled");
    expect(fb.requests.map((request) => request.method)).toEqual(["GET"]);
    expect(notification.notifyTourEvent).not.toHaveBeenCalled();
  });

  it("rejects stale writes from older dashboards that do not check a conflict result", async () => {
    const fb = statusFixture({ cancelBeforePatch: true });
    await expect(fb.change("confirmed")).rejects.toThrow("This tour changed");
    expect(fb.status()).toBe("cancelled");
    expect(notification.notifyTourEvent).not.toHaveBeenCalled();
  });

  it("confirms an unchanged request and acknowledges a retry without notifying twice", async () => {
    const fb = statusFixture();
    expect(await fb.change("confirmed", "requested")).toEqual({ ok: true, meetingUrl: null });
    expect(await fb.change("confirmed", "requested")).toEqual({ ok: true, meetingUrl: null });
    expect(fb.status()).toBe("confirmed");
    expect(fb.requests.map((request) => request.method)).toEqual(["GET", "PATCH", "GET"]);
    expect(notification.postBookingMessage).toHaveBeenCalledTimes(1);
    expect(notification.notifyTourEvent).toHaveBeenCalledTimes(1);
  });

  it("still permits a renter to cancel their unchanged request", async () => {
    const fb = statusFixture({ userId: SEEKER });
    expect(await fb.change("cancelled", "requested")).toEqual({ ok: true, meetingUrl: null });
    expect(fb.status()).toBe("cancelled");
    expect(notification.notifyTourEvent).toHaveBeenCalledTimes(1);
  });
});
