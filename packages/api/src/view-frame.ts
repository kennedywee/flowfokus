export const VIEW_FRAME_PATH = "/view-frame";

const SCRIPT = `
const workers = new Map();
addEventListener("message", ({ source, data, ports }) => {
  if (source !== parent) return;
  const { id, code } = data;
  if (code === undefined) {
    const old = workers.get(id);
    old?.worker.terminate();
    if (old) URL.revokeObjectURL(old.url);
    workers.delete(id);
    return;
  }
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  let worker;
  try {
    worker = new Worker(url);
  } catch (error) {
    URL.revokeObjectURL(url);
    parent.postMessage({ id, problem: String(error?.message || error) }, "*");
    return;
  }
  workers.set(id, { worker, url });
  worker.onerror = ({ message }) => parent.postMessage({ id, problem: message || "The code stopped." }, "*");
  worker.postMessage(null, [ports[0]]);
});
`;

// WHY: This page has no origin, no session, and no network. Each view runs in a worker in it, so a view that never ends cannot stop the portal.
export const viewFramePage = (nonce: string) => `<!doctype html><meta charset="utf-8"><title>Views</title><script nonce="${nonce}">${SCRIPT}</script>`;

export const viewFrameHeaders = (nonce: string): Record<string, string> => ({
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "worker-src blob:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "sandbox allow-scripts",
  ].join("; "),
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
});
