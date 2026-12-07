import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/callback")({
  server: {
    handlers: {
      GET: async (context) => {
        const { currentStaffAccess, linkRedirect } = await import("../server/workos");
        if (currentStaffAccess().kind !== "workos") return redirectTo("/");
        const { handleCallbackRoute } = await import("@workos/authkit-tanstack-react-start");
        const response = await handleCallbackRoute({ onError: () => redirectTo("/?sign_in=failed") })(context);
        return linkRedirect(response, context.request);
      },
    },
  },
});

function redirectTo(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location } });
}
