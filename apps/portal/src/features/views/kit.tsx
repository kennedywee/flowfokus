import { type CSSProperties, type ReactNode, useId, useState } from "react";
import { readViewCss, type ViewComponent, type ViewIcon } from "@flowfokus/api";
import { Avatar as AvatarPart, AvatarFallback } from "@/components/ui/avatar";
import { Badge as BadgePart, type BadgeTone } from "@/components/ui/badge";
import { Button as ButtonPart } from "@/components/ui/button";
import { Checkbox as CheckboxPart } from "@/components/ui/checkbox";
import { Dialog as DialogPart, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon as IconPart, type IconName } from "@/components/ui/icon";
import { Input as InputPart } from "@/components/ui/input";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select as SelectPart } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { initials } from "../../components/ui";
import { Board } from "./Board";
import { listDays } from "./facts";
import { Schedule } from "./Schedule";

interface Shared {
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

const ICONS: Record<ViewIcon, IconName> = {
  activity: "activity",
  add: "plus",
  calendar: "schedule",
  check: "check",
  close: "close",
  edit: "edit",
  item: "customItem",
  left: "chevronLeft",
  location: "location",
  money: "cash",
  people: "members",
  products: "products",
  right: "chevronRight",
  search: "search",
  time: "length",
  warning: "notifications",
};

const steps = (gap: number | undefined, usual: number) => `var(--space-${Math.min(8, Math.max(1, Math.round(gap ?? usual)))})`;
const share = (value: number, max = 100) => (max > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / max)) : 0);

function Stack({ gap, className, style, children }: Shared & { gap?: number }) {
  return (
    <div className={cn("view-stack", className)} style={{ gap: steps(gap, 3), ...style }}>
      {children}
    </div>
  );
}

const JUSTIFY: Partial<Record<string, string>> = { between: "space-between", end: "flex-end", start: "flex-start", center: "center" };
const ALIGN: Partial<Record<string, string>> = { start: "flex-start", end: "flex-end", center: "center", stretch: "stretch", baseline: "baseline" };

function Row({ gap, align = "center", justify = "start", wrap = true, className, style, children }: Shared & { gap?: number; align?: string; justify?: string; wrap?: boolean }) {
  return (
    <div
      className={cn("view-row", className)}
      style={{ gap: steps(gap, 2), alignItems: ALIGN[align], justifyContent: JUSTIFY[justify], flexWrap: wrap ? "wrap" : "nowrap", ...style }}
    >
      {children}
    </div>
  );
}

function Grid({ gap, columns, min = 240, className, style, children }: Shared & { gap?: number; columns?: number; min?: number }) {
  const template = columns ? `repeat(${columns}, minmax(0, 1fr))` : `repeat(auto-fill, minmax(min(${min}px, 100%), 1fr))`;
  return (
    <div className={cn("view-grid", className)} style={{ gap: steps(gap, 3), gridTemplateColumns: template, ...style }}>
      {children}
    </div>
  );
}

function Card({ title, action, tone, label, onClick, className, style, children }: Shared & { title?: ReactNode; action?: ReactNode; tone?: string; label?: string; onClick?: () => unknown }) {
  const head = title || action ? (
    <div className="view-card__head">
      {title ? <span className="view-card__title">{title}</span> : null}
      {action}
    </div>
  ) : null;
  if (onClick) {
    return (
      <button type="button" aria-label={label} className={cn("view-card", className)} data-tone={tone} style={style} onClick={() => void onClick()}>
        {head}
        {children}
      </button>
    );
  }
  return (
    <section aria-label={label ?? (typeof title === "string" ? title : undefined)} className={cn("view-card", className)} data-tone={tone} style={style}>
      {head}
      {children}
    </section>
  );
}

function Title({ size = "lg", className, style, children }: Shared & { size?: string }) {
  return (
    <h2 className={cn("view-title", className)} data-size={size} style={style}>
      {children}
    </h2>
  );
}

function Text({ size = "base", muted, strong, tone, className, style, children }: Shared & { size?: string; muted?: boolean; strong?: boolean; tone?: string }) {
  return (
    <span className={cn("view-text", className)} data-size={size} data-muted={muted || undefined} data-strong={strong || undefined} data-tone={tone} style={style}>
      {children}
    </span>
  );
}

