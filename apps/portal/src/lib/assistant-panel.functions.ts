// WHY: Stored in an httpOnly cookie so SSR draws an open assistant without a shift.
import { createServerFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import { type AssistantPanel, assistantPanelInput, parseAssistantPanel, slugInput, type SlugInput } from "./validate";

const ONE_DAY = 60 * 60 * 24;
const cookieName = (slug: string) => `flowfokus_assistant_${slug}`;

export const getAssistantPanel = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(async ({ data }): Promise<AssistantPanel> => parseAssistantPanel(getCookie(cookieName(data.slug))));

export const saveAssistantPanel = createServerFn({ method: "POST" })
  .validator((input: SlugInput & AssistantPanel) => assistantPanelInput(input))
  .handler(async ({ data: { slug, ...panel } }): Promise<{ ok: true }> => {
    setCookie(cookieName(slug), JSON.stringify(panel), {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: !import.meta.env.DEV,
      maxAge: ONE_DAY,
    });
    return { ok: true };
  });
