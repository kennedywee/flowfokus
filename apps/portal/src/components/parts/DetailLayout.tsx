import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { RecordBackdrop, type RecordKind } from "./Backdrop";

const icon = { "aria-hidden": true, focusable: false } as const;

export function DetailLayout({ record, panel, children, className }: { record: RecordKind; panel?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("detail", className)}>
      <RecordBackdrop record={record} />
      <div className="detail__main">{children}</div>
      {panel ? <aside className="detail__panel" aria-label="Details">{panel}</aside> : null}
    </div>
  );
}

export function DetailHero({
  tile,
  title,
  line,
  stats,
  size = "default",
  children,
}: {
  tile?: ReactNode;
  title: string;
  line?: ReactNode;
  stats?: readonly [HeroStat] | readonly [HeroStat, HeroStat];
  size?: "default" | "display";
  children?: ReactNode;
}) {
  return (
    <header className="hero" data-size={size}>
      {tile}
      <div className="hero__text">
        <h1 className="hero__title">{title}</h1>
        {children ? <div className="hero__facts">{children}</div> : null}
        {line ? <p className="hero__line">{line}</p> : null}
      </div>
      {stats?.length ? <HeroStats stats={stats} /> : null}
    </header>
  );
}

export function HeroStats({ stats }: { stats: readonly HeroStat[] }) {
  return (
    <dl className="hero__stats">
      {stats.map((stat, index) => (
        <div key={index} className="hero__stat" data-above={stat.above || undefined}>
          <dt className="hero__label">{stat.label}</dt>
          <dd className="hero__value">{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface HeroStat {
  value: ReactNode;
  label: string;
  above?: boolean;
}

export function HeroTile({ initials, icon: iconName }: { initials?: string; icon?: IconName }) {
  return (
    <span className="tile tile--hero" aria-hidden="true">
      {iconName ? <Icon name={iconName} size={18} {...icon} /> : initials}
    </span>
  );
}

export function PanelGroup({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  const heading = title ? <h2 className="panel-group__title">{title}</h2> : null;
  return (
    <section className="panel-group" aria-label={title}>
      {action ? (
        <div className="panel-group__head panel-group__head--action">
          {heading}
          {action}
        </div>
      ) : (
        heading
      )}
      {children}
    </section>
  );
}

export function PanelRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="panel-row">
      <dt className="panel-row__label">{label}</dt>
      <dd className="panel-row__value">{children}</dd>
    </div>
  );
}

export function PanelRows({ children }: { children: ReactNode }) {
  return <dl className="panel-rows">{children}</dl>;
}

export function PanelAddGroup({ title, addLabel, onAdd, children }: { title: string; addLabel: string; onAdd?: () => void; children?: ReactNode }) {
  return (
    <section className="panel-group" aria-label={title}>
      <div className="panel-group__head">
        <h2 className="panel-group__title">{title}</h2>
        {onAdd ? (
          <button type="button" className="panel-group__add" aria-label={addLabel} onClick={onAdd}>
            <Icon name="plus" size={14} {...icon} />
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function PanelNote({ children, by }: { children: ReactNode; by: string }) {
  return (
    <div className="panel-note">
      <p className="panel-note__text">{children}</p>
      <p className="panel-note__by">{by}</p>
    </div>
  );
}

export function PanelTags({ children }: { children: ReactNode }) {
  return <div className="panel-tags">{children}</div>;
}
