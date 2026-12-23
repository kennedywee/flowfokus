import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { CellStack, ListTable, ListTableBody, ListTableCell, ListTableEmpty, ListTableRow, type ListColumn } from "@/components/parts/ListTable";
import { Tile } from "@/components/parts/marks";
import { Icon } from "@/components/ui/icon";
import { useCan, useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { ListFrame, NewLink } from "../build/ListFrame";
import { DidNotLoad } from "../build/States";

export const OBJECT_COLUMNS: ListColumn[] = [
  { id: "name", label: "Metaobject" },
  { id: "entries", label: "Entries", width: "96px", align: "end" },
];

export function ObjectsList({ objects }: { objects: Result<Schemas["ObjectDefinition"][]> }) {
  const { slug } = useOrganization();
  const editable = useCan()("settings:manage");
  if (!objects.ok) {
    return (
      <ListFrame title="Metaobjects">
        <DidNotLoad error={objects.error} title="Metaobjects did not load" />
      </ListFrame>
    );
  }
  return (
    <ListFrame title="Metaobjects" action={editable ? <NewLink to="/$org/metaobjects/new">New metaobject</NewLink> : null}>
      <ListTable label="Metaobjects" columns={OBJECT_COLUMNS}>
        {objects.data.length ? (
          <ListTableBody>
            {objects.data.map((object) => (
              <ListTableRow key={object.id}>
                <ListTableCell>
                  <Link to="/$org/metaobjects/$objectId" params={{ org: slug, objectId: object.id }} className="list-table__link">
                    <CellStack
                      lead={
                        <Tile square>
                          <Icon name="display" size={16} aria-hidden focusable={false} />
                        </Tile>
                      }
                      title={object.name}
                      sub={object.fields.map(({ label }) => label).join(", ")}
                    />
                  </Link>
                </ListTableCell>
                <ListTableCell align="end" className="cell-figure">{object.entry_count}</ListTableCell>
              </ListTableRow>
            ))}
          </ListTableBody>
        ) : (
          <ListTableEmpty
            title="No metaobjects yet"
            action={editable ? <NewLink to="/$org/metaobjects/new" secondary>New metaobject</NewLink> : null}
          />
        )}
      </ListTable>
    </ListFrame>
  );
}
