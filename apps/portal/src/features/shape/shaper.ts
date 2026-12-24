import type { Schemas } from "@flowfokus/api";
import type { Result } from "../../lib/result";
import type { Group } from "./sidebar";

type Shape = Schemas["Shape"];
type Send = (revision: number | null) => Promise<Result<Shape>>;

interface Shown {
  groups?: Group[];
  look?: Schemas["AppLook"];
}

interface ShaperState {
  shown: Shown;
  waiting: number;
}

export interface Shaper {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => ShaperState;
  run: (known: number | null, send: Send, shown?: Shown) => Promise<Result<Shape>>;
}

const LOST = { ok: false, error: { status: 0, code: "api_unreachable", message: "Flowfokus did not respond." } } as const;

export function createShaper({ refresh }: { refresh: () => Promise<void> }): Shaper {
  const listeners = new Set<() => void>();
  let state: ShaperState = { shown: {}, waiting: 0 };
  let latest = 0;
  let last: Promise<unknown> = Promise.resolve();

  function set(next: ShaperState) {
    state = next;
    for (const listener of listeners) listener();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => state,
    run(known, send, shown) {
      set({ shown: { ...state.shown, ...shown }, waiting: state.waiting + 1 });
      // WHY: Each change needs the revision that the one before it made, so they go one at a time.
      const task = last.then(async () => {
        const result = await send(Math.max(latest, known ?? 0) || null).catch(() => LOST);
        if (result.ok) latest = result.data.revision ?? 0;
        if (state.waiting === 1) await refresh().catch(() => undefined);
        const waiting = state.waiting - 1;
        set({ waiting, shown: waiting === 0 ? {} : state.shown });
        return result;
      });
      last = task;
      return task;
    },
  };
}
