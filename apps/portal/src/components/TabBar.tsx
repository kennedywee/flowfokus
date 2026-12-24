import { useRouterState } from "@tanstack/react-router";
import { Icon } from "@/components/ui/icon";
import { useSidebar } from "@/components/ui/sidebar";
import { useOrganization } from "../lib/organization";
import { type NavItem, tabItems } from "../lib/sidebar";
import { NavLink, navIcon } from "./NavLink";

const CREATE_FORMS = ["/members/new", "/sales/new", "/programs/new", "/products/new", "/apps/new", "/forms/new", "/metaobjects/new"];
const EDIT_FORM = /^\/((programs|products|metaobjects)\/[^/]+\/edit|metaobjects\/fields\/[^/]+|forms\/[^/]+|apps\/[^/]+\/draft\/edit|automations\/[^/]+)$/;

export function ownerTab(pathname: string, slug: string, tabs: readonly Pick<NavItem, "label" | "path">[]): string {
  const base = `/${slug}`;
  const rest = pathname.replace(/\/$/, "").slice(base.length);
  const tab = tabs.find((item) => rest === item.path || rest.startsWith(`${item.path}/`));
  return tab?.label ?? "More";
}

export function hidesTabBar(pathname: string, slug: string): boolean {
  const rest = pathname.replace(/\/$/, "").slice(`/${slug}`.length);
  return CREATE_FORMS.includes(rest) || EDIT_FORM.test(rest);
}

export function TabBar({ slug }: { slug: string }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { openMobile, setOpenMobile } = useSidebar();
  const tabs = tabItems(useOrganization());
  if (hidesTabBar(pathname, slug)) return null;
  const onMore = openMobile || ownerTab(pathname, slug, tabs) === "More";

  return (
    <nav className="tab-bar" aria-label="Main">
      {tabs.map((tab) => (
        <NavLink key={tab.key} slug={slug} item={tab} className="tab-bar__tab">
          <span className="tab-bar__icon">
            <Icon name={navIcon(tab)} aria-hidden="true" focusable="false" />
          </span>
          {tab.label}
        </NavLink>
      ))}
      <button
        type="button"
        className="tab-bar__tab"
        aria-controls="app-sidebar"
        aria-expanded={openMobile}
        data-current={onMore || undefined}
        onClick={() => setOpenMobile(true)}
      >
        <span className="tab-bar__icon">
          <Icon name="more" aria-hidden="true" focusable="false" />
        </span>
        More
      </button>
    </nav>
  );
}
