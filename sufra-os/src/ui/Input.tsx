import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export const FIELD =
  "w-full rounded-xl border border-line bg-surface text-ink placeholder:text-faint transition-[border-color,box-shadow] duration-150 outline-none " +
  "hover:border-line-strong focus:border-primary focus:shadow-[var(--sf-glow)] disabled:opacity-60 aria-[invalid=true]:border-danger aria-[invalid=true]:focus:shadow-[0_0_0_4px_color-mix(in_srgb,var(--sf-danger)_18%,transparent)]";

export function Field({ label, hint, error, children, className, htmlFor }: { label?: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      {label ? (
        <label htmlFor={htmlFor} className="text-[13px] font-semibold text-ink-2">
          {label}
        </label>
      ) : null}
      {children}
      {error ? <p className="text-[12.5px] font-medium text-danger">{error}</p> : hint ? <p className="text-[12.5px] text-muted">{hint}</p> : null}
    </div>
  );
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  icon?: ReactNode;
  end?: ReactNode;
  size?: "md" | "lg";
  wrapClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ label, hint, error, icon, end, size = "md", className, wrapClassName, id, ...rest }, ref) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={fid} className={wrapClassName}>
      <div className="relative">
        {icon ? <span className="pointer-events-none absolute inset-y-0 start-3.5 grid place-items-center text-muted [&_svg]:size-[18px]">{icon}</span> : null}
        <input
          ref={ref}
          id={fid}
          aria-invalid={error ? true : undefined}
          className={cn(FIELD, size === "lg" ? "h-13 text-[16px]" : "h-11 text-[15px]", icon ? "ps-11" : "ps-3.5", end ? "pe-12" : "pe-3.5", className)}
          {...rest}
        />
        {end ? <span className="absolute inset-y-0 end-1 grid place-items-center">{end}</span> : null}
      </div>
    </Field>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: ReactNode; hint?: ReactNode; error?: ReactNode }>(function Textarea({ label, hint, error, className, id, ...rest }, ref) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <Field label={label} hint={hint} error={error} htmlFor={fid}>
      <textarea ref={ref} id={fid} aria-invalid={error ? true : undefined} className={cn(FIELD, "min-h-24 resize-y px-3.5 py-2.5 text-[15px]", className)} {...rest} />
    </Field>
  );
});

/** شكل المفتاح (Saqr 2026-12-06): واضح إذا مفعل أو لا في كل السيستم: أخضر بعلامة ✓ مفعل، رمادي بعلامة ✕ مقفول */
export function SwitchTrack({ on, small }: { on: boolean; small?: boolean }) {
  return (
    <span aria-hidden className={cn("relative inline-flex shrink-0 items-center rounded-full transition-colors duration-200", small ? "h-6 w-11" : "h-7 w-12", on ? "bg-ok" : "bg-line-strong")}>
      <span className={cn("absolute grid place-items-center rounded-full bg-white shadow-sf-sm transition-[inset-inline-start] duration-200 ease-[var(--ease-sf)]", small ? "size-5" : "size-5.5", on ? (small ? "[inset-inline-start:22px]" : "[inset-inline-start:23px]") : "[inset-inline-start:3px]")}>
        <svg viewBox="0 0 12 12" className={cn("size-3", on ? "text-ok" : "text-faint")} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {on ? <path d="M2.5 6.3 5 8.6l4.5-5.2" /> : <path d="M3.5 3.5l5 5M8.5 3.5l-5 5" />}
        </svg>
      </span>
    </span>
  );
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean }) {
  // the label points at the switch itself: a «؟» button inside the label text must never take the tap (Saqr 2026-12-09)
  const id = useId();
  return (
    <label htmlFor={id} className={cn("flex min-h-11 cursor-pointer items-center justify-between gap-4", disabled && "cursor-not-allowed opacity-60")}>
      <span className="min-w-0">
        <span className="block font-semibold">{label}</span>
        {description ? <span className="block text-[13px] text-muted">{description}</span> : null}
      </span>
      <span className="relative inline-flex shrink-0 rounded-full has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary">
        <input id={id} type="checkbox" role="switch" className="sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <SwitchTrack on={checked} />
      </span>
    </label>
  );
}
