import { type ReactNode, useId, useState } from "react";
import type { ViewComponent, ViewIcon } from "@flowfokus/api";
import { Bars, Card, DayPicker, Empty, Grid, Progress, Ring, Row, type Shared, Stack, Stat, Style, Text, Title } from "@flowfokus/api/view-parts";
import {
  Activity, Banknote, Calendar, Check, ChevronLeft, ChevronRight, Clock, Ellipsis, type LucideIcon, MapPin, Package, Pencil, Plus, Search, Shapes, TriangleAlert, Users, X,
} from "lucide-react";

const ICONS: Record<ViewIcon, LucideIcon> = {
  activity: Activity,
  add: Plus,
  calendar: Calendar,
  check: Check,
  close: X,
  edit: Pencil,
  item: Shapes,
  left: ChevronLeft,
  location: MapPin,
  money: Banknote,
  people: Users,
  products: Package,
  right: ChevronRight,
  search: Search,
  time: Clock,
  warning: TriangleAlert,
};

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

function Icon({ name, size = 16, className }: Shared & { name: ViewIcon; size?: number }) {
  const Shape = ICONS[name] ?? Shapes;
  return <Shape size={size} className={className} aria-hidden="true" />;
}

function Badge({ tone = "neutral", className, style, children }: Shared & { tone?: string }) {
  return (
    <span className={join("view-badge", className)} data-tone={tone} style={style}>
      {children}
    </span>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => String.fromCodePoint(word.codePointAt(0) ?? 32).toUpperCase())
    .join("");

function Avatar({ name = "", size = 32, className }: Shared & { name?: string; size?: number }) {
  return (
    <span className={join("view-avatar", className)} style={{ inlineSize: size, blockSize: size }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

const VARIANTS: Partial<Record<string, string>> = { primary: "", ghost: "view-button--ghost", danger: "view-button--danger" };

function Button({ variant = "secondary", icon, disabled, label, onClick, className, style, children }: Shared & { variant?: string; icon?: ViewIcon; disabled?: boolean; label?: string; onClick?: (() => unknown) | undefined }) {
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
    <button
      type="button"
      className={join("button", VARIANTS[variant] ?? "button--quiet", !children && "view-button--icon", className)}
      style={style}
      aria-label={label}
      aria-busy={pending || undefined}
      disabled={disabled || pending}
      onClick={() => void press()}
    >
      {icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

type Option = { value: string; label: string };

function Tabs({ label, items, value, onChange, className }: Shared & { label: string; items: readonly Option[]; value: string; onChange?: (value: string) => unknown }) {
  return (
    <div className={join("view-tabs view-tabs--site", className)} role="group" aria-label={label}>
      {items.map((item) => (
        <button key={item.value} type="button" aria-pressed={item.value === value} onClick={() => void onChange?.(item.value)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

function Select({ label, options, value, placeholder, onChange, className }: Shared & { label: string; options: readonly Option[]; value?: string; placeholder?: string; onChange?: (value: string) => unknown }) {
  return (
    <select className={join("view-input", className)} aria-label={label} value={value ?? ""} onChange={(event) => void onChange?.(event.target.value)}>
      {options.some((option) => option.value === (value ?? "")) ? null : (
        <option value="" disabled>
          {placeholder ?? label}
        </option>
      )}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function Input({ label, value, type = "text", placeholder, hideLabel, onChange, className, style }: Shared & { label: string; value?: string | number; type?: string; placeholder?: string; hideLabel?: boolean; onChange?: (value: string | number | undefined) => unknown }) {
  const id = useId();
  const read = (text: string) => (type === "number" ? (text === "" ? undefined : Number(text)) : text);
  return (
    <div className={join("view-field", className)} style={style}>
      {hideLabel ? null : <label htmlFor={id}>{label}</label>}
      <input
        id={id}
        className="view-input"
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
  return (
    <label className={join("view-check", className)} style={style}>
      <input type="checkbox" checked={checked} onChange={(event) => void onChange?.(event.target.checked)} />
      {label}
    </label>
  );
}

function Stepper({ label, value, min = 0, max = 999, onChange, className, style }: Shared & { label: string; value: number; min?: number; max?: number; onChange?: (value: number) => unknown }) {
  return (
    <div className={join("view-stepper", className)} role="group" aria-label={label} style={style}>
      <Button variant="ghost" label={`Less ${label}`} disabled={value <= min} onClick={() => onChange?.(value - 1)}>
        −
      </Button>
      <output>{value}</output>
      <Button variant="ghost" icon="add" label={`More ${label}`} disabled={value >= max} onClick={() => onChange?.(value + 1)} />
    </div>
  );
}

function Dialog({ open, title, footer, onClose, className, children }: Shared & { open: boolean; title: string; footer?: ReactNode; onClose?: () => unknown }) {
  const id = useId();
  if (!open) return null;
  return (
    <dialog className={join("plate view-dialog", className)} aria-labelledby={id} ref={(node) => node?.showModal()} onClose={() => void onClose?.()}>
      <div className="view-dialog__head">
        <h2 id={id}>{title}</h2>
        <Button variant="ghost" icon="close" label="Close" onClick={onClose} />
      </div>
      <div className="view-dialog__body">{children}</div>
      {footer ? <div className="view-dialog__foot">{footer}</div> : null}
    </dialog>
  );
}

type MenuItem = { label: string; onClick?: () => unknown };

function Menu({ label, items, className, children }: Shared & { label?: string; items: readonly MenuItem[] }) {
  return (
    <details className={join("view-menu", className)} onBlur={({ currentTarget, relatedTarget }) => currentTarget.contains(relatedTarget) || (currentTarget.open = false)}>
      <summary className="button button--quiet" aria-label={label}>
        {children ?? <Ellipsis size={16} aria-hidden="true" />}
      </summary>
      <div>
        {items.map((item, index) => (
          <button
            key={index}
            type="button"
            onClick={({ currentTarget }) => {
              currentTarget.closest("details")?.removeAttribute("open");
              void item.onClick?.();
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
    </details>
  );
}

interface BoardProps extends Shared {
  label: string;
  columns: readonly { id: string; title: string; tone?: string }[];
  cards: readonly { id: string; column: string; title: string; text?: string; tone?: string; badge?: string; moves?: readonly string[] }[];
  onMove?: (card: string, column: string) => unknown;
  onOpen?: (card: string) => unknown;
}

function Board({ label, columns, cards, onMove, onOpen, className, style }: BoardProps) {
  return (
    <div className={join("view-board", className)} role="group" aria-label={label} style={style}>
      {columns.map((column) => {
        const own = cards.filter((card) => card.column === column.id);
        return (
          <section key={column.id} className="view-board__column" data-tone={column.tone} aria-label={column.title}>
            <h3>
              {column.title} <span>{own.length}</span>
            </h3>
            <ul>
              {own.map((card) => {
                const moves = onMove ? columns.filter(({ id }) => id !== column.id && (card.moves?.includes(id) ?? true)) : [];
                return (
                  <li key={card.id} className="view-board__card" data-tone={card.tone}>
                    <button type="button" className="view-board__open" onClick={() => void onOpen?.(card.id)}>
                      <strong>{card.title}</strong>
                      {card.text ? <span>{card.text}</span> : null}
                      {card.badge ? <Badge {...(card.tone ? { tone: card.tone } : {})}>{card.badge}</Badge> : null}
                    </button>
                    {moves.length ? <Menu label={`Move ${card.title}`} items={moves.map(({ id, title }) => ({ label: title, onClick: () => onMove?.(card.id, id) }))} /> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

interface ScheduleProps extends Shared {
  label: string;
  columns: readonly { id: string; title: string }[];
  items: readonly { id: string; column: string; start: string; end: string; title: string; text?: string; tone?: string }[];
  onOpen?: (item: string) => unknown;
}

// WHY: Visitors mostly use a phone, so a day shows as a list by column and not as a wide grid.
function Schedule({ label, columns, items, onOpen, className, style }: ScheduleProps) {
  return (
    <div className={join("view-grid view-agenda", className)} role="group" aria-label={label} style={style}>
      {columns.map((column) => (
        <section key={column.id} aria-label={column.title}>
          <h3>{column.title}</h3>
          {items
            .filter((item) => item.column === column.id)
            .sort((a, b) => a.start.localeCompare(b.start))
            .map((item) => (
              <button key={item.id} type="button" className="view-schedule__item" data-tone={item.tone} onClick={() => void onOpen?.(item.id)}>
                <strong>{item.title}</strong>
                <span>{[`${item.start}–${item.end}`, item.text].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
        </section>
      ))}
    </div>
  );
}

export const KIT = {
  Stack, Row, Grid, Card, Title, Text, Badge, Avatar, Icon, Stat, Progress, Ring, Bars, Empty, Button, Tabs, Select, Input, Checkbox, Stepper, DayPicker, Dialog, Menu, Board, Schedule, Style,
} satisfies Record<ViewComponent, unknown>;
