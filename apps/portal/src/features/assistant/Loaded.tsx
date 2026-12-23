import { Suspense, use, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FailureNotice } from "../../components/ui";
import type { Result } from "../../lib/result";
import { LOST } from "./chatStore";

interface Reading<T> {
  title: string;
  children: (data: T) => ReactNode;
}

type Source<T> = Reading<T> & { read: () => Promise<Result<T>> };

const noSubscribe = () => () => undefined;

function Waiting() {
  return (
    <div className="assistant__wait" role="status">
      <span className="spinner" aria-hidden="true" />
      Loading…
    </div>
  );
}

// WHY: The server draws the open panel, but only the browser reads the chat. The messages of two reads would differ.
export function Loaded<T>(source: Source<T>) {
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);
  return inBrowser ? <InBrowser {...source} /> : <Waiting />;
}

function InBrowser<T>({ read, ...view }: Source<T>) {
  const start = () => read().catch(() => ({ ok: false as const, error: LOST }));
  const [answer, setAnswer] = useState(start);
  return (
    <Suspense fallback={<Waiting />}>
      <Answer answer={answer} onRetry={() => setAnswer(start())} {...view} />
    </Suspense>
  );
}

function Answer<T>({ answer, title, onRetry, children }: Reading<T> & { answer: Promise<Result<T>>; onRetry: () => void }) {
  const result = use(answer);
  if (result.ok) return children(result.data);
  return (
    <div className="assistant__wait">
      <FailureNotice error={result.error} title={title} />
      <Button type="button" variant="secondary" size="compact" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
