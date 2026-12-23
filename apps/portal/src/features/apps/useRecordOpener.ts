import { useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";

type Entry = Schemas["ObjectEntry"];

export function useRecordOpener(record: Schemas["AppTable"]["record"]): ((entry: Entry) => void) | undefined {
  const { slug: org } = useOrganization();
  const navigate = useNavigate();
  if (!record) return undefined;
  return ({ id, values }) => {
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
  };
}
