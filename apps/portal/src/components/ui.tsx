import type { ReactNode } from "react";
import { PageActions } from "./PageActions";
import { Icon, type IconName } from "@/components/ui/icon";
import { failureMessage, formatDateTime, formatMoney } from "../lib/format";
import type { Failure } from "../lib/result";
import { Alert, AlertAction, AlertContent, AlertDescription, AlertTitle } from "./ui/alert";
import { Avatar as AvatarRoot, AvatarFallback } from "./ui/avatar";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardHeading, CardIcon, CardTitle } from "./ui/card";
import { Empty as EmptyRoot, EmptyMedia, EmptyTitle } from "./ui/empty";
import { Field as FieldRoot, FieldDescription, FieldError, FieldLabel } from "./ui/field";
import { Skeleton } from "./ui/skeleton";

export type LampState = "off" | "granted" | "denied" | "paid" | "due" | "waiting" | "fulfilled" | "active" | "error";

export type PillTone = "good" | "warning" | "critical" | "info" | "neutral";

const LAMP: Record<LampState, { icon: IconName; tone: PillTone }> = {
  off: { icon: "unfulfilled", tone: "neutral" },
  granted: { icon: "paid", tone: "good" },
  paid: { icon: "paid", tone: "good" },
  fulfilled: { icon: "paid", tone: "good" },
  active: { icon: "paid", tone: "good" },
  denied: { icon: "close", tone: "critical" },
  error: { icon: "close", tone: "critical" },
  due: { icon: "notifications", tone: "warning" },
  waiting: { icon: "length", tone: "info" },
};

export function Lamp({ state }: { state: LampState }) {
  const iconName = LAMP[state].icon;
  return (
    <span className="lamp" data-state={state} aria-hidden="true">
      <Icon name={iconName} aria-hidden="true" focusable="false" />
    </span>
  );
}

export function Status({ state, children }: { state: LampState; children: ReactNode }) {
  const { icon: iconName, tone } = LAMP[state];
  return (
    <Badge tone={tone} className="status">
      <Icon name={iconName} aria-hidden="true" focusable="false" />
      {children}
    </Badge>
  );
}

export function Pill({
  tone = "neutral",
  icon: iconName,
  square = false,
  children,
}: {
  tone?: PillTone;
  icon?: IconName;
  square?: boolean;
  children: ReactNode;
}) {
  return (
    <Badge variant={square ? "square" : "pill"} tone={tone}>
      {iconName ? <Icon name={iconName} aria-hidden="true" focusable="false" /> : null}
      {children}
    </Badge>
  );
}

export function Money({ minor, currency }: { minor: number; currency: string }) {
  return <span className="money">{formatMoney(minor, currency)}</span>;
}

export function Time({ iso, timeZone }: { iso: string; timeZone: string }) {
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {formatDateTime(iso, timeZone)}
    </time>
  );
}

const NOTICE: Record<"info" | "error" | "warning" | "success", { icon: IconName; state: LampState }> = {
  info: { icon: "notifications", state: "waiting" },
  error: { icon: "close", state: "error" },
  warning: { icon: "notifications", state: "due" },
  success: { icon: "paid", state: "granted" },
};

export function Notice({
  tone = "info",
  title,
  children,
  action,
  live = false,
}: {
  tone?: "info" | "error" | "warning" | "success";
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  live?: boolean;
}) {
  const { icon: iconName, state } = NOTICE[tone];
  return (
    <Alert tone={tone} role={live ? (tone === "error" ? "alert" : "status") : undefined}>
      <span className="lamp" data-state={state} aria-hidden="true">
        <Icon name={iconName} aria-hidden="true" focusable="false" />
      </span>
      <AlertContent>
        <AlertTitle>{title}</AlertTitle>
        {children ? <AlertDescription>{children}</AlertDescription> : null}
      </AlertContent>
      {action ? <AlertAction>{action}</AlertAction> : null}
    </Alert>
  );
}

