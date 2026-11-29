import { Link } from "@tanstack/react-router";
import { Logo } from "./Logo";
import { SUPPORT_EMAIL, COMPANY, mailto } from "@/lib/site";
import { LanguageSwitcher, useT } from "@/lib/i18n";

const linkCls = "text-[13px] text-ink/60 transition-colors hover:text-ink";
const headingCls = "text-[11px] font-semibold uppercase tracking-[0.12em] text-ink/40";

// Popular-area shortcuts. Place names are proper nouns and stay as written.
const POPULAR_AREAS = [
  { slug: "kothrud", name: "Kothrud" },
  { slug: "viman-nagar", name: "Viman Nagar" },
  { slug: "hinjewadi", name: "Hinjewadi" },
  { slug: "baner", name: "Baner" },
] as const;
const POPULAR_NEAR = [
  { slug: "coep", name: "COEP" },
  { slug: "hinjewadi-phase-1", name: "Hinjewadi Phase 1" },
] as const;

export function SiteFooter() {
  const t = useT();
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-ink/10 bg-background">
      <div className="mx-auto grid max-w-6xl grid-cols-2 gap-x-6 gap-y-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
        <div className="col-span-2 space-y-3 md:col-span-1">
          <Logo />
          <p className="max-w-xs text-[13px] leading-relaxed text-ink/60">
            {t("common.tagline")}. {t("footer.blurb", { city: COMPANY.city })}
          </p>
          <LanguageSwitcher variant="pills" className="-ml-3 pt-1" />
        </div>

        <nav aria-label={t("footer.explore")} className="space-y-3">
          <h2 className={headingCls}>{t("footer.explore")}</h2>
          <ul className="space-y-2">
            <li>
              <Link to="/search" search={{ mode: "rent" }} className={linkCls}>
                {t("nav.search")}
              </Link>
            </li>
            <li>
              <Link to="/neighborhoods" className={linkCls}>
                {t("nav.neighbourhoods")}
              </Link>
            </li>
            <li>
              <Link to="/roommates" className={linkCls}>
                {t("nav.roommates")}
              </Link>
            </li>
            <li>
              <Link to="/services" className={linkCls}>
                {t("nav.services")}
              </Link>
            </li>
            <li>
              <Link to="/dashboard/new" className={linkCls}>
                {t("footer.postListing")}
              </Link>
            </li>
          </ul>
        </nav>

        <nav aria-label={t("footer.popularAreas")} className="space-y-3">
          <h2 className={headingCls}>{t("footer.popularAreas")}</h2>
          <ul className="space-y-2">
            {POPULAR_AREAS.map((a) => (
              <li key={a.slug}>
                <Link to="/neighborhoods/$slug" params={{ slug: a.slug }} className={linkCls}>
                  {a.name}
                </Link>
              </li>
            ))}
            {POPULAR_NEAR.map((n) => (
              <li key={n.slug}>
                <Link to="/near/$slug" params={{ slug: n.slug }} className={linkCls}>
                  {t("footer.nearPlace", { place: n.name })}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label={t("footer.company")} className="space-y-3">
          <h2 className={headingCls}>{t("footer.company")}</h2>
          <ul className="space-y-2">
            <li>
              <Link to="/about" className={linkCls}>
                {t("nav.about")}
              </Link>
            </li>
            <li>
              <Link to="/contact" className={linkCls}>
                {t("footer.contactGrievances")}
              </Link>
            </li>
            <li>
              <a href={mailto(SUPPORT_EMAIL)} className={`${linkCls} break-all`}>
                {SUPPORT_EMAIL}
              </a>
            </li>
          </ul>
        </nav>

        <nav aria-label={t("footer.legal")} className="space-y-3">
          <h2 className={headingCls}>{t("footer.legal")}</h2>
          <ul className="space-y-2">
            <li>
              <Link to="/terms" className={linkCls}>
                {t("footer.terms")}
              </Link>
            </li>
            <li>
              <Link to="/privacy" className={linkCls}>
                {t("footer.privacy")}
              </Link>
            </li>
          </ul>
        </nav>
      </div>
      <div className="border-t border-ink/5">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-5 text-[12px] text-ink/45 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>{t("footer.rights", { year })}</p>
          <p>{t("footer.madeInLong")}</p>
        </div>
      </div>
    </footer>
  );
}
