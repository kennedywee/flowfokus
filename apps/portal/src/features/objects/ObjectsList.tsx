import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { CellStack, ListGroup, ListTable, ListTableBody, ListTableCell, ListTableEmpty, ListTableRow, type ListColumn } from "@/components/parts/ListTable";
import { Tile } from "@/components/parts/marks";
import { Icon, type IconName } from "@/components/ui/icon";
import { useCan, useOrganization, usePageLabel } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { ListFrame, NewLink } from "../build/ListFrame";
import { DidNotLoad } from "../build/States";
import { knownScreens, SCREENS } from "./screens";

export const OBJECT_COLUMNS: ListColumn[] = [
  { id: "name", label: "Metaobject" },
  { id: "entries", label: "Entries", width: "96px", align: "end" },
];

interface Loaded {
  objects: Result<Schemas["ObjectDefinition"][]>;
  screens: Result<Schemas["ScreenFields"][]>;
}

const fieldNames = (fields: readonly Schemas["FormField"][]) => fields.map(({ label }) => label).join(", ");

export function ObjectsList({ objects, screens }: Loaded) {
  const title = usePageLabel("/$org/metaobjects");
  const editable = useCan()("settings:manage");
  const builtIn = screens.ok ? knownScreens(screens.data) : [];
  const failed = !objects.ok ? objects : editable && !screens.ok ? screens : null;
  return (
    <ListFrame title={title} action={editable && !failed ? <NewLink to="/$org/metaobjects/new">New metaobject</NewLink> : null}>
      {failed ? <DidNotLoad error={failed.error} title="Metaobjects did not load" /> : null}
      {!failed && objects.ok ? (
        <ListTable label="Metaobjects" columns={OBJECT_COLUMNS}>
          {editable && screens.ok ? (
            <>
              <ListGroup label="Built-in" count={builtIn.length}>
                <ListTableBody>
                  {builtIn.map((screen) => (
                    <ScreenRow key={screen.screen} {...screen} />
                  ))}
                </ListTableBody>
              </ListGroup>
              {objects.data.length ? (
                <ListGroup label="Added" count={objects.data.length}>
                  <ListTableBody>
                    {objects.data.map((object) => (
                      <ObjectRow key={object.id} object={object} />
                    ))}
                  </ListTableBody>
                </ListGroup>
              ) : null}
            </>
          ) : objects.data.length ? (
            <ListTableBody>
              {objects.data.map((object) => (
                <ObjectRow key={object.id} object={object} />
              ))}
            </ListTableBody>
          ) : (
            <ListTableEmpty title="No metaobjects yet" />
          )}
        </ListTable>
      ) : null}
    </ListFrame>
  );
}

function ScreenRow({ screen, fields }: Schemas["ScreenFields"]) {
  const { slug } = useOrganization();
  const { name, icon } = SCREENS[screen];
  return (
    <ListTableRow>
      <ListTableCell>
        <Link to="/$org/metaobjects/fields/$screen" params={{ org: slug, screen }} className="list-table__link">
          <CellStack lead={<ObjectTile icon={icon} />} title={name} sub={fieldNames(fields) || "No custom fields"} />
        </Link>
      </ListTableCell>
      <ListTableCell align="end" className="cell-muted">—</ListTableCell>
    </ListTableRow>
  );
}

function ObjectRow({ object }: { object: Schemas["ObjectDefinition"] }) {
  const { slug } = useOrganization();
  return (
    <ListTableRow>
      <ListTableCell>
        <Link to="/$org/metaobjects/$objectId" params={{ org: slug, objectId: object.id }} className="list-table__link">
          <CellStack lead={<ObjectTile icon="display" />} title={object.name} sub={fieldNames(object.fields)} />
        </Link>
      </ListTableCell>
      <ListTableCell align="end" className="cell-figure">{object.entry_count}</ListTableCell>
    </ListTableRow>
  );
}

function ObjectTile({ icon }: { icon: IconName }) {
  return (
    <Tile square>
      <Icon name={icon} size={16} aria-hidden focusable={false} />
    </Tile>
  );
}
