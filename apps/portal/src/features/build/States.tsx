import { useState } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { DetailLayout } from "@/components/parts/DetailLayout";
import { Button, buttonVariants } from "@/components/ui/button";
import { FailureNotice } from "../../components/ui";
import { useOrganization } from "../../lib/organization";
import type { Failure } from "../../lib/result";

const RECORDS = {
  chat: { list: "/$org/assistant", label: "Assistant" },
  app: { list: "/$org/apps", label: "Apps" },
  form: { list: "/$org/forms", label: "Forms" },
  metaobject: { list: "/$org/metaobjects", label: "Metaobjects" },
} as const;
type RecordName = keyof typeof RECORDS;

export function DidNotLoad({ error, title }: { error: Failure; title: string }) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);
  async function retry() {
    setRetrying(true);
    await router.invalidate();
    setRetrying(false);
  }
  return (
    <div className="products-failure">
      <FailureNotice error={error} title={title} />
      <Button type="button" variant="secondary" size="compact" disabled={retrying} aria-busy={retrying || undefined} onClick={() => void retry()}>
        Try again
      </Button>
    </div>
  );
}

export function RecordDidNotLoad({ record, error }: { record: RecordName; error: Failure }) {
  const { slug } = useOrganization();
  const { list, label } = RECORDS[record];
  return (
    <div className="page">
      {error.code === "not_found" ? (
        <div className="list-state" role="alert">
          <p className="list-state__title">This {record} was not found.</p>
          <Link to={list} params={{ org: slug }} className={buttonVariants({ variant: "secondary", size: "compact" })}>
            Back to {label}
          </Link>
        </div>
      ) : (
        <DidNotLoad error={error} title={`This ${record} did not load`} />
      )}
    </div>
  );
}

export function RecordLocked({ record }: { record: RecordName }) {
  return (
    <div className="page">
      <div className="list-state" role="status">
        <p className="list-state__title">Your role cannot change {RECORDS[record === "chat" ? "app" : record].label.toLowerCase()}.</p>
      </div>
    </div>
  );
}

export function RecordLoading({ record }: { record: RecordName }) {
  return (
    <DetailLayout record="app">
      <div role="status" aria-busy="true" aria-label={`Loading the ${record}`} className="sale-loading">
        <header className="hero">
          <span className="tile tile--hero skeleton" />
          <div className="hero__text">
            <span className="skeleton sale-loading__title" />
            <span className="skeleton sale-loading__line" />
          </div>
        </header>
      </div>
    </DetailLayout>
  );
}
