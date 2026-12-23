import { useCallback, useSyncExternalStore } from "react";

export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

export function overlayOpen(): boolean {
  const overlays = document.querySelectorAll("[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']");
  // WHY: A closed select keeps its list in the page, hidden.
  return [...overlays].some((overlay) => overlay.closest("[hidden]") === null);
}

const noSnapshot = () => null;

export function useShortcut(
  key: string,
  handler: () => void,
  { mod = false, shift = false, enabled = true }: { mod?: boolean; shift?: boolean; enabled?: boolean } = {},
) {
  const subscribe = useCallback(() => {
    if (!enabled) return () => {};
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.key.toLowerCase() !== key.toLowerCase()) return;
      const modPressed = event.metaKey || event.ctrlKey;
      if (mod) {
        if (!modPressed || event.altKey || event.shiftKey) return;
      } else {
        const shiftWrong = shift ? !event.shiftKey : event.shiftKey && /^[a-z]$/i.test(key);
        if (modPressed || event.altKey || shiftWrong) return;
        if (isEditable(event.target) || overlayOpen()) return;
      }
      event.preventDefault();
      handler();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [key, mod, shift, enabled, handler]);

  useSyncExternalStore(subscribe, noSnapshot, noSnapshot);
}

const noSubscribe = () => () => {};

// WHY: Render Mac modifier symbol during SSR and swap to host platform after hydration to avoid mismatches.
export function useModKeyLabel(): string {
  return useSyncExternalStore(
    noSubscribe,
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl "),
    () => "⌘",
  );
}
