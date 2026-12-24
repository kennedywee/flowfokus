import { useRouter, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";

function recordPage(org: string, { screen, id }: NonNullable<Schemas["ShapePreview"]["record"]>) {
  if (screen === "member") return { to: "/$org/members/$memberId", params: { org, memberId: id } } as const;
  if (screen === "program") return { to: "/$org/programs/$programId", params: { org, programId: id } } as const;
  return { to: "/$org/sales/$saleId", params: { org, saleId: id } } as const;
}

const LAYOUT = "/$org";
const PREVIEW = "/$org/preview/$chatId/$changeId/$page";

export function useLeavePreview() {
  const { slug } = useOrganization();
  const router = useRouter();
  const navigate = useNavigate();
  // WHY: A new page has an address only after it is live, so the layout loads again before the page opens.
  return async (changeId: string) => {
    const shown = router.state.matches.find(({ routeId }) => routeId === PREVIEW);
    const { changeId: open, page } = (shown?.params ?? {}) as { changeId?: string; page?: string };
    if (open !== changeId || !page) return router.invalidate({ sync: true });
    await router.invalidate({ sync: true, filter: ({ routeId }) => routeId === LAYOUT });
    const layout = router.state.matches.find((match) => match.routeId === LAYOUT)?.loaderData;
    const organization = layout?.organization?.ok ? layout.organization.data : null;
    const app = organization?.sidebar?.app;
    const isLive = organization?.apps?.some((live) => live.slug === app && live.pages.some((item) => item.slug === page));
    const preview = shown?.loaderData as Result<Schemas["ShapePreview"]> | undefined;
    const record = preview?.ok ? preview.data.record : undefined;
    // WHY: The preview of a section has no page of its own, so it goes back to a record that shows the section.
    if (record) return navigate({ ...recordPage(slug, record), replace: true });
    await (app && isLive
      ? navigate({ to: "/$org/apps/$appSlug/$pageSlug", params: { org: slug, appSlug: app, pageSlug: page }, replace: true })
      : navigate({ to: LAYOUT, params: { org: slug }, replace: true }));
  };
}
