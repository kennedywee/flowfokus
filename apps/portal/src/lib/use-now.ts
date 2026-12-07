import { useCallback, useSyncExternalStore } from "react";

interface ClockStore {
  now: number;
  listeners: Set<() => void>;
}

const stores = new Map<string, ClockStore>();

function storeFor(key: string): ClockStore {
  let store = stores.get(key);
  if (!store) {
    store = { now: 0, listeners: new Set() };
    stores.set(key, store);
  }
  return store;
}

// WHY: Start from loader timestamp so SSR and initial client render match without hydration mismatches.
export function useNow(loadedAt: number, every = 0): number {
  const key = `${loadedAt}:${every}`;
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const store = storeFor(key);
      store.listeners.add(onStoreChange);
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        store.now = Date.now();
        for (const listener of store.listeners) listener();
      });
      const timer = every > 0 ? window.setInterval(() => {
        store.now = Date.now();
        for (const listener of store.listeners) listener();
      }, every) : undefined;
      return () => {
        cancelled = true;
        if (timer !== undefined) window.clearInterval(timer);
        store.listeners.delete(onStoreChange);
        if (store.listeners.size === 0) stores.delete(key);
      };
    },
    [key, every],
  );
  return useSyncExternalStore(
    subscribe,
    () => storeFor(key).now || loadedAt,
    () => loadedAt,
  );
}
