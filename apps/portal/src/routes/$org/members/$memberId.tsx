import { createFileRoute } from "@tanstack/react-router";
import { FailureNotice } from "../../../components/ui";
import { MemberDetails, MemberDetailsLoading } from "../../../features/members/MemberDetails";
import { getMemberRecord } from "../../../lib/staff.functions";
import { isUuid } from "../../../lib/validate";

type Loaded = Awaited<ReturnType<typeof getMemberRecord>>;

export const Route = createFileRoute("/$org/members/$memberId")({
  loader: async ({ params }): Promise<Loaded & { loadedAt: number }> => {
    const loadedAt = Date.now();
    if (!isUuid(params.memberId)) {
      return { ok: false as const, error: { status: 404, code: "not_found" as const, message: "Member not found" }, loadedAt };
    }
    return { ...(await getMemberRecord({ data: { slug: params.org, id: params.memberId } })), loadedAt };
  },
  staticData: {
    actionsReserve: (data, permissions) => {
      const loaded = data as Loaded | undefined;
      if (!loaded?.ok) return undefined;
      const canSell = permissions.includes("purchases:create");
      const canMenu =
        permissions.includes("members:link") || (canSell && Boolean(loaded.data.member.renewal));
      if (canSell) return "button";
      return canMenu ? "icon" : undefined;
    },
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.ok ? loaded.data.member.name : undefined;
    },
  },
  pendingComponent: MemberDetailsLoading,
  component: MemberPage,
});

function MemberPage() {
  const record = Route.useLoaderData();
  if (!record.ok) {
    return (
      <div className="page">
        <FailureNotice error={record.error} title="This member did not load" />
      </div>
    );
  }
  return <MemberDetails record={record.data} loadedAt={record.loadedAt} />;
}
