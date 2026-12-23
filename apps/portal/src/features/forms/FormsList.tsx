import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { CellStack, ListTable, ListTableBody, ListTableCell, ListTableEmpty, ListTableRow, type ListColumn } from "@/components/parts/ListTable";
import { Tile } from "@/components/parts/marks";
import { Icon } from "@/components/ui/icon";
import { useCan, useOrganization, usePageLabel } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { ListFrame, NewLink } from "../build/ListFrame";
import { DidNotLoad } from "../build/States";
import { formSummary } from "./facts";

export const FORM_COLUMNS: ListColumn[] = [{ id: "name", label: "Form" }];
export type LoadedForms = { forms: Schemas["Form"][]; programs: Schemas["ProgramListItem"][] };

export function FormsList({ loaded }: { loaded: Result<LoadedForms> }) {
  const title = usePageLabel("/$org/forms");
  const { slug } = useOrganization();
  const editable = useCan()("settings:manage");
  if (!loaded.ok) {
    return (
      <ListFrame title={title}>
        <DidNotLoad error={loaded.error} title="Forms did not load" />
      </ListFrame>
    );
  }
  const { forms, programs } = loaded.data;
  const programNames = new Map(programs.map(({ id, name }) => [id, name]));
  return (
    <ListFrame title={title} action={editable ? <NewLink to="/$org/forms/new">New form</NewLink> : null}>
      <ListTable label="Forms" columns={FORM_COLUMNS}>
        {forms.length ? (
          <ListTableBody>
            {forms.map((form) => {
              const row = (
                <CellStack
                  lead={
                    <Tile square>
                      <Icon name="customItem" size={16} aria-hidden focusable={false} />
                    </Tile>
                  }
                  title={form.name}
                  sub={formSummary(form, programNames)}
                />
              );
              return (
                <ListTableRow key={form.id}>
                  <ListTableCell>
                    {editable ? (
                      <Link to="/$org/forms/$formId" params={{ org: slug, formId: form.id }} className="list-table__link">
                        {row}
                      </Link>
                    ) : (
                      row
                    )}
                  </ListTableCell>
                </ListTableRow>
              );
            })}
          </ListTableBody>
        ) : (
          <ListTableEmpty title="No forms yet" action={editable ? <NewLink to="/$org/forms/new" secondary>New form</NewLink> : null} />
        )}
      </ListTable>
    </ListFrame>
  );
}
