import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const PageActionsSlot = createContext<HTMLElement | null>(null);

const PHONE = "(max-width: 767.98px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function usePhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}

export function PageActions({ children }: { children: ReactNode }) {
  const slot = useContext(PageActionsSlot);
  const phone = usePhone();
  if (phone) return <div className="page-actions">{children}</div>;
  return slot ? createPortal(children, slot) : null;
}
