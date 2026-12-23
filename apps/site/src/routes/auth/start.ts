import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/auth/start")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { currentMemberAccess, signInUrl } = await import("../../server/member-auth");
        if (currentMemberAccess().kind !== "workos") return redirectTo("/sign-in");
        const params = new URL(request.url).searchParams;
        const location = await signInUrl(request, params.get("returnTo"), params.get("screen") === "sign-up");
        return location ? redirectTo(location) : new Response("Sign-in is not available on this address.", { status: 404 });
      },
    },
  },
});

function redirectTo(location: string): Response {
  return new Response(null, { status: 307, headers: { Location: location } });
}
