import { Icon } from "@/components/ui/icon";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui";
import { PAGES, pageGroups } from "../../../lib/pages";

export default function Example() {
  return (
    <div className="gallery-shell">
      <SidebarProvider>
        <div className="window">
          <Sidebar>
            <SidebarHeader>
              <span className="sidebar__logo">
                <span className="org-tile">F</span>
                <span className="sidebar__name">Flowfokus</span>
              </span>
              <SidebarTrigger className="sidebar__collapse" aria-label="Collapse sidebar">
                <Icon name="sidebar" aria-hidden="true" focusable="false" />
              </SidebarTrigger>
            </SidebarHeader>
            <SidebarContent aria-label="Pages">
              {pageGroups(PAGES.map((page) => page.permission)).map(({ label, pages }) => (
                <SidebarGroup key={label}>
                  {label === "Desk" ? null : <SidebarGroupLabel aria-hidden="true">{label}</SidebarGroupLabel>}
                  <SidebarMenu aria-label={label}>
                    {pages.map((page) => (
                      <SidebarMenuItem key={page.label}>
                        <SidebarMenuButton render={<a href="#shell" aria-current={page.label === "Members" ? "page" : undefined} />}>
                          <Icon name={page.icon} aria-hidden="true" focusable="false" />
                          <span className="nav-item__label">{page.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroup>
              ))}
            </SidebarContent>
            <SidebarFooter>
              <button type="button" className="account__button">
                <span className="account__avatar" aria-hidden="true">KW</span>
                <span className="account__name">Kennedy Wee</span>
                <Icon name="chevrons" className="account__chevron" aria-hidden="true" focusable="false" />
              </button>
            </SidebarFooter>
          </Sidebar>
          <SidebarInset>
            <header className="topbar">
              <div className="topbar__context">
                <span className="org-tile">C</span>
                <span>Chainsaw</span>
                <span className="topbar__slash" aria-hidden="true">/</span>
                <span>Bangsar</span>
                <span className="topbar__slash" aria-hidden="true">/</span>
                <span>Members</span>
              </div>
              <div className="topbar__end">
                <Button size="compact" variant="secondary">
                  <Icon name="search" aria-hidden="true" focusable="false" />
                  Search
                  <Kbd>⌘K</Kbd>
                </Button>
                <Button size="compact">
                  New member
                  <Kbd>N</Kbd>
                </Button>
              </div>
            </header>
            <main className="main" />
          </SidebarInset>
        </div>
      </SidebarProvider>
    </div>
  );
}
