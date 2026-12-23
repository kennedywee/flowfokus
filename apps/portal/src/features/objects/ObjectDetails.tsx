import { useState } from "react";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { Button, buttonVariants } from "@/components/ui/button";
import { PageActions } from "../../components/PageActions";
import { Kbd } from "../../components/ui";
import { useCan, useOrganization } from "../../lib/organization";
import { useShortcut } from "../../lib/shortcuts";
import { archiveObject } from "../../lib/staff.functions";
import { AppTable } from "../apps/AppTable";
import { ArchiveMenu } from "../build/ArchiveMenu";
import { EntryDialog } from "./EntryDialog";
import { shownFields } from "./facts";

export function ObjectDetails({ object, entries }: { object: Schemas["ObjectDefinition"]; entries: Schemas["ObjectEntry"][] }) {
  const { slug } = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const can = useCan();
  const editable = can("settings:manage");
  const canWrite = can("members:create");
  const [editing, setEditing] = useState<Schemas["ObjectEntry"] | "new" | null>(null);
  const edit = { to: "/$org/metaobjects/$objectId/edit", params: { org: slug, objectId: object.id } } as const;
  useShortcut("e", () => void navigate(edit), { enabled: editable && editing === null });
  async function leave() {
    await navigate({ to: "/$org/metaobjects", params: { org: slug }, replace: true });
    await router.invalidate();
  }
  const table = {
    title: object.name,
    object_id: object.id,
    object_name: object.name,
    fields: object.fields,
    columns: shownFields(object.fields),
    actions: [],
    entries,
  };
  return (
    <DetailLayout record="app">
      <DetailHero
        tile={<HeroTile icon="display" />}
        title={object.name}
        stats={[{ value: entries.length, label: entries.length === 1 ? "entry" : "entries" }]}
      />
      <PageActions>
        {canWrite ? (
          <Button type="button" size="compact" onClick={() => setEditing("new")}>
            Add entry
          </Button>
        ) : null}
        {editable ? (
          <>
            <Link {...edit} className={buttonVariants({ variant: "secondary", size: "compact" })} aria-keyshortcuts="E">
              Edit
              <Kbd>E</Kbd>
            </Link>
            <ArchiveMenu
              noun="metaobject"
              name={object.name}
              send={() => archiveObject({ data: { slug, id: object.id } })}
              onArchived={() => void leave()}
            />
          </>
        ) : null}
      </PageActions>
      <AppTable table={table} onOpen={setEditing} onChanged={() => router.invalidate({ sync: true })} />
      {editing ? (
        <EntryDialog
          object={object}
          entry={editing === "new" ? undefined : editing}
          editable={canWrite}
          onClose={() => setEditing(null)}
          onSaved={() => router.invalidate({ sync: true })}
        />
      ) : null}
    </DetailLayout>
  );
}
