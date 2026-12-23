import { useSyncExternalStore } from "react";

const WIDE_PAGE = 880;

const page = () => document.getElementById("main");

function subscribe(onChange: () => void) {
  const main = page();
  if (!main) return () => {};
  const observer = new ResizeObserver(onChange);
  observer.observe(main);
  return () => observer.disconnect();
}

// WHY: Move the panel in the DOM rather than using CSS order so Tab order stays aligned with visual order.
export function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => (page()?.clientWidth ?? WIDE_PAGE) >= WIDE_PAGE,
    () => true,
  );
}
