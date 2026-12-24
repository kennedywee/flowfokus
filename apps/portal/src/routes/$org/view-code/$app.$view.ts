import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$org/view-code/$app/$view")({
  server: {
    handlers: {
      GET: async ({ request, params: { org, app, view } }) => {
        const { callStaff } = await import("../../../server/api");
        const draft = new URL(request.url).searchParams.get("draft") === "true";
        const found = await callStaff(org, (api) =>
          api.GET("/staff/app-views/{app}/{view}", { params: { path: { app, view }, query: draft ? { draft } : {} } }),
        );
        if (!found.ok) return new Response("The view did not load.", { status: found.error.status || 502 });
        return new Response(found.data.code, { headers: { "Content-Type": "text/javascript; charset=utf-8" } });
      },
    },
  },
});
