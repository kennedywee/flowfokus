import { type ReactNode, useId, useState } from "react";
import type { ViewComponent, ViewIcon } from "@flowfokus/api";
import { Bars, Card, DayPicker, Empty, Grid, Progress, Ring, Row, type Shared, Stack, Stat, Style, Text, Title } from "@flowfokus/api/view-parts";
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
import { Schedule } from "./Schedule";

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

export const KIT = {
  Stack, Row, Grid, Card, Title, Text, Badge, Avatar, Icon, Stat, Progress, Ring, Bars, Empty, Button, Tabs, Select, Input, Checkbox, Stepper, DayPicker, Dialog, Menu, Board, Schedule, Style,
} satisfies Record<ViewComponent, unknown>;
