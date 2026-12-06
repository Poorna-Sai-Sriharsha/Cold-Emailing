/**
 * Small shared building blocks: card, button, avatar, score ring, tag input,
 * empty state, loading placeholders, the centred modal and the toast.
 *
 * Everything here is presentational. Data fetching stays in the pages so a
 * component never needs to know which endpoint it sits on top of.
 */
import { type ReactNode, type ButtonHTMLAttributes, useEffect } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { initials } from "../lib/api";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`card ${className}`}>{children}</div>;
}

export function Button({
  children,
  variant = "default",
  size,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "ghost"; size?: "sm" }) {
  const v = variant === "primary" ? "btn-primary" : variant === "ghost" ? "btn-ghost" : "";
  return (
    <button className={`btn ${v} ${size === "sm" ? "btn-sm" : ""} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const palette = ["#e8efe9", "#f6ecdd", "#ecebf5", "#e6eef4", "#f7eaea"];
  const idx = name.split("").reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length;
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full border border-ink/5 font-medium text-ink2"
      style={{ width: size, height: size, background: palette[idx], fontSize: size * 0.36 }}
    >
      {initials(name)}
    </div>
  );
}

export function ScoreRing({ score, size = 42 }: { score: number; size?: number }) {
  const r = (size - 5) / 2;
  const c = 2 * Math.PI * r;
  const tone = score >= 70 ? "#1c3b2e" : score >= 45 ? "#a15c1e" : "#9a9ea4";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} title={`Match score ${score}/100`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eee8dd" strokeWidth="3" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={tone}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${(score / 100) * c} ${c}`}
        />
      </svg>
      <span
        className="absolute inset-0 flex items-center justify-center font-medium tabular-nums"
        style={{ color: tone, fontSize: size * 0.31 }}
      >
        {score}
      </span>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11.5px] leading-snug text-faint">{hint}</span> : null}
    </label>
  );
}

export function Tags({
  values,
  onChange,
  placeholder,
  options,
}: {
  values: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  options?: string[];
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options?.map((opt) => {
        const on = values.includes(opt);
        return (
          <button
            key={opt}
            type="button"
            onClick={() => onChange(on ? values.filter((v) => v !== opt) : [...values, opt])}
            className={`rounded-md border px-2 py-1 text-[12px] transition ${
              on
                ? "border-forest/20 bg-forestsoft text-forest"
                : "border-line bg-surface text-muted hover:border-ink/20"
            }`}
          >
            {opt}
          </button>
        );
      })}
      {!options?.length ? (
        <input
          className="input"
          placeholder={placeholder}
          onKeyDown={(e) => {
            const el = e.currentTarget;
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              const v = el.value.trim();
              if (v && !values.includes(v)) onChange([...values, v]);
              el.value = "";
            }
            if (e.key === "Backspace" && !el.value && values.length) onChange(values.slice(0, -1));
          }}
        />
      ) : null}
      {!options?.length && values.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {values.map((v) => (
            <span key={v} className="chip">
              {v}
              <button type="button" onClick={() => onChange(values.filter((x) => x !== v))} className="text-faint hover:text-brick">
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A centred spinner with a label: one panel is loading as a whole. */
export function Loading({ label, className = "" }: { label: string; className?: string }) {
  return (
    <div className={`flex items-center justify-center gap-2 py-14 text-[13px] text-muted ${className}`} role="status">
      <Loader2 size={15} className="animate-spin" />
      <span>{label}</span>
    </div>
  );
}

/**
 * Placeholder rows in the shape of a result list, so the layout does not jump
 * from an empty state to a full one when the response lands.
 */
export function LoadingRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y divide-line2" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3.5">
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-line2" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-2.5 w-1/3 animate-pulse rounded bg-line2" />
            <div className="h-2 w-1/2 animate-pulse rounded bg-line2/80" />
          </div>
          <div className="hidden h-6 w-16 animate-pulse rounded bg-line2 sm:block" />
        </div>
      ))}
    </div>
  );
}

export function Empty({
  icon,
  title,
  body,
  action,
}: {
  icon?: ReactNode;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {icon ? <div className="mb-3 text-faint">{icon}</div> : null}
      <h3 className="text-[21px]">{title}</h3>
      <p className="mt-1.5 max-w-md text-[13.5px] leading-relaxed text-muted">{body}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

/**
 * A centred modal: the founder card opens on top of the page rather than
 * pushing in from the side, and closes on Escape, on the backdrop, or with the
 * close button. While it is open the page behind it does not scroll.
 */
export function Drawer({
  open,
  onClose,
  children,
  width = 560,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  // Portalled to <body>: the page animates and scrolls its own containers, and a
  // transformed ancestor would otherwise trap `fixed` inside the long list.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="absolute inset-0 bg-ink/25 backdrop-blur-[2px]" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Founder details"
        className="pop-in relative z-10 max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-2xl border border-line bg-paper shadow-2xl"
        style={{ maxWidth: width }}
      >
        <button
          onClick={onClose}
          className="absolute right-3 top-3 z-20 rounded-full border border-line bg-surface p-1.5 text-muted hover:text-ink"
          aria-label="Close"
        >
          <X size={15} />
        </button>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Toast({ message, tone }: { message: string; tone: "ok" | "err" }) {
  return (
    <div
      className={`rise fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg border px-4 py-2.5 text-[13px] shadow-lg ${
        tone === "ok" ? "border-forest/20 bg-forest text-white" : "border-brick/30 bg-brick text-white"
      }`}
    >
      {message}
    </div>
  );
}

export function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <span className="text-[12.5px] text-muted">{label}</span>
      <span className="text-right text-[13px] text-ink">{value}</span>
    </div>
  );
}
