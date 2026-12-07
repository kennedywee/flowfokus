import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const LOCAL_VARS = [
  "API_BASE_URL",
  "SITE_BASE_DOMAINS",
  "WORKER_SECRET",
  "WORKOS_CLIENT_ID",
  "WORKOS_API_KEY",
  "WORKOS_REDIRECT_URI",
  "WORKOS_COOKIE_PASSWORD",
  "WORKOS_API_HOSTNAME",
  "WORKOS_API_PORT",
  "WORKOS_API_HTTPS",
  "WORKOS_BROWSER_URL",
] as const;

function localVars(): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const name of LOCAL_VARS) {
    const value = process.env[name];
    if (value) vars[name] = value;
  }
  return vars;
}

export default defineConfig(({ command }) => ({
  server: { port: 4002, strictPort: true, allowedHosts: [".localhost", ".on.boat.dev"] },
  preview: { port: 4002, strictPort: true },
  plugins: [
    cloudflare({
      viteEnvironment: { name: "ssr" },
      // WHY: Portal and site run side by side, so disable shared inspector port.
      inspectorPort: false,
      ...(command === "serve" ? { config: { vars: localVars() } } : {}),
    }),
    // WHY: Keep router temp files on the same mounted filesystem as routeTree.gen.ts so atomic rename works in Docker.
    tanstackStart({ router: { tmpDir: "./src/.tanstack/tmp" } }),
    viteReact(),
  ],
}));
