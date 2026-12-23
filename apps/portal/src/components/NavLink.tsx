import type { ComponentProps, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { IconName } from "@/components/ui/icon";
import { APP_ICON } from "../features/apps/facts";
import type { PagePath } from "../lib/pages";
import type { NavItem } from "../lib/sidebar";

export const navIcon = (item: NavItem): IconName => ("page" in item ? item.page.icon : APP_ICON[item.app.icon]);

interface NavLinkProps extends Omit<ComponentProps<"a">, "href" | "children"> {
  slug: string;
  item: NavItem;
  exact?: boolean;
  activeTo?: PagePath;
  children?: ReactNode;
}

export function NavLink({ slug, item, exact = false, activeTo, ...props }: NavLinkProps) {
  if ("page" in item) {
    const { to } = item.page;
    return (
      <Link
        to={to}
        params={{ org: slug }}
        activeOptions={{ exact }}
        inactiveProps={activeTo === to ? { "aria-current": "page" } : undefined}
        {...props}
      />
    );
  }
  return <Link to="/$org/apps/$appSlug/$pageSlug" params={{ org: slug, appSlug: item.app.slug, pageSlug: item.pageSlug }} {...props} />;
}
