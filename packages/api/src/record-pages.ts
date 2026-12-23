import type { components } from "./schema.d.ts";

type Layouts = components["schemas"]["AppRecordPages"];
export type RecordPageName = keyof Layouts;
export type RecordPageSection<Page extends RecordPageName> = NonNullable<Layouts[Page]>[number]["section"];

interface Section<Id extends string> {
  id: Id;
  label: string;
  kept: boolean;
}
type Pages = { [Page in RecordPageName]-?: readonly Section<RecordPageSection<Page>>[] };

const TIMELINE = { id: "timeline", label: "Last week and the next 30 days", kept: false } as const;
const APPS = { id: "apps", label: "Sections of apps", kept: true } as const;
const ACTIVITY = { id: "activity", label: "Activity", kept: false } as const;

// WHY: A kept section holds what someone paid, received, or may enter, or is the only place for its work. No app can hide it.
export const RECORD_PAGES: Pages = {
  member: [
    TIMELINE,
    { id: "holds", label: "Holds", kept: true },
    { id: "sales", label: "Recent sales", kept: true },
    { id: "bookings", label: "Bookings", kept: false },
    APPS,
    { id: "forms", label: "Forms", kept: false },
    ACTIVITY,
  ],
  program: [TIMELINE, { id: "sessions", label: "Sessions", kept: true }, { id: "ways", label: "Ways to book", kept: false }, APPS],
  sale: [{ id: "items", label: "Items", kept: true }, { id: "payments", label: "Payments", kept: true }, APPS, ACTIVITY],
};

export const RECORD_PAGE_NAMES = ["member", "program", "sale"] as const satisfies RecordPageName[];

export type ArrangedSection<Id extends string = string> = Section<Id> & { hidden: boolean };

export function arrangeSections<Page extends RecordPageName>(page: Page, layouts: Layouts | undefined): ArrangedSection<RecordPageSection<Page>>[] {
  const all: Pages[Page] = RECORD_PAGES[page];
  const layout = layouts?.[page] ?? [];
  const named = layout.flatMap(({ section, hidden = false }) => all.filter(({ id }) => id === section).map((found) => ({ ...found, hidden: hidden && !found.kept })));
  return [...named, ...all.filter(({ id }) => !named.some((found) => found.id === id)).map((left) => ({ ...left, hidden: false }))];
}
