import { useCallback } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";

type Entry = Schemas["ObjectEntry"];

type RecordName = NonNullable<Schemas["AppTable"]["record"]>;

export function useOpenRecord(): (record: RecordName, entry: Entry) => void {
  const { slug: org } = useOrganization();
  const navigate = useNavigate();
  return useCallback((record, { id, values }) => {
    switch (record) {
      case "member":
        return void navigate({ to: "/$org/members/$memberId", params: { org, memberId: id } });
      case "program":
        return void navigate({ to: "/$org/programs/$programId", params: { org, programId: id } });
      case "session":
        return void navigate({ to: "/$org/calendar/$occurrenceId", params: { org, occurrenceId: id } });
      case "booking":
        return void navigate({ to: "/$org/calendar/$occurrenceId", params: { org, occurrenceId: String(values.session) } });
      case "sale":
        return void navigate({ to: "/$org/sales/$saleId", params: { org, saleId: id } });
    }
  }, [navigate, org]);
}

export function useRecordOpener(record: RecordName | undefined): ((entry: Entry) => void) | undefined {
  const openRecord = useOpenRecord();
  return record ? (entry) => openRecord(record, entry) : undefined;
}