function Badge({ tone = "neutral", className, style, children }: Shared & { tone?: BadgeTone }) {
  return (
    <BadgePart tone={tone} className={className} style={style}>
      {children}
    </BadgePart>
  );
}

function Avatar({ name = "", size = 32, className }: Shared & { name?: string; size?: number }) {
  return (
    <AvatarPart size={size} className={className} aria-hidden="true">
      <AvatarFallback>{initials(name)}</AvatarFallback>
    </AvatarPart>
  );
}

function Icon({ name, size = 16, className }: Shared & { name: ViewIcon; size?: number }) {
  return <IconPart name={ICONS[name] ?? "customItem"} size={size} className={className} />;
}

function Stat({ label, value, hint, tone, className, style }: Shared & { label: string; value: ReactNode; hint?: ReactNode; tone?: string }) {
  return (
    <div className={cn("view-stat", className)} data-tone={tone} style={style}>
      <span className="view-stat__label">{label}</span>
      <span className="view-stat__value">{value}</span>
      {hint ? <span className="view-stat__hint">{hint}</span> : null}
    </div>
  );
}

function Progress({ label, value, max = 100, tone, className, style }: Shared & { label: string; value: number; max?: number; tone?: string }) {
  return (
    <div className={cn("view-progress", className)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} data-tone={tone} style={style}>
      <span style={{ inlineSize: `${share(value, max) * 100}%` }} />
    </div>
  );
}

const RING = 2 * Math.PI * 16;

function Ring({ label, value, max = 100, tone, size = 56, className, style, children }: Shared & { label: string; value: number; max?: number; tone?: string; size?: number }) {
  return (
    <div className={cn("view-ring", className)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} data-tone={tone} style={{ inlineSize: size, blockSize: size, ...style }}>
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="16" />
        {value > 0 ? <circle cx="20" cy="20" r="16" strokeDasharray={`${share(value, max) * RING} ${RING}`} /> : null}
      </svg>
      <span>{children ?? `${value}/${max}`}</span>
    </div>
  );
}