export function FailureNotice({ error, title = "That did not work" }: { error: Failure; title?: string }) {
  return (
    <Notice tone="error" title={title} live>
      <p>{failureMessage(error)}</p>
    </Notice>
  );
}

export function Empty({ title, children, icon: iconName = "unfulfilled" }: { title: string; children?: ReactNode; icon?: IconName }) {
  return (
    <EmptyRoot>
      <EmptyMedia>
        <Icon name={iconName} aria-hidden="true" focusable="false" />
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      {children}
    </EmptyRoot>
  );
}

export function ErrorState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <EmptyRoot className="state" data-tone="error">
      <EmptyMedia className="state__icon">
        <Icon name="notifications" aria-hidden="true" focusable="false" />
      </EmptyMedia>
      <EmptyTitle className="state__title">{title}</EmptyTitle>
      {children}
    </EmptyRoot>
  );
}

export function LoadingState({ label = "Loading", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="state state--loading" role="status" aria-busy="true">
      <p className="state__eyebrow">{label}</p>
      <SkeletonRows rows={rows} />
    </div>
  );
}

export function Plate({
  title,
  description,
  action,
  icon,
  flush = false,
  footer,
  children,
  labelledBy,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  flush?: boolean;
  footer?: ReactNode;
  children: ReactNode;
  labelledBy?: string;
}) {
  const id = labelledBy ?? `plate-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <Card aria-labelledby={id}>
      <CardHeader>
        {icon ? <CardIcon>{icon}</CardIcon> : null}
        <CardHeading>
          <CardTitle id={id}>{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeading>
        {action ? <CardAction>{action}</CardAction> : null}
      </CardHeader>
      <CardContent flush={flush}>{children}</CardContent>
      {footer ? <CardFooter>{footer}</CardFooter> : null}
    </Card>
  );
}

export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <FieldRoot>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </FieldRoot>
  );
}

export function describedBy(id: string, hint?: string, error?: string): string | undefined {
  const ids = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean);
  return ids.length ? ids.join(" ") : undefined;
}

export function SubmitButton({
  pending,
  pendingLabel,
  children,
  disabled = false,
  large = false,
  compact = false,
  variant = "default",
  ...rest
}: {
  pending: boolean;
  pendingLabel: string;
  children: ReactNode;
  disabled?: boolean;
  large?: boolean;
  compact?: boolean;
  variant?: "default" | "secondary" | "ghost" | "destructive";
  "aria-keyshortcuts"?: string;
}) {
  return (
    <Button
      type="submit"
      variant={variant}
      size={compact ? "compact" : large ? "lg" : "default"}
      {...rest}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
    >
      <span className="submit-button__stack">
        <span className="submit-button__layer" aria-hidden={pending || undefined}>
          {children}
        </span>
        <span className="submit-button__layer" aria-hidden={pending ? undefined : true}>
          <span className="spinner" aria-hidden="true" />
          {pendingLabel}
        </span>
      </span>
    </Button>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="skeleton-rows">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} style={{ width: `${88 - index * 9}%` }} />
      ))}
    </div>
  );
}

export function PageHead({
  title,
  meta,
  actions,
  children,
}: {
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head__text">
        <h1>{title}</h1>
        {meta ? <p>{meta}</p> : null}
      </div>
      {children ? <div className="page-head__actions">{children}</div> : null}
      {actions ? <PageActions>{actions}</PageActions> : null}
    </header>
  );
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const named = words.filter((word) => /^\p{L}/u.test(word));
  if (named.length === 0) return (Array.from(words[0]!)[0] ?? "?").toUpperCase();
  const first = Array.from(named[0]!)[0]!;
  const last = named.length > 1 ? Array.from(named[named.length - 1]!)[0]! : "";
  return (first + last).toUpperCase();
}

export function Avatar({ name, size = 24 }: { name: string; size?: number }) {
  return (
    <AvatarRoot size={size} aria-hidden="true">
      <AvatarFallback>{initials(name)}</AvatarFallback>
    </AvatarRoot>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="kbd" aria-hidden="true">
      {children}
    </kbd>
  );
}
