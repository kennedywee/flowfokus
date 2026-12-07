import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";

export function Section({
  id,
  title,
  more,
  action,
  children,
}: {
  id: string;
  title: string;
  more?: { open: boolean; onToggle: () => void } | null;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="member-section" aria-labelledby={`${id}-title`}>
      <div className="member-section__head">
        <h2 id={`${id}-title`}>{title}</h2>
        {more ? (
          <button type="button" className="member-section__more" aria-expanded={more.open} onClick={more.onToggle}>
            {more.open ? "Show fewer" : "View all"}
            <Icon name={more.open ? "chevronDown" : "chevronRight"} size={12} aria-hidden focusable={false} />
          </button>
        ) : null}
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="member-empty">{children}</p>;
}
