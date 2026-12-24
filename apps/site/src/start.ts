import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { VIEW_FRAME_PATH, viewFrameHeaders, viewFramePage } from "@flowfokus/api";
import { createNonce, csrfOptions, rejectUnsafeRequest, securityHeaders, withHeaders } from "./server/boundary";

const dev = import.meta.env.DEV;

const boundaryMiddleware = createMiddleware().server(async ({ request, handlerType, next }) => {
  const rejected = rejectUnsafeRequest(request, handlerType, dev);
  if (rejected) return withHeaders(rejected, securityHeaders(createNonce(), dev));

  if (new URL(request.url).pathname === VIEW_FRAME_PATH) {
    const nonce = createNonce();
    return new Response(viewFramePage(nonce), { headers: viewFrameHeaders(nonce) });
  }

  // WHY: Dynamic import keeps WorkOS server code out of browser bundles.
  const { formTargets } = await import("./server/member-auth");
  const nonce = createNonce();
  const result = await next({ context: { nonce } });
  return { ...result, response: withHeaders(result.response, securityHeaders(nonce, dev, formTargets())) };
});

const workosMiddleware = createMiddleware().server(async (args) => {
  const { runWorkosMiddleware } = await import("./server/member-auth");
  return runWorkosMiddleware(args);
});

export const startInstance = createStart(() => ({
  // WHY: Custom start instances disable default CSRF protection; run it on mutations while allowing top-level GET page loads.
  requestMiddleware: [
    boundaryMiddleware,
    createCsrfMiddleware(csrfOptions),
    workosMiddleware,
  ],
}));
