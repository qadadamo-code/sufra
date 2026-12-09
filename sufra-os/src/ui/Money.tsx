import { cn } from "@/lib/cn";
import { moneyParts, type Currency, type Units } from "@/lib/money";
import { useT } from "@/i18n/i18n";
import { AnimatedNumber } from "./AnimatedNumber";

/**
 * An amount in Units (0.00001 EGP). Digits in the mono face (tabular), currency in the text face, smaller.
 * Arabic: "1,250.00 ج.م" · English: "EGP 1,250.00". Always bidi-isolated so it reads right in either language.
 */
export function Money({ value, currency, compact, whole, signed, className, currencyClassName, tone, animate }: { value: Units; currency?: Currency; compact?: boolean; whole?: boolean; signed?: boolean; className?: string; currencyClassName?: string; tone?: "auto"; /** changed digits slide + un-blur (POS totals, KPIs) */ animate?: boolean }) {
  const { lang } = useT();
  const p = moneyParts(value, { lang, currency, compact: compact || whole, whole, signed });
  const cur = <span className={cn("font-sans text-[0.72em] font-semibold opacity-75", currencyClassName)}>{p.currency}</span>;
  const digits = animate ? (
    <AnimatedNumber className="num" text={`${p.sign}${p.digits}`} />
  ) : (
    <span className="num" dir="ltr">
      {p.sign}
      {p.digits}
    </span>
  );
  return (
    <span className={cn("inline-flex items-baseline gap-[0.3em] whitespace-nowrap [unicode-bidi:isolate]", tone === "auto" && value < 0 && "text-danger", className)} dir={lang === "ar" ? "rtl" : "ltr"}>
      {lang === "ar" ? (
        <>
          {digits}
          {cur}
        </>
      ) : (
        <>
          {cur}
          {digits}
        </>
      )}
    </span>
  );
}

/** Money whose changed digits slide and un-blur into place (reduced motion: jumps). */
export function AnimatedMoney(props: Parameters<typeof Money>[0]) {
  return <Money {...props} animate />;
}
