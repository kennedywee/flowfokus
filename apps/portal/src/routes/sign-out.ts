import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/sign-out")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { currentStaffAccess, signOut } = await import("../server/workos");
        if (currentStaffAccess().kind !== "workos") return seeOther("/", []);
        const { location, cookies } = await signOut(request);
        return seeOther(location, cookies);
      },
    },
  },
});

function seeOther(location: string, cookies: string[]): Response {
  const headers = new Headers({ Location: location });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}
