/**
 * SignaturePad — sign with a finger, pen or mouse (after Planet CRM's signature-pad, trimmed to what a restaurant needs:
 * delivery handover, cash custody, supplier receipt). Smooth strokes (quadratic curves), a pen that thins when you move fast,
 * undo and clear, and a PNG out (`onChange(dataUrl | null)`). The pad is paper-white in both themes: what you sign is what prints.
 *
 *   <SignaturePad onChange={setSig} />
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { useT } from "@/i18n/i18n";

type Pt = { x: number; y: number; t: number; w: number };

export function SignaturePad({ onChange, height = 180, ink = "#16211e", className, disabled }: { onChange?: (dataUrl: string | null) => void; height?: number; ink?: string; className?: string; disabled?: boolean }) {
  const { L } = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Pt[][]>([]);
  const cur = useRef<Pt[] | null>(null);
  const [count, setCount] = useState(0);

  const redraw = useCallback(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of [...strokes.current, ...(cur.current ? [cur.current] : [])]) {
      if (s.length === 1) {
        ctx.beginPath();
        ctx.arc(s[0].x, s[0].y, s[0].w / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      for (let i = 1; i < s.length; i++) {
        const a = s[i - 1];
        const b = s[i];
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        ctx.lineWidth = (a.w + b.w) / 2;
        ctx.beginPath();
        const p = i > 1 ? { x: (s[i - 2].x + a.x) / 2, y: (s[i - 2].y + a.y) / 2 } : a;
        ctx.moveTo(p.x, p.y);
        ctx.quadraticCurveTo(a.x, a.y, m.x, m.y);
        ctx.stroke();
      }
    }
  }, [ink]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.round(c.offsetWidth * dpr);
      c.height = Math.round(height * dpr);
      redraw();
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(c);
    return () => ro?.disconnect();
  }, [height, redraw]);

  const emit = () => {
    setCount(strokes.current.length);
    onChange?.(strokes.current.length ? canvas.current!.toDataURL("image/png") : null);
  };
  const point = (e: React.PointerEvent<HTMLCanvasElement>): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = performance.now();
    const prev = cur.current?.[cur.current.length - 1];
    const speed = prev ? Math.hypot(e.clientX - r.left - prev.x, e.clientY - r.top - prev.y) / Math.max(1, t - prev.t) : 0;
    const pressure = e.pressure && e.pointerType === "pen" ? e.pressure : 0.5;
    const target = Math.max(1.2, Math.min(4.2, (3.6 - speed * 1.2) * (0.6 + pressure * 0.8)));
    const w = prev ? prev.w * 0.6 + target * 0.4 : target;
    return { x: e.clientX - r.left, y: e.clientY - r.top, t, w };
  };
  return (
    <div className={cn("grid gap-2", className)}>
      <div className="relative overflow-hidden rounded-2xl border border-line bg-white shadow-sf-sm">
        <canvas
          ref={canvas}
          style={{ height, width: "100%", touchAction: "none" }}
          className={cn("block", disabled ? "cursor-not-allowed" : "cursor-crosshair")}
          aria-label={L("مكان التوقيع", "Signature area")}
          role="img"
          onPointerDown={(e) => {
            if (disabled) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            cur.current = [point(e)];
            redraw();
          }}
          onPointerMove={(e) => {
            if (!cur.current) return;
            cur.current.push(point(e));
            redraw();
          }}
          onPointerUp={() => {
            if (!cur.current) return;
            strokes.current.push(cur.current);
            cur.current = null;
            redraw();
            emit();
          }}
          onPointerCancel={() => {
            cur.current = null;
            redraw();
          }}
        />
        <span className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-dashed border-[#b9c5bd]" aria-hidden />
        {!count ? <span className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-[12px] text-[#8a9892]">{L("وقّع هنا", "Sign here")}</span> : null}
      </div>
      <div className="flex justify-end gap-1.5">
        <button type="button" disabled={!count || disabled} onClick={() => (strokes.current.pop(), redraw(), emit())} className="sf-press inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold text-ink-2 hover:bg-surface-3 disabled:opacity-40">
          <Undo2 className="size-4" aria-hidden /> {L("تراجع", "Undo")}
        </button>
        <button type="button" disabled={!count || disabled} onClick={() => ((strokes.current = []), redraw(), emit())} className="sf-press inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold text-danger hover:bg-danger-soft disabled:opacity-40">
          <Eraser className="size-4" aria-hidden /> {L("امسح", "Clear")}
        </button>
      </div>
    </div>
  );
}
