import { useState } from "react";
import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { ListTable, ListTableBody, ListTableCell, ListTableEmpty, ListTableRow } from "@/components/parts/ListTable";
import { ListPager } from "../../components/ListPager";
import { Button } from "@/components/ui/button";
import { useCan, useOrganization } from "../../lib/organization";
import { PAGE_SIZE, pageRange, rangeLabel } from "../../lib/paging";
import { entryText } from "../objects/facts";
import { ActionDialog } from "./ActionDialog";
import { actionsWidth } from "./facts";

type Table = Schemas["AppTable"];
type Entry = Schemas["ObjectEntry"];

export function AppTable({ table, onOpen, onChanged }: { table: Table; onOpen: ((entry: Entry) => void) | undefined; onChanged: () => Promise<void> }) {
  const canRun = useCan()("members:create");
  const [running, setRunning] = useState<{ action: Schemas["AppAction"]; entry: Entry } | null>(null);
  const [chosen, setPage] = useState(1);
  const { from, to, pages } = pageRange(chosen, PAGE_SIZE, table.entries.length);
  const page = Math.min(chosen, pages);
  const fields = table.columns.flatMap((id) => table.fields.find((field) => field.id === id) ?? []);
  const showActions = canRun && table.entries.some(({ available_actions }) => available_actions.length > 0);
  const columns = [
    ...fields.map(({ id, label }) => ({ id, label, width: "minmax(112px, 1fr)" })),
    ...(showActions ? [{ id: "actions", label: "Actions", width: actionsWidth(table), hideLabel: true }] : []),
  ];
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
                  {showActions ? (
                    <ListTableCell align="end" className="app-table__pinned">
                      <span className="app-table__actions">
                        {table.actions
                          .filter(({ id }) => entry.available_actions.includes(id))
                          .map((action) => (
                            <Button
                              key={action.id}
                              type="button"
                              variant="secondary"
                              size="compact"
                              aria-label={`${action.label} ${entry.display_name}`}
                              disabled={!onOpen}
                              onClick={() => setRunning({ action, entry })}
                            >
                              {action.label}
                            </Button>
                          ))}
                      </span>
                    </ListTableCell>
                  ) : null}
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
      {running && table.object_id ? (
        <ActionDialog
          objectId={table.object_id}
          action={running.action}
          entry={running.entry}
          fields={table.fields}
          onClose={() => setRunning(null)}
          onRan={onChanged}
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
  if (reference?.target === "sale" && can("purchases:read")) {
    return (
      <Link to="/$org/sales/$saleId" params={{ org: slug, saleId: reference.id }} className="app-table__link">
        {reference.name}
      </Link>
    );
  }
  return text;
}
