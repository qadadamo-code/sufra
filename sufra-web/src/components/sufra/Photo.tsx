import { useState } from "react";
import { imgUrl, tintFor } from "@/lib/media";
import { cn } from "@/lib/utils";

/**
 * Photo with graceful fallbacks: a real remote photo (`src`, e.g. Wikimedia Commons) → the local stock photo `k`
 * → a tinted tile with the initial. `credit` (author · licence) is shown on the photo when the real one is visible;
 * `stockNote` ("صورة تعبيرية") when only the stock photo is.
 */
export function Photo({ k, src: remote, credit, stockNote, label, className, imgClassName, eager = false }: { k: string | null | undefined; src?: string | null; credit?: string | null; stockNote?: string | null; label: string; className?: string; imgClassName?: string; eager?: boolean }) {
  const [remoteBroken, setRemoteBroken] = useState(false);
  const useRemote = !!remote && !remoteBroken;
  const src = useRemote ? remote : imgUrl(k);
  const [broken, setBroken] = useState(false);
  const tint = tintFor(k || label);
  const initial = (label || "؟").trim().replace(/^(ال)/, "").charAt(0);
  return (
    <div className={cn("relative overflow-hidden", className)} style={{ background: `color-mix(in srgb, ${tint} 22%, var(--card))` }}>
      {src && !broken ? (
        <img src={src} alt={label} loading={eager ? "eager" : "lazy"} decoding="async" referrerPolicy={useRemote ? "no-referrer" : undefined} onError={() => (useRemote ? setRemoteBroken(true) : setBroken(true))} className={cn("absolute inset-0 size-full object-cover", imgClassName)} />
      ) : (
        <div className="absolute inset-0 grid place-items-center" aria-label={label} role="img">
          <span className="font-display text-4xl font-bold" style={{ color: tint, opacity: 0.85 }}>
            {initial}
          </span>
          <svg className="absolute inset-0 size-full opacity-[0.12]" aria-hidden>
            <defs>
              <pattern id={`p-${tint.slice(1)}`} width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2="16" stroke={tint} strokeWidth="2" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#p-${tint.slice(1)})`} />
          </svg>
        </div>
      )}
      {useRemote && credit ? <span className="pointer-events-none absolute bottom-1 end-1 max-w-[85%] truncate rounded bg-black/55 px-1.5 py-0.5 text-[10px] leading-tight text-white" dir="ltr">{credit}</span> : null}
      {!useRemote && stockNote && src && !broken ? <span className="pointer-events-none absolute bottom-1 end-1 rounded bg-black/45 px-1.5 py-0.5 text-[10px] leading-tight text-white/90">{stockNote}</span> : null}
    </div>
  );
}
