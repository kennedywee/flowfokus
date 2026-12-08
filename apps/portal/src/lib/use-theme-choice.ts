import { useRef, useState } from "react";
import { rootRouteId, useLoaderData, useRouter } from "@tanstack/react-router";
import { useToast } from "../components/Toast";
import { applyTheme } from "./theme";
import { setTheme } from "./theme.functions";
import type { Theme } from "./validate";

export const THEME_CHOICES: ReadonlyArray<{ value: Theme; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function useThemeChoice() {
  const router = useRouter();
  const toast = useToast();
  const saved = useLoaderData({ from: rootRouteId });
  const [pending, setPending] = useState<Theme | null>(null);
  const request = useRef(0);
  if (pending !== null && saved === pending) {
    setPending(null);
  }
  const theme = pending ?? saved;

  async function choose(next: Theme) {
    if (next === theme) return;
    const token = ++request.current;
    setPending(next);
    applyTheme(next);
    try {
      await setTheme({ data: { theme: next } });
      await router.invalidate({ filter: (match) => match.routeId === rootRouteId, sync: true });
      if (request.current === token) setPending(null);
    } catch {
      if (request.current === token) {
        setPending(null);
        applyTheme(saved);
        toast.show({ tone: "error", title: "Theme not changed", body: "The choice was not saved. Try again." });
      }
    }
  }

  return { theme, choose };
}
