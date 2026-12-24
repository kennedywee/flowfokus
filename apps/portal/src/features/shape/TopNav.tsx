import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import markUrl from "../../assets/flowfokus-mark.svg?url";
import { NavLink, navIcon } from "../../components/NavLink";
import type { PagePath } from "../../lib/pages";
import { assistantItem, sidebarGroups } from "../../lib/sidebar";
import { CustomizeButton, SetUpLink } from "./Customize";

export function TopNav({ data, account, exact, activeTo }: { data: Schemas["StaffOrganization"]; account: ReactNode; exact: boolean; activeTo?: PagePath }) {
  const assistant = assistantItem(data);
  const groups = [...sidebarGroups(data), ...(assistant ? [{ label: assistant.label, items: [assistant] }] : [])];
  return (
    <div className="top-nav">
      <Link to="/$org" params={{ org: data.slug }} className="sidebar__logo" aria-label="Flowfokus">
        <img className="sidebar__mark" src={markUrl} width={20} height={20} alt="" />
      </Link>
      <nav className="top-nav__pages" aria-label="Staff pages">
        {groups.map(({ label, items }, index) => (
          <ul key={`${index}:${label}`} aria-label={label}>
            {items.map((item) => (
              <li key={item.key}>
                <NavLink slug={data.slug} item={item} exact={exact} activeTo={activeTo} className="top-nav__page">
                  <Icon name={navIcon(item)} aria-hidden="true" focusable="false" />
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        ))}
      </nav>
      <div className="top-nav__end">
        <SetUpLink bar />
        <CustomizeButton bar />
        {account}
      </div>
    </div>
  );
}
