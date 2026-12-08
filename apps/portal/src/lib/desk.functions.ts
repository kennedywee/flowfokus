// WHY: Stored in an httpOnly cookie so SSR knows the branch selection without exposing it to scripts.
import { createServerFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import { ALL_LOCATIONS, deskLocationInput, isUuid, slugInput, type DeskLocationInput, type SlugInput } from "./validate";

const ONE_YEAR = 60 * 60 * 24 * 365;

function cookieName(slug: string): string {
  return `flowfokus_desk_${slug}`;
}

export const getDeskLocation = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(async ({ data }): Promise<string | null> => {
    const value = getCookie(cookieName(data.slug));
    if (value === ALL_LOCATIONS) return ALL_LOCATIONS;
    return isUuid(value) ? value.toLowerCase() : null;
  });

export const setDeskLocation = createServerFn({ method: "POST" })
  .validator((input: DeskLocationInput) => deskLocationInput(input))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    setCookie(cookieName(data.slug), data.location_id, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: !import.meta.env.DEV,
      maxAge: ONE_YEAR,
    });
    return { ok: true };
  });
