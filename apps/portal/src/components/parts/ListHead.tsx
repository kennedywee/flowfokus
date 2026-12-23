import type { ReactNode } from "react";

export function ListHead({
  title,
  count = null,
  noun,
  action,
  children,
}: {
  title: string;
  count?: string | null;
  noun?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="list-head">
      <h1>{title}</h1>
      {count !== null ? (
        <p className="list-head__count">
          {count}
          {noun ? <span className="visually-hidden"> {noun}</span> : null}
        </p>
      ) : null}
      {children}
      {action ? <div className="page-actions page-actions--phone">{action}</div> : null}
    </header>
  );
}
