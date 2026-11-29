import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, Copy, Gift, Loader2, Share2, Sparkles } from "lucide-react";
import {
  claimReferralReward,
  getMyReferrals,
  REFERRAL_BOOST_DAYS,
  REFERRALS_PER_REWARD,
  type ReferralOverview,
} from "@/lib/referrals.functions";
import { referralShareUrl } from "@/lib/referral-client";
import { FEATURE_SOON, isUnavailable } from "@/lib/supply-db";
import { pageHead, SITE_URL } from "@/lib/site";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const Route = createFileRoute("/_authenticated/dashboard/referrals")({
  component: ReferralsPage,
  head: () =>
    pageHead({
      title: "Refer owners",
      description: "Invite other owners to Nestly and earn featured boosts.",
      path: "/dashboard/referrals",
    }),
});

function ReferralsPage() {
  const fetchOverview = useServerFn(getMyReferrals);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["my-referrals"],
    queryFn: () => fetchOverview(),
  });

  return (
    <div className="space-y-8">
      <header className="border-b border-border/70 pb-8">
        <p className="text-[11px] tracking-wide text-ink/50">Listings / Referrals</p>
        <h1 className="mt-2 text-3xl font-medium tracking-tight text-ink sm:text-4xl">
          Refer an owner
        </h1>
        <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-ink/55">
          Know someone renting out a flat or PG? Share your link. When {REFERRALS_PER_REWARD} owners
          you invite publish their first listing, you get a {REFERRAL_BOOST_DAYS}-day featured boost
          on a listing of your choice.
        </p>
      </header>

      {isLoading && (
        <div className="h-48 animate-pulse rounded-3xl border border-border/60 bg-card" />
      )}
      {isError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-[13px] text-red-700">
          Couldn't load your referrals.{" "}
          <button type="button" onClick={() => refetch()} className="underline underline-offset-4">
            Try again
          </button>
        </div>
      )}
      {data && isUnavailable(data) && (
        <div className="rounded-3xl border border-dashed border-border bg-card px-6 py-16 text-center">
          <Gift className="mx-auto h-6 w-6 text-ink/40" />
          <p className="mt-3 text-base font-medium text-ink">Referrals are almost here</p>
          <p className="mt-1 text-sm text-ink/55">{FEATURE_SOON}</p>
        </div>
      )}
      {data && !isUnavailable(data) && <Overview data={data as ReferralOverview} />}
    </div>
  );
}

