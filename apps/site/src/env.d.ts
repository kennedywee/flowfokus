/// <reference types="vite/client" />

declare module "cloudflare:workers" {
  export const env: {
    API_BASE_URL?: string;
    SITE_BASE_DOMAINS?: string;
    WORKER_SECRET?: string;
    WORKOS_CLIENT_ID?: string;
    WORKOS_API_KEY?: string;
    WORKOS_REDIRECT_URI?: string;
    WORKOS_COOKIE_PASSWORD?: string;
    WORKOS_VERIFIED?: string;
    WORKOS_API_HOSTNAME?: string;
    WORKOS_API_PORT?: string;
    WORKOS_API_HTTPS?: string;
    WORKOS_BROWSER_URL?: string;
  };
}
