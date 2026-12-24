import { Fragment, type ReactNode } from "react";
import { type ArrangedSection, arrangeSections, type RecordPageName, type RecordPageSection, type Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useShape } from "../../features/shape/shape";
import { useOrganization } from "../../lib/organization";

const icon = { "aria-hidden": true, focusable: false } as const;

function moveSection<T>(sections: readonly T[], from: number, by: -1 | 1): T[] {
  const to = from + by;
  const moved = sections[from];
  if (moved === undefined || to < 0 || to >= sections.length) return [...sections];
  const left = sections.filter((_, index) => index !== from);
  return [...left.slice(0, to), moved, ...left.slice(to)];
}

const layoutOf = (page: RecordPageName, sections: readonly ArrangedSection[]) =>
  ({ [page]: sections.map(({ id, hidden }) => ({ section: id, ...(hidden ? { hidden } : {}) })) }) as Schemas["AppRecordPages"];

export function RecordSections<Page extends RecordPageName>({ page, sections }: { page: Page; sections: Record<RecordPageSection<Page>, ReactNode> }) {
  const { record_pages: layouts } = useOrganization();
  const { customizing, saving, change } = useShape();
  const arranged = arrangeSections(page, layouts);
  if (!customizing) return arranged.map(({ id, hidden }) => (hidden ? null : <Fragment key={id}>{sections[id]}</Fragment>));
  const arrange = (next: ArrangedSection[]) => void change({ record_pages: layoutOf(page, next) });
  return arranged.map(({ id, label, hidden, kept }, index) => (
    <section key={id} className="shape-section" data-hidden={hidden || undefined} aria-label={`Arrange ${label}`}>
      <div className="shape-section__bar">
        <span>{label}</span>
        {kept ? null : (
          <Button
            type="button"
            variant="ghost"
            size="compact"
            aria-label={`${hidden ? "Show" : "Hide"} ${label}`}
            disabled={saving}
            onClick={() => arrange(arranged.map((section) => (section.id === id ? { ...section, hidden: !hidden } : section)))}
          >
            {hidden ? "Show" : "Hide"}
          </Button>
        )}
        {([-1, 1] as const).map((by) => (
          <Button
            key={by}
            type="button"
            variant="ghost"
            size="icon-compact"
            className={by === -1 ? "move-up" : undefined}
            aria-label={`Move ${label} ${by === -1 ? "up" : "down"}`}
            aria-disabled={saving || index + by < 0 || index + by >= arranged.length || undefined}
            onClick={() => {
              if (!saving && index + by >= 0 && index + by < arranged.length) arrange(moveSection(arranged, index, by));
            }}
          >
            <Icon name="arrowDown" {...icon} />
          </Button>
        ))}
      </div>
      {hidden ? null : <div className="shape-section__content">{sections[id]}</div>}
    </section>
  ));
}
