import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ListHead } from "@/components/parts/ListHead";
import { ListTable, ListTableLoading, type ListColumn } from "@/components/parts/ListTable";
import { buttonVariants } from "@/components/ui/button";
import { useOrganization } from "../../lib/organization";

export function ListFrame({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="page app-page">
      <ListHead title={title} action={action} />
      {children}
    </div>
  );
}

export function ListLoading({ title, columns }: { title: string; columns: readonly ListColumn[] }) {
  return (
    <ListFrame title={title}>
      <ListTable label={title} columns={columns}>
        <ListTableLoading rows={4} label={`Loading ${title.toLowerCase()}`} />
      </ListTable>
    </ListFrame>
  );
}

export function NewLink({
  to,
  children,
  secondary = false,
}: {
  to: "/$org/apps/new" | "/$org/forms/new" | "/$org/metaobjects/new";
  children: ReactNode;
  secondary?: boolean;
}) {
  const { slug } = useOrganization();
  return (
    <Link to={to} params={{ org: slug }} className={buttonVariants({ variant: secondary ? "secondary" : "default", size: "compact" })}>
      {children}
    </Link>
  );
}
