import { useSyncExternalStore } from "react";

const WIDE = "(min-width: 1100px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

// WHY: Move the panel in the DOM rather than using CSS order so Tab order stays aligned with visual order.
export function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}
