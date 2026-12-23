import { Fragment, type ReactNode } from "react";
import { arrangeSections, type RecordPageName, type RecordPageSection } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";

export function RecordSections<Page extends RecordPageName>({ page, sections }: { page: Page; sections: Record<RecordPageSection<Page>, ReactNode> }) {
  const { record_pages: layouts } = useOrganization();
  return arrangeSections(page, layouts).map(({ id, hidden }) => (hidden ? null : <Fragment key={id}>{sections[id]}</Fragment>));
}
