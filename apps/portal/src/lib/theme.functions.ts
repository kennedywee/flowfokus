// WHY: Stored in an httpOnly cookie so SSR sets the theme class on <html> without a flash.
import { createServerFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import { isTheme, themeInput, type Theme, type ThemeInput } from "./validate";

const COOKIE = "flowfokus_theme";
const ONE_YEAR = 60 * 60 * 24 * 365;

export const getTheme = createServerFn({ method: "GET" }).handler(async (): Promise<Theme> => {
  const value = getCookie(COOKIE);
  return isTheme(value) ? value : "system";
});

export const setTheme = createServerFn({ method: "POST" })
  .validator((input: ThemeInput) => themeInput(input))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    setCookie(COOKIE, data.theme, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: !import.meta.env.DEV,
      maxAge: ONE_YEAR,
    });
    return { ok: true };
  });