function Overview({ data }: { data: ReferralOverview }) {
  const qc = useQueryClient();
  const claim = useServerFn(claimReferralReward);
  const [copied, setCopied] = useState(false);
  const [listingId, setListingId] = useState<string>(data.listings[0]?.id ?? "");
  const [claiming, setClaiming] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : SITE_URL;
  const link = referralShareUrl(origin, data.code);
  const progress = Math.min(data.progress, REFERRALS_PER_REWARD);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy — select the link and copy it manually.");
    }
  }

  async function share() {
    const text = `I list my place on Nestly — direct from owners, no brokers. Post yours free: ${link}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Nestly", text, url: link });
      } catch {
        /* cancelled */
      }
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
    }
  }

  async function doClaim() {
    if (!listingId) return;
    setClaiming(true);
    try {
      const res = await claim({ data: { listingId } });
      if (isUnavailable(res)) {
        toast.error("Featured boosts are being switched on — check back soon.");
        return;
      }
      toast.success(`Boost active until ${new Date(res.endsAt).toLocaleDateString("en-IN")}`);
      qc.invalidateQueries({ queryKey: ["my-referrals"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not claim the boost");
    } finally {
      setClaiming(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <section className="rounded-3xl border border-border/60 bg-card p-6 shadow-tactile">
        <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ink/50">Your link</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor="ref-link">
            Referral link
          </label>
          <input
            id="ref-link"
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            className="h-10 min-w-0 flex-1 rounded-full border border-border/70 bg-background px-4 text-[13px] text-ink"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={copy}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border/70 px-4 text-[13px] font-medium text-ink hover:border-ink"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={share}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-ink px-4 text-[13px] font-medium text-cream hover:bg-ink/85"
            >
              <Share2 className="h-3.5 w-3.5" /> Share
            </button>
          </div>
        </div>
        <p className="mt-3 text-[12px] text-ink/55">
          Code <span className="font-mono font-medium text-ink">{data.code}</span> · works for new
          accounts only.
        </p>

        <div className="mt-8">
          <div className="flex items-end justify-between">
            <p className="text-[13px] font-medium text-ink">Progress to your next boost</p>
            <p className="tabular text-[13px] text-ink/70">
              {progress}/{REFERRALS_PER_REWARD}
            </p>
          </div>
          <div
            className="mt-2 flex gap-1.5"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={REFERRALS_PER_REWARD}
            aria-valuenow={progress}
          >
            {Array.from({ length: REFERRALS_PER_REWARD }).map((_, i) => (
              <span
                key={i}
                className={`h-2 flex-1 rounded-full ${i < progress ? "bg-primary" : "bg-muted"}`}
              />
            ))}
          </div>
          <p className="mt-2 text-[12px] text-ink/55">
            A referral counts once that owner publishes their first listing.
          </p>
        </div>

        <div className="mt-6 rounded-2xl border border-border/60 bg-background p-4">
          {data.canClaim ? (
            data.listings.length === 0 ? (
              <p className="text-[13px] text-ink/70">
                You've earned a boost! Publish a listing to use it.{" "}
                <Link to="/dashboard/new" className="underline underline-offset-4">
                  Post a place
                </Link>
              </p>
            ) : !data.boostsAvailable ? (
              <p className="text-[13px] text-ink/70">
                You've earned a boost. Featured boosts are being switched on — check back soon.
              </p>
            ) : (
              <div className="space-y-3">
                <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                  <Sparkles className="h-4 w-4 text-primary" /> You've earned a{" "}
                  {REFERRAL_BOOST_DAYS}-day featured boost
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Select value={listingId} onValueChange={setListingId}>
                    <SelectTrigger className="sm:flex-1" aria-label="Listing to boost">
                      <SelectValue placeholder="Choose a listing" />
                    </SelectTrigger>
                    <SelectContent>
                      {data.listings.map((l) => (
                        <SelectItem key={l.id} value={l.id}>
                          {l.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <button
                    type="button"
                    onClick={doClaim}
                    disabled={claiming || !listingId}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-primary px-5 text-[13px] font-medium text-primary-foreground disabled:opacity-50"
                  >
                    {claiming && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Claim boost
                  </button>
                </div>
              </div>
            )
          ) : (
            <p className="text-[13px] text-ink/60">
              {REFERRALS_PER_REWARD - progress} more qualified referral
              {REFERRALS_PER_REWARD - progress === 1 ? "" : "s"} to unlock a boost.
            </p>
          )}
        </div>
      </section>

      <section className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Stat label="Invited" value={data.referred} />
          <Stat label="Pending" value={data.pending} />
          <Stat label="Qualified" value={data.qualified + data.rewarded} />
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-5">
          <p className="text-[13px] font-medium text-ink">Referral boosts</p>
          {data.boosts.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-ink/55">No boosts claimed yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border/60">
              {data.boosts.map((b) => {
                const active = new Date(b.ends_at).getTime() > Date.now();
                const title = data.listings.find((l) => l.id === b.listing_id)?.title ?? "Listing";
                return (
                  <li
                    key={b.id}
                    className="flex items-center justify-between gap-2 py-2 text-[12.5px]"
                  >
                    <span className="truncate text-ink">{title}</span>
                    <span className={active ? "text-emerald-700" : "text-ink/45"}>
                      {active ? "Active until " : "Ended "}
                      {new Date(b.ends_at).toLocaleDateString("en-IN")}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <p className="text-[11.5px] leading-relaxed text-ink/45">
          Self-referrals and duplicate accounts don't count. Nestly may withhold boosts from
          referrals that look abusive.
        </p>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4">
      <p className="text-[10px] uppercase tracking-wider text-ink/50">{label}</p>
      <p className="mt-1 tabular text-2xl font-medium text-ink">{value}</p>
    </div>
  );
}
