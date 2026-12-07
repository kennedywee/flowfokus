import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import { creditTone, mixShares, pieSlice, scaleSpots, spotKinds, type SpotKind } from "@/lib/list-parts";
import { cn } from "@/lib/utils";

const icon = { "aria-hidden": true, focusable: false } as const;

export type DotTone = "neutral" | "good" | "warning" | "critical" | "info" | "violet";

export function Dot({ tone = "neutral", className }: { tone?: DotTone; className?: string }) {
  return <i className={cn("dot", className)} data-tone={tone} aria-hidden="true" />;
}

export function TagChip({ tone = "neutral", children }: { tone?: DotTone; children: ReactNode }) {
  return (
    <span className="tag-chip">
      <Dot tone={tone} />
      {children}
    </span>
  );
}

export type StatusKind = "paid" | "partlyPaid" | "unpaid" | "fulfilled" | "partlyFulfilled" | "unfulfilled";
export type StatusTone = "good" | "warning" | "critical" | "neutral";

const STATUS_ICON: Record<StatusKind, IconName> = {
  paid: "paid",
  partlyPaid: "partlyPaid",
  unpaid: "payments",
  fulfilled: "fulfilled",
  partlyFulfilled: "partlyFulfilled",
  unfulfilled: "unfulfilled",
};

export function StatusMark({
  kind,
  tone = "neutral",
  boxed = false,
  children,
}: {
  kind: StatusKind;
  tone?: StatusTone;
  boxed?: boolean;
  children: ReactNode;
}) {
  return (
    <span className={cn("status-mark", boxed && "status-mark--boxed")} data-tone={tone}>
      <Icon name={STATUS_ICON[kind]} size={14} {...icon} />
      <span className="status-mark__label">{children}</span>
    </span>
  );
}

export function TimeMark({
  fraction,
  tone = "good",
  children,
}: {
  fraction: number;
  tone?: StatusTone;
  children: ReactNode;
}) {
  return (
    <span className="status-mark" data-tone={tone}>
      <Ring fraction={fraction} />
      <span className="status-mark__label">{children}</span>
    </span>
  );
}

function Ring({ fraction }: { fraction: number }) {
  const slice = pieSlice(fraction);
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" className="pie-mark" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.25" />
      {slice ? <path d={slice} fill="currentColor" /> : null}
    </svg>
  );
}

export function CreditRing({ left, total, children }: { left: number; total: number; children?: ReactNode }) {
  const tone = creditTone(left);
  return (
    <span className="credit-ring" data-tone={tone}>
      <Ring fraction={total > 0 ? left / total : 0} />
      <span className="credit-ring__label">{children ?? `${left} of ${total} left`}</span>
    </span>
  );
}

const SPOT_CLASS: Record<SpotKind, string> = { booked: "spot--booked", open: "spot--open", full: "spot--full", past: "spot--past" };

const ROW_MAX = 20;
const COLUMN_MAX = 16;

export function SpotRow({
  capacity,
  booked,
  state = "upcoming",
  cancelled = false,
  label,
}: {
  capacity: number;
  booked: number;
  state?: "upcoming" | "past";
  cancelled?: boolean;
  label?: string;
}) {
  const scaled = scaleSpots(capacity, booked, ROW_MAX);
  const spots = spotKinds(scaled.capacity, scaled.booked, state);
  const width = Math.max(1, cancelled ? Math.min(capacity, ROW_MAX) : spots.length) * 6;
  if (cancelled) {
    return (
      <svg className="spot-row" width={width} height="10" viewBox={`0 0 ${width} 10`} role="img" aria-label={label ?? "Cancelled"}>
        <path className="spot--line" d={`M0 5H${width}`} />
      </svg>
    );
  }
  return (
    <svg
      className="spot-row"
      width={width}
      height="10"
      viewBox={`0 0 ${width} 10`}
      role="img"
      aria-label={label ?? `${booked} of ${capacity} spots booked`}
    >
      {spots.map((kind, index) => (
        <path key={index} className={SPOT_CLASS[kind]} d={`M${index * 6} 10L${index * 6 + 2} 0H${index * 6 + 5}.72L${index * 6 + 3}.72 10Z`} />
      ))}
    </svg>
  );
}

export function SpotColumn({ capacity, booked, state = "upcoming", cancelled = false }: { capacity: number; booked: number; state?: "upcoming" | "past"; cancelled?: boolean }) {
  const scaled = scaleSpots(capacity, booked, COLUMN_MAX);
  const spots = spotKinds(scaled.capacity, scaled.booked, state);
  const height = Math.max(1, spots.length) * 8;
  return (
    <svg
      className="spot-column"
      width="10"
      height={height}
      viewBox={`0 0 10 ${height}`}
      role="img"
      aria-label={cancelled ? "Cancelled" : `${booked} of ${capacity} spots booked`}
    >
      {cancelled ? (
        <path className="spot--cancelled" d={`M2 ${height - 8}l6 6M8 ${height - 8}l-6 6`} />
      ) : (
        spots.map((kind, index) => {
          const y = height - 6.5 - index * 8;
          return <path key={index} className={SPOT_CLASS[kind]} d={`M0 ${y + 2}L10 ${y}V${y + 4.5}L0 ${y + 6.5}Z`} />;
        })
      )}
    </svg>
  );
}

export function SpotKey({ kinds = ["booked", "open", "full"] }: { kinds?: readonly SpotKind[] }) {
  const words: Record<SpotKind, string> = { booked: "Booked", open: "Open", full: "Full", past: "Past" };
  return (
    <span className="spot-key">
      {kinds.map((kind) => (
        <span key={kind} className="spot-key__item">
          <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true" focusable="false">
            <path className={SPOT_CLASS[kind]} d="M0 4L10 2V6.5L0 8.5Z" />
          </svg>
          {words[kind]}
        </span>
      ))}
    </span>
  );
}

export function MixBar({ counts, label }: { counts: readonly number[]; label?: string }) {
  const shares = mixShares(counts);
  const shades = ["ink", "ink-2", "ink-3", "ink-4"] as const;
  return (
    <span className="mix-bar" role="img" aria-label={label ?? `Mix: ${shares.map((share) => `${share}%`).join(", ")}`}>
      {shares.map((share, index) => (
        <i key={index} className="mix-bar__stripe" data-shade={shades[Math.min(index, shades.length - 1)]} style={{ flexGrow: share || 0.0001 }} />
      ))}
    </span>
  );
}

export const MAX_ALLOWANCE_SEGMENTS = 20;

export function AllowanceBar({ limit, label }: { limit: number | null; label: string }) {
  const segments = limit !== null && limit <= MAX_ALLOWANCE_SEGMENTS ? limit : 0;
  const width = Math.max(96, segments * 8);
  return (
    <svg className="spot-row" width={width} height="12" viewBox={`0 0 ${width} 12`} role="img" aria-label={label}>
      {segments ? (
        Array.from({ length: segments }, (_, index) => (
          <path key={index} className="spot--booked" d={`M${index * 8} 12L${index * 8 + 3} 0H${index * 8 + 6}L${index * 8 + 3} 12Z`} />
        ))
      ) : (
        <path className="spot--booked" d="M0 12L3 0H96L93 12Z" />
      )}
    </svg>
  );
}

export function Tile({ size = "default", square = false, children }: { size?: "default" | "small"; square?: boolean; children: ReactNode }) {
  return (
    <span className={cn("tile", size === "small" && "tile--small", square && "tile--square")} aria-hidden="true">
      {children}
    </span>
  );
}
