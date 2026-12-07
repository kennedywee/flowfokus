import { useCallback, useState } from "react";
import type { Failure, Result } from "./result";
import { createIdempotencyKey } from "./idempotency";

export function useIdempotencyKey(): [string, () => void] {
  const [key, setKey] = useState(createIdempotencyKey);
  const renew = useCallback(() => setKey(createIdempotencyKey()), []);
  return [key, renew];
}

export interface ActionState<T> {
  pending: boolean;
  error: Failure | null;
  data: T | null;
}

export function useAction<TInput, TData>(fn: (input: TInput) => Promise<Result<TData>>) {
  const [state, setState] = useState<ActionState<TData>>({ pending: false, error: null, data: null });

  const run = useCallback(
    async (input: TInput): Promise<Result<TData>> => {
      setState((current) => ({ ...current, pending: true, error: null }));
      let result: Result<TData>;
      try {
        result = await fn(input);
      } catch {
        result = {
          ok: false,
          error: { status: 0, code: "invalid_input", message: "The request was not accepted. Reload the page and try again." },
        };
      }
      setState(result.ok ? { pending: false, error: null, data: result.data } : { pending: false, error: result.error, data: null });
      return result;
    },
    [fn],
  );

  const reset = useCallback(() => setState({ pending: false, error: null, data: null }), []);
  return { ...state, run, reset };
}
