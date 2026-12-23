import { useState } from "react";
import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { ListTable, ListTableBody, ListTableCell, ListTableEmpty, ListTableRow } from "@/components/parts/ListTable";
import { ListPager } from "../../components/ListPager";
import { useCan, useOrganization } from "../../lib/organization";
import { PAGE_SIZE, pageRange, rangeLabel } from "../../lib/paging";
import { entryText } from "../objects/facts";

type Table = Schemas["AppTable"];
type Entry = Schemas["ObjectEntry"];

export function AppTable({ table, onOpen }: { table: Table; onOpen: ((entry: Entry) => void) | undefined }) {
  const [chosen, setPage] = useState(1);
  const { from, to, pages } = pageRange(chosen, PAGE_SIZE, table.entries.length);
  const page = Math.min(chosen, pages);
  const fields = table.columns.flatMap((id) => table.fields.find((field) => field.id === id) ?? []);
  const columns = fields.map(({ id, label }) => ({ id, label, width: "minmax(112px, 1fr)" }));
  return (
    <>
      <div className="app-table">
        <ListTable label={table.title} columns={columns} density="one-line">
          {table.entries.length ? (
            <ListTableBody>
              {table.entries.slice(Math.max(from - 1, 0), to).map((entry) => (
                <ListTableRow key={entry.id}>
                  {fields.map((field, index) => (
                    <ListTableCell key={field.id}>
                      {index === 0 && onOpen ? (
                        <button type="button" className="app-table__open" aria-label={`Open ${entry.display_name}`} onClick={() => onOpen(entry)}>
                          {entryText(entry, field)}
                        </button>
                      ) : (
                        <Value entry={entry} field={field} />
                      )}
                    </ListTableCell>
                  ))}
                </ListTableRow>
              ))}
            </ListTableBody>
          ) : (
            <ListTableEmpty title="No entries yet" />
          )}
        </ListTable>
      </div>
      {pages > 1 ? (
        <ListPager
          label={`${table.title} pages`}
          range={rangeLabel(page, PAGE_SIZE, table.entries.length, "entries")}
          page={page}
          pages={pages}
          onPage={setPage}
        />
      ) : null}
    </>
  );
}

function Value({ entry, field }: { entry: Entry; field: Schemas["FormField"] }) {
  const { slug } = useOrganization();
  const can = useCan();
  const reference = entry.references[field.id];
  const text = <span className={entry.values[field.id] === undefined ? "cell-faint" : undefined}>{entryText(entry, field)}</span>;
  if (reference?.target === "member" && can("members:read")) {
    return (
      <Link to="/$org/members/$memberId" params={{ org: slug, memberId: reference.id }} className="app-table__link">
        {reference.name}
      </Link>
    );
  }
  if (reference?.target === "program" && can("programs:read")) {
    return (
      <Link to="/$org/programs/$programId" params={{ org: slug, programId: reference.id }} className="app-table__link">
        {reference.name}
      </Link>
    );
  }
  return text;
}
