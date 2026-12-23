import { useState } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { DetailLayout } from "@/components/parts/DetailLayout";
import { Button, buttonVariants } from "@/components/ui/button";
import { FailureNotice } from "../../components/ui";
import { useOrganization } from "../../lib/organization";
import type { Failure } from "../../lib/result";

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

export function AppDidNotLoad({ error }: { error: Failure }) {
  const { slug } = useOrganization();
  return (
    <div className="page">
      {error.code === "not_found" ? (
        <div className="list-state" role="alert">
          <p className="list-state__title">This app was not found.</p>
          <Link to="/$org/apps" params={{ org: slug }} className={buttonVariants({ variant: "secondary", size: "compact" })}>
            Back to Apps
          </Link>
        </div>
      ) : (
        <DidNotLoad error={error} title="This app did not load" />
      )}
    </div>
  );
}

export function AppLocked() {
  return (
    <div className="page">
      <div className="list-state" role="status">
        <p className="list-state__title">Your role cannot change apps.</p>
      </div>
    </div>
  );
}

export function AppLoading() {
  return (
    <DetailLayout record="app">
      <div role="status" aria-busy="true" aria-label="Loading the app" className="sale-loading">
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
