import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { SignOutForm } from "./Session";

function EntryMark() {
  return (
    <svg className="entry__mark" width="28" height="28" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect width="16" height="16" rx="3.5" fill="currentColor" />
      <circle cx="8" cy="8" r="1.75" className="entry__mark-dot" />
    </svg>
  );
}

export function Blocked({
  title,
  message,
  tone,
  account,
  children,
}: {
  title: string;
  message?: ReactNode;
  tone?: "error" | "warning";
  account?: string | null;
  children?: ReactNode;
}) {
  return (
    <main className="entry" id="main">
      <div className="entry__card">
        <div className="entry__head">
          <EntryMark />
          <h1 className="entry__title">{title}</h1>
        </div>
        {message ? (
          tone ? (
            <p className="entry__message" data-tone={tone} role={tone === "error" ? "alert" : undefined}>
              <Icon name="notifications" className="entry__icon" aria-hidden="true" focusable="false" />
              <span>{message}</span>
            </p>
          ) : (
            <p className="entry__message entry__message--quiet">{message}</p>
          )
        ) : null}
        {children}
        {account ? (
          <div className="entry__account">
            <span className="entry__email">{account}</span>
            <SignOutForm variant="link" />
          </div>
        ) : null}
      </div>
    </main>
  );
}
