import { Languages } from "lucide-react";
import { LOCALES, isLocale } from "./core";
import { useI18n } from "./I18nProvider";
import { cn } from "@/lib/utils";

const NATIVE_NAME = { en: "English", hi: "हिन्दी", mr: "मराठी" } as const;

/**
 * Compact language picker (native <select>, keyboard and screen-reader
 * friendly). `variant="pills"` renders three buttons instead.
 */
export function LanguageSwitcher({
  className,
  variant = "select",
}: {
  className?: string;
  variant?: "select" | "pills";
}) {
  const { locale, setLocale, t } = useI18n();

  if (variant === "pills") {
    return (
      <div
        role="group"
        aria-label={t("language.label")}
        className={cn("inline-flex gap-1", className)}
      >
        {LOCALES.map((l) => (
          <button
            key={l}
            type="button"
            lang={l}
            aria-pressed={locale === l}
            onClick={() => setLocale(l)}
            className={cn(
              "rounded-full px-3 py-1 text-[12px] transition",
              locale === l ? "bg-ink text-background" : "text-ink/65 hover:bg-muted hover:text-ink",
            )}
          >
            {NATIVE_NAME[l]}
          </button>
        ))}
      </div>
    );
  }

  return (
    <label
      className={cn("relative inline-flex items-center gap-1.5 text-[12px] text-ink/70", className)}
    >
      <Languages className="h-3.5 w-3.5" aria-hidden />
      <span className="sr-only">{t("language.label")}</span>
      <select
        value={locale}
        onChange={(e) => isLocale(e.target.value) && setLocale(e.target.value)}
        className="cursor-pointer appearance-none bg-transparent pr-1 text-[12px] text-ink/80 outline-none hover:text-ink focus-visible:underline"
      >
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {NATIVE_NAME[l]}
          </option>
        ))}
      </select>
    </label>
  );
}
