import { useEffect, useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { attachReferral } from "@/lib/referrals.functions";
import {
  captureReferralFromUrl,
  clearStoredReferral,
  getStoredReferral,
} from "@/lib/referral-client";
import { isUnavailable } from "@/lib/supply-db";

/**
 * Invisible helper. Mount once (e.g. in __root.tsx or auth.tsx):
 *  - on load, stores `?ref=CODE` in localStorage;
 *  - when a user is signed in and a code is stored, calls attachReferral once
 *    and clears it (new accounts only; the server enforces the rules).
 */
export function ReferralCapture() {
  const { user } = useAuth();
  const attach = useServerFn(attachReferral);
  const tried = useRef(false);

  useEffect(() => {
    captureReferralFromUrl();
  }, []);

  useEffect(() => {
    if (!user || tried.current) return;
    const code = getStoredReferral();
    if (!code) return;
    tried.current = true;
    attach({ data: { code } })
      .then((res) => {
        if (isUnavailable(res)) return; // keep the code; try again once the feature is live
        clearStoredReferral();
        if (res.ok) toast.success("Referral applied — welcome to Nestly!");
      })
      .catch(() => {
        // Network/rate-limit: leave the code for the next visit.
      });
  }, [user, attach]);

  return null;
}
