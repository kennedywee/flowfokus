import type { CSSProperties, ReactNode } from "react";
import { listDays } from "./view-days.ts";
import { readViewCss } from "./view-kit.ts";

export interface Shared {
  className?: string | undefined;
  style?: CSSProperties | undefined;
  children?: ReactNode;
}

const join = (...names: (string | undefined)[]) => names.filter(Boolean).join(" ");
const steps = (gap: number | undefined, usual: number) => `var(--space-${Math.min(8, Math.max(1, Math.round(gap ?? usual)))})`;
const share = (value: number, max = 100) => (max > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / max)) : 0);
const JUSTIFY: Partial<Record<string, string>> = { between: "space-between", end: "flex-end", start: "flex-start", center: "center" };
const ALIGN: Partial<Record<string, string>> = { start: "flex-start", end: "flex-end", center: "center", stretch: "stretch", baseline: "baseline" };
const RING = 2 * Math.PI * 16;
const dayPart = (day: string, part: "weekday" | "day" | "long") =>
  new Intl.DateTimeFormat("en-GB", part === "long" ? { dateStyle: "full", timeZone: "UTC" } : part === "day" ? { day: "numeric", timeZone: "UTC" } : { weekday: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );

export function Stack({ gap, className, style, children }: Shared & { gap?: number }) {
  return (
    <div className={join("view-stack", className)} style={{ gap: steps(gap, 3), ...style }}>
      {children}
    </div>
  );
}

export function Row({ gap, align = "center", justify = "start", wrap = true, className, style, children }: Shared & { gap?: number; align?: string; justify?: string; wrap?: boolean }) {
  return (
    <div
      className={join("view-row", className)}
      style={{ gap: steps(gap, 2), alignItems: ALIGN[align], justifyContent: JUSTIFY[justify], flexWrap: wrap ? "wrap" : "nowrap", ...style }}
    >
      {children}
    </div>
  );
}

export function Grid({ gap, columns, min = 240, className, style, children }: Shared & { gap?: number; columns?: number; min?: number }) {
  const template = columns ? `repeat(${columns}, minmax(0, 1fr))` : `repeat(auto-fill, minmax(min(${min}px, 100%), 1fr))`;
  return (
    <div className={join("view-grid", className)} style={{ gap: steps(gap, 3), gridTemplateColumns: template, ...style }}>
      {children}
    </div>
  );
}

export function Card({ title, action, tone, label, onClick, className, style, children }: Shared & { title?: ReactNode; action?: ReactNode; tone?: string; label?: string; onClick?: () => unknown }) {
  const head = title || action ? (
    <div className="view-card__head">
      {title ? <span className="view-card__title">{title}</span> : null}
      {action}
    </div>
  ) : null;
  if (onClick) {
    return (
      <button type="button" aria-label={label} className={join("view-card", className)} data-tone={tone} style={style} onClick={() => void onClick()}>
        {head}
        {children}
      </button>
    );
  }
  return (
    <section aria-label={label ?? (typeof title === "string" ? title : undefined)} className={join("view-card", className)} data-tone={tone} style={style}>
      {head}
      {children}
    </section>
  );
}

export function Title({ size = "lg", className, style, children }: Shared & { size?: string }) {
  return (
    <h2 className={join("view-title", className)} data-size={size} style={style}>
      {children}
    </h2>
  );
}

export function Text({ size = "base", muted, strong, tone, className, style, children }: Shared & { size?: string; muted?: boolean; strong?: boolean; tone?: string }) {
  return (
    <span className={join("view-text", className)} data-size={size} data-muted={muted || undefined} data-strong={strong || undefined} data-tone={tone} style={style}>
      {children}
    </span>
  );
}

export function Stat({ label, value, hint, tone, className, style }: Shared & { label: string; value: ReactNode; hint?: ReactNode; tone?: string }) {
  return (
    <div className={join("view-stat", className)} data-tone={tone} style={style}>
      <span className="view-stat__label">{label}</span>
      <span className="view-stat__value">{value}</span>
      {hint ? <span className="view-stat__hint">{hint}</span> : null}
    </div>
  );
}

export function Progress({ label, value, max = 100, tone, className, style }: Shared & { label: string; value: number; max?: number; tone?: string }) {
  return (
    <div className={join("view-progress", className)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} data-tone={tone} style={style}>
      <span style={{ inlineSize: `${share(value, max) * 100}%` }} />
    </div>
  );
}

export function Ring({ label, value, max = 100, tone, size = 56, className, style, children }: Shared & { label: string; value: number; max?: number; tone?: string; size?: number }) {
  return (
    <div className={join("view-ring", className)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} data-tone={tone} style={{ inlineSize: size, blockSize: size, ...style }}>
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="16" />
        {value > 0 ? <circle cx="20" cy="20" r="16" strokeDasharray={`${share(value, max) * RING} ${RING}`} /> : null}
      </svg>
      <span>{children ?? `${value}/${max}`}</span>
    </div>
  );
}

export function Bars({ label, items, className, style }: Shared & { label: string; items: readonly { label: string; value: number; text?: string }[] }) {
  const largest = Math.max(0, ...items.map(({ value }) => value));
  return (
    <dl className={join("app-bars", className)} aria-label={label} style={style}>
      {items.map((item, index) => (
        <div key={index} className="app-bars__row">
          <dt>{item.label}</dt>
          <dd>
            <span className="app-bars__track" aria-hidden="true">
              <span className="app-bars__fill" style={{ inlineSize: `${share(item.value, largest) * 100}%` }} />
            </span>
            {item.text ?? item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Empty({ title, action, className, style }: Shared & { title: string; action?: ReactNode }) {
  return (
    <div className={join("view-empty", className)} style={style}>
      <p>{title}</p>
      {action}
    </div>
  );
}

export function DayPicker({ label = "Day", value, today, days = 7, marks = {}, onChange, className, style }: Shared & { label?: string; value: string; today: string; days?: number; marks?: Record<string, number>; onChange?: (day: string) => unknown }) {
  const shown = listDays(today, Math.min(31, Math.max(1, days)));
  return (
    <div className={join("view-days", className)} role="group" aria-label={label} style={style}>
      {shown.map((day) => (
        <button
          key={day}
          type="button"
          aria-pressed={day === value}
          aria-label={`${dayPart(day, "long")}${marks[day] ? `, ${marks[day]}` : ""}`}
          data-today={day === today || undefined}
          onClick={() => void onChange?.(day)}
        >
          <span>{day === today ? "Today" : dayPart(day, "weekday")}</span>
          <strong>{dayPart(day, "day")}</strong>
          <i data-marked={marks[day] ? true : undefined}>{marks[day] || ""}</i>
        </button>
      ))}
    </div>
  );
}

export function Style({ css }: { css: string }) {
  const read = readViewCss(css);
  return read.ok ? <style>{read.css}</style> : null;
}
