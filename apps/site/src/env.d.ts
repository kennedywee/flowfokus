/// <reference types="vite/client" />

// WHY: Ambient declaration files cannot use top-level import statements without turning the file into a module; disable consistent-type-imports for SiteEnv here.
declare module "cloudflare:workers" {
  // oxlint-disable-next-line typescript/consistent-type-imports
  export const env: import("./server/member-access").SiteEnv;
}
