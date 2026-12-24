import { useRouter, useNavigate } from "@tanstack/react-router";
import { useOrganization } from "../../lib/organization";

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
    await (app && isLive
      ? navigate({ to: "/$org/apps/$appSlug/$pageSlug", params: { org: slug, appSlug: app, pageSlug: page }, replace: true })
      : navigate({ to: LAYOUT, params: { org: slug }, replace: true }));
  };
}
