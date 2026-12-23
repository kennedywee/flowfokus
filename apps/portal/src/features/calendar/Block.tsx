import { Link } from "@tanstack/react-router";
import { SpotRow } from "@/components/parts/marks";
import type { SessionState } from "../schedule/facts";

export type BlockKind = "group_class" | "appointment" | "event";
export type Density = "full" | "compact" | "tight";

export function CalendarBlock({
  kind,
  state,
  density = "full",
  variant = "day",
  time,
  name,
  status,
  spots,
  label,
  href,
  navId,
  active = true,
  onActive,
}: {
  kind: BlockKind;
  state: SessionState;
  density?: Density;
  variant?: "day" | "week";
  time: string;
  name: string;
  status: string;
  spots?: { capacity: number; booked: number };
  label?: string;
  href?: { org: string; occurrenceId: string };
  navId?: string;
  active?: boolean;
  onActive?: (id: string) => void;
}) {
  const className = "cal-block";
  const data = { "data-kind": kind, "data-state": state, "data-density": density, "data-variant": variant } as const;
  const inner = (
    <>
      <span className="cal-block__time" suppressHydrationWarning>
        {time}
      </span>
      <span className="cal-block__name">{name}</span>
      <span className="cal-block__meta" suppressHydrationWarning>
        {spots ? <SpotRow capacity={spots.capacity} booked={spots.booked} state={state === "ended" ? "past" : "upcoming"} cancelled={state === "cancelled"} /> : null}
        <span className="cal-block__status">{status}</span>
      </span>
    </>
  );
  if (!href) {
    return (
      <span className={className} {...data}>
        {inner}
      </span>
    );
  }
  return (
    <Link
      to="/$org/calendar/$occurrenceId"
      params={{ org: href.org, occurrenceId: href.occurrenceId }}
      className={className}
      {...data}
      data-nav-id={navId}
      tabIndex={active ? 0 : -1}
      aria-label={label}
      onFocus={() => navId && onActive?.(navId)}
    >
      {inner}
    </Link>
  );
}

export function FreeBlock({
  time,
  label,
  density = "full",
  navId,
  active = true,
  onActive,
  onClick,
}: {
  time: string;
  label: string;
  density?: Density;
  navId?: string;
  active?: boolean;
  onActive?: (id: string) => void;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className="cal-block cal-free"
      data-density={density}
      data-nav-id={navId}
      tabIndex={active ? 0 : -1}
      aria-label={label}
      onFocus={() => navId && onActive?.(navId)}
      onClick={onClick}
    >
      <span className="cal-block__time">{time}</span>
      <span className="cal-block__status">Open</span>
    </button>
  );
}