function Bars({ label, items, className, style }: Shared & { label: string; items: readonly { label: string; value: number; text?: string }[] }) {
  const largest = Math.max(0, ...items.map(({ value }) => value));
  return (
    <dl className={cn("app-bars", className)} aria-label={label} style={style}>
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

function Empty({ title, action, className, style }: Shared & { title: string; action?: ReactNode }) {
  return (
    <div className={cn("view-empty", className)} style={style}>
      <p>{title}</p>
      {action}
    </div>
  );
}

const VARIANTS = { primary: "default", secondary: "secondary", ghost: "ghost", danger: "destructive" } as const;

function Button({ variant = "secondary", icon, disabled, label, onClick, className, style, children }: Shared & { variant?: keyof typeof VARIANTS; icon?: ViewIcon; disabled?: boolean; label?: string; onClick?: () => unknown }) {
  const [pending, setPending] = useState(false);
  async function press() {
    setPending(true);
    try {
      await onClick?.();
    } finally {
      setPending(false);
    }
  }
  return (
    <ButtonPart
      type="button"
      variant={VARIANTS[variant] ?? "secondary"}
      size={children ? "sm" : "icon-sm"}
      className={className}
      style={style}
      aria-label={label}
      aria-busy={pending || undefined}
      disabled={disabled || pending}
      onClick={() => void press()}
    >
      {icon ? <Icon name={icon} /> : null}
      {children}
    </ButtonPart>
  );
}

type Option = { value: string; label: string };

function Tabs({ label, items, value, onChange, className }: Shared & { label: string; items: readonly Option[]; value: string; onChange?: (value: string) => unknown }) {
  return (
    <SegmentedControl className={cn("view-tabs", className)} aria-label={label} value={value} onValueChange={(next) => void onChange?.(String(next))}>
      {items.map((item) => (
        <SegmentedControlItem key={item.value} value={item.value}>
          {item.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

function Select({ label, options, value, placeholder, onChange, className }: Shared & { label: string; options: readonly Option[]; value?: string; placeholder?: string; onChange?: (value: string) => unknown }) {
  return <SelectPart className={className} aria-label={label} options={options} value={value ?? ""} placeholder={placeholder ?? label} onValueChange={(next) => void onChange?.(next)} />;
}

function Input({ label, value, type = "text", placeholder, hideLabel, onChange, className, style }: Shared & { label: string; value?: string | number; type?: string; placeholder?: string; hideLabel?: boolean; onChange?: (value: string | number | undefined) => unknown }) {
  const id = useId();
  const read = (text: string) => (type === "number" ? (text === "" ? undefined : Number(text)) : text);
  return (
    <div className={cn("view-field", className)} style={style}>
      {hideLabel ? null : <label htmlFor={id}>{label}</label>}
      <InputPart
        id={id}
        className="input--small"
        type={["search", "number", "date"].includes(type) ? type : "text"}
        aria-label={hideLabel ? label : undefined}
        placeholder={placeholder}
        value={String(value ?? "")}
        onChange={(event) => void onChange?.(read(event.target.value))}
      />
    </div>
  );
}

function Checkbox({ label, checked = false, onChange, className, style }: Shared & { label: string; checked?: boolean; onChange?: (checked: boolean) => unknown }) {
  const id = useId();
  return (
    <div className={cn("view-check", className)} style={style}>
      <CheckboxPart id={id} checked={checked} onCheckedChange={(next) => void onChange?.(next === true)} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

function Stepper({ label, value, min = 0, max = 999, onChange, className, style }: Shared & { label: string; value: number; min?: number; max?: number; onChange?: (value: number) => unknown }) {
  return (
    <div className={cn("view-stepper", className)} role="group" aria-label={label} style={style}>
      <Button variant="ghost" label={`Less ${label}`} disabled={value <= min} onClick={() => onChange?.(value - 1)}>
        −
      </Button>
      <output>{value}</output>
      <Button variant="ghost" icon="add" label={`More ${label}`} disabled={value >= max} onClick={() => onChange?.(value + 1)} />
    </div>
  );
}

const dayPart = (day: string, part: "weekday" | "day" | "long") =>
  new Intl.DateTimeFormat("en-GB", part === "long" ? { dateStyle: "full", timeZone: "UTC" } : part === "day" ? { day: "numeric", timeZone: "UTC" } : { weekday: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );

function DayPicker({ label = "Day", value, today, days = 7, marks = {}, onChange, className, style }: Shared & { label?: string; value: string; today: string; days?: number; marks?: Record<string, number>; onChange?: (day: string) => unknown }) {
  const shown = listDays(today, Math.min(31, Math.max(1, days)));
  return (
    <div className={cn("view-days", className)} role="group" aria-label={label} style={style}>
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

function Dialog({ open, title, footer, onClose, className, children }: Shared & { open: boolean; title: string; footer?: ReactNode; onClose?: () => unknown }) {
  return (
    <DialogPart open={open} onOpenChange={(next) => { if (!next) onClose?.(); }}>
      <DialogContent className="view-dialog">
        <div className={cn("app-view", className)}>
          <div className="view-dialog__head">
            <DialogTitle>{title}</DialogTitle>
            <Button variant="ghost" icon="close" label="Close" onClick={onClose} />
          </div>
          <div className="view-dialog__body">{children}</div>
          {footer ? <div className="view-dialog__foot">{footer}</div> : null}
        </div>
      </DialogContent>
    </DialogPart>
  );
}

function Menu({ label, items, className, children }: Shared & { label?: string; items: readonly { label: string; onClick?: () => unknown }[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn("button button--secondary button--small", className)} aria-label={label}>
        {children ?? <IconPart name="more" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {items.map((item, index) => (
          <DropdownMenuItem key={index} onClick={() => void item.onClick?.()}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Style({ css }: { css: string }) {
  const read = readViewCss(css);
  return read.ok ? <style>{read.css}</style> : null;
}

export const KIT = {
  Stack, Row, Grid, Card, Title, Text, Badge, Avatar, Icon, Stat, Progress, Ring, Bars, Empty, Button, Tabs, Select, Input, Checkbox, Stepper, DayPicker, Dialog, Menu, Board, Schedule, Style,
} satisfies Record<ViewComponent, unknown>;
