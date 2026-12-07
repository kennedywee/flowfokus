import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const LOCAL_VARS = [
  "API_BASE_URL",
  "FLOWFOKUS_DEMO_MODE",
  "FLOWFOKUS_DEMO_TOKEN",
  "WORKER_SECRET",
  "WORKOS_CLIENT_ID",
  "WORKOS_API_KEY",
  "WORKOS_REDIRECT_URI",
  "WORKOS_COOKIE_PASSWORD",
  "WORKOS_API_HOSTNAME",
  "WORKOS_API_PORT",
  "WORKOS_API_HTTPS",
  "WORKOS_BROWSER_URL",
  "FLOWFOKUS_DEV_AUTH_HOSTS",
] as const;

function localVars(): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const name of LOCAL_VARS) {
    const value = process.env[name];
    if (value) vars[name] = value;
  }
  return vars;
}

// WHY: Pre-bundle every @ui-sdk/react entry at dev start so lazy optimization mid-run cannot load a second copy of React in SSR (issue #71).
function uiSdkEntries(): string[] {
  const { exports } = createRequire(import.meta.url)("@ui-sdk/react/package.json") as { exports: Record<string, unknown> };
  return Object.keys(exports)
    .filter((path) => path !== "./package.json")
    .map((path) => `@ui-sdk/react/${path.slice(2)}`);
}

const UI_SDK_ENTRIES = uiSdkEntries();

export default defineConfig(({ command }) => ({
  server: { port: 4001, strictPort: true, allowedHosts: [".on.boat.dev"] },
  preview: { port: 4001, strictPort: true },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  optimizeDeps: { include: UI_SDK_ENTRIES },
  environments: { ssr: { optimizeDeps: { include: UI_SDK_ENTRIES } } },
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
    tailwindcss(),
  ],
}));
