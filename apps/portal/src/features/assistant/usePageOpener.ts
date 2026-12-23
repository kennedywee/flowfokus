import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { getApp } from "../../lib/app.functions";
import { useOrganization } from "../../lib/organization";
import { readablePages } from "../../lib/pages";
import { draftKey } from "./draft";

export function usePageOpener() {
  const { slug, actor, features } = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const params = { org: slug };

  async function openApp(appId: string) {
    const found = await getApp({ data: { slug, id: appId } });
    const page = found.ok ? found.data.draft?.pages[0] : undefined;
    if (found.ok && page) {
      await navigate({
        to: "/$org/apps/$appSlug/$pageSlug",
        params: { ...params, appSlug: found.data.app.slug, pageSlug: page.slug },
        search: { draft: true },
      });
    } else {
      await navigate({ to: "/$org/apps/$appId", params: { ...params, appId } });
    }
    await router.invalidate();
  }

  function openRecord(page: "member" | "sale" | "program" | "product" | "session", id: string) {
    switch (page) {
      case "member":
        return navigate({ to: "/$org/members/$memberId", params: { ...params, memberId: id } });
      case "sale":
        return navigate({ to: "/$org/sales/$saleId", params: { ...params, saleId: id } });
      case "program":
        return navigate({ to: "/$org/programs/$programId", params: { ...params, programId: id } });
      case "product":
        return navigate({ to: "/$org/products/$productId", params: { ...params, productId: id } });
      case "session":
        return navigate({ to: "/$org/calendar/$occurrenceId", params: { ...params, occurrenceId: id } });
    }
  }

  return async (chatId: string, destination: Schemas["AssistantDestination"]) => {
    const search = { draft: draftKey(chatId, destination) };
    switch (destination.page) {
      case "app":
        return destination.app_id ? openApp(destination.app_id) : undefined;
      case "app_page":
        return destination.app_slug && destination.page_slug
          ? navigate({ to: "/$org/apps/$appSlug/$pageSlug", params: { ...params, appSlug: destination.app_slug, pageSlug: destination.page_slug } })
          : undefined;
      case "new_form":
        return navigate({ to: "/$org/forms/new", params, search });
      case "new_metaobject":
        return navigate({ to: "/$org/metaobjects/new", params, search });
      case "new_product":
        return navigate({ to: "/$org/products/new", params, search });
      case "new_program":
        return navigate({ to: "/$org/programs/new", params, search: { ...search, step: "review" } });
      case "member":
      case "sale":
      case "program":
      case "product":
      case "session":
        return destination.record_id ? openRecord(destination.page, destination.record_id) : undefined;
      case "calendar":
      case "members":
      case "sales":
      case "programs":
      case "products":
      case "forms":
      case "metaobjects":
      case "apps":
      case "automations": {
        const page = readablePages(actor.permissions, features).find(({ path }) => path === `/${destination.page}`);
        return page ? navigate({ to: page.to, params }) : undefined;
      }
    }
  };
}
