import { useRef, useState, type ReactNode } from "react";
import {
  Link,
  Outlet,
  createFileRoute,
  notFound,
  redirect,
  useMatches,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { Icon } from "@/components/ui/icon";
import markUrl from "../../assets/flowfokus-mark.svg?url";
import { AccessUnavailable } from "../../components/AccessUnavailable";
import { Blocked } from "../../components/Blocked";
import { CommandMenu, type CommandPage } from "../../components/CommandMenu";
import { ContextSwitcher } from "../../components/ContextSwitcher";
import { KeyboardShortcuts } from "../../components/KeyboardShortcuts";
import { AssistantButton, AssistantPanel } from "../../features/assistant/AssistantPanel";
import { AssistantPanelProvider, useAssistantPanel } from "../../features/assistant/panel";
import { CustomizeBar, CustomizeButton, CustomizeSheet, SetUpLink, useInlinePanel } from "../../features/shape/Customize";
import { CustomizePanel } from "../../features/shape/CustomizePanel";
import { useShape } from "../../features/shape/shape";
import { ShapeProvider } from "../../features/shape/ShapeProvider";
import { TopNav } from "../../features/shape/TopNav";
import { SettingsDialog, useSettings } from "../../features/settings/SettingsDialog";
import { readSettingsSearch } from "../../features/settings/sections";
import { PageActionsSlot } from "../../components/PageActions";
import { SignOutForm, roleLabel, signInHref } from "../../components/Session";
import { NavLink, navIcon } from "../../components/NavLink";
import { TabBar } from "../../components/TabBar";
import { useToast } from "../../components/Toast";
import { Kbd, initials } from "../../components/ui";
import { getAssistantPanel } from "../../lib/assistant-panel.functions";
import { getDeskLocation, setDeskLocation } from "../../lib/desk.functions";
import { ALL_LOCATIONS, useLocationScope } from "../../lib/organization";
import { useModKeyLabel, useShortcut } from "../../lib/shortcuts";
import { getAccess, getStaffOrganization, listMyOrganizations, type StaffOrganizationChoice } from "../../lib/staff.functions";
import { resolveActionsReserve, resolveTopbarLink, type ActionsReserveSize, type TopbarLink } from "../../lib/topbar-actions";
import { THEME_CHOICES, useThemeChoice } from "../../lib/use-theme-choice";
import { ASSISTANT_PAGE, readablePages, type PagePath } from "../../lib/pages";
import { appItems, assistantItem, namedPages, type NavItem, sidebarGroups } from "../../lib/sidebar";
import { isSlug, type Theme } from "../../lib/validate";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuHeader,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  useSidebar,
} from "@/components/ui/sidebar";

export const Route = createFileRoute("/$org")({
  validateSearch: readSettingsSearch,
  beforeLoad: ({ params }) => {
    if (!isSlug(params.org)) throw notFound();
  },
  loader: async ({ params, location }) => {
    const { access, user } = await getAccess();
    const email = user?.email ?? null;
    if (access.kind === "unavailable") return { access, email, organization: null, organizations: null, deskLocationId: null, panel: null };
    const toSignIn = () => redirect({ href: signInHref(location.href), reloadDocument: true });

    // WHY: Load organization first because it switches the active WorkOS session org before sibling loaders run.
    const organization = await getStaffOrganization({ data: { slug: params.org } });
    if (!organization.ok && organization.error.code === "signed_out") throw toSignIn();
    const [organizations, deskLocationId, panel] = await Promise.all([
      access.kind === "workos" ? listMyOrganizations() : null,
      getDeskLocation({ data: { slug: params.org } }),
      getAssistantPanel({ data: { slug: params.org } }),
    ]);
    return { access, email, organization, organizations: organizations?.ok ? organizations.data : null, deskLocationId, panel };
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title:
          loaderData?.organization?.ok === true
            ? `${loaderData.organization.data.name} · Flowfokus staff`
            : "Flowfokus staff portal",
      },
    ],
  }),
  component: OrganizationLayout,
});

type RoutedPath = PagePath;

const APP_PAGE = "/$org/apps/$appSlug/$pageSlug";

function OrganizationLayout() {
  const { access, email, organization, organizations, panel } = Route.useLoaderData();
  const { org } = Route.useParams();

  if (access.kind === "unavailable") return <AccessUnavailable reason={access.reason} />;
  if (!organization?.ok) {
    return (
      <Blocked
        title={`Cannot open “${org}”`}
        tone="error"
        message="This organization did not open. It may not exist, or you are not staff there."
        account={access.kind === "workos" ? email : null}
      >
        <Link to="/" className={`${buttonVariants()} entry__action`}>
          Go to the staff portal
        </Link>
      </Blocked>
    );
  }

  return (
    <AssistantPanelProvider start={panel}>
      <ShapeProvider>
        <Shell organization={organization.data} organizations={organizations} canSignOut={access.kind === "workos"} />
      </ShapeProvider>
    </AssistantPanelProvider>
  );
}

function OrgTile({ name, current }: { name: string; current: boolean }) {
  return (
    <span className="switcher__tile" data-current={current}>
      {initials(name).slice(0, 1)}
    </span>
  );
}

type OrganizationData = Extract<Awaited<ReturnType<typeof getStaffOrganization>>, { ok: true }>["data"];

function openOrganization(slug: string) {
  window.location.assign(`/${encodeURIComponent(slug)}`);
}

function Shell({
  organization: data,
  organizations,
  canSignOut,
}: {
  organization: OrganizationData;
  organizations: StaffOrganizationChoice[] | null;
  canSignOut: boolean;
}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const base = `/${data.slug}`;
  const trimmed = pathname.replace(/\/$/, "");
  const matches = useMatches();
  const onAppPage = matches.some((match) => match.routeId === APP_PAGE);
  const named = namedPages(data);
  const routed = onAppPage ? undefined : [...named, ASSISTANT_PAGE].find((item) => pathname.startsWith(`${base}${item.path}`));
  const atSectionRoot = routed !== undefined && trimmed === `${base}${routed.path}`;

  const router = useRouter();
  const navigate = useNavigate();
  const toast = useToast();
  const locationScope = useLocationScope();
  const [pendingLocation, setPendingLocation] = useState<string | null>(null);
  const locationRequest = useRef(0);
  const settledLocation = locationScope ? locationScope.id : ALL_LOCATIONS;
  if (pendingLocation !== null && settledLocation === pendingLocation) {
    setPendingLocation(null);
  }
  const shownLocation = pendingLocation ?? settledLocation;
  const shownLocationName =
    shownLocation === ALL_LOCATIONS
      ? "All locations"
      : (data.locations.find((location) => location.id === shownLocation)?.name ?? "All locations");
  const locationOptions = data.locations.map((location) => ({
    value: location.id,
    label: location.name,
    icon: <Icon name="location" aria-hidden="true" focusable="false" />,
  }));
  if (data.locations.length > 1) {
    locationOptions.unshift({
      value: ALL_LOCATIONS,
      label: "All locations",
      icon: <Icon name="location" aria-hidden="true" focusable="false" />,
    });
  }
  const [searching, setSearching] = useState(false);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);
  const modKey = useModKeyLabel();
  const [shortcuts, setShortcuts] = useState(false);
  useShortcut("k", () => setSearching((open) => !open), { mod: true });
  const settings = useSettings();
  useShortcut(",", () => settings.open("general"), { mod: true });
  const assistant = useAssistantPanel();
  useShortcut("i", () => assistant.show({ open: !assistant.state.open }), { mod: true, enabled: assistant.allowed && !assistant.onPage });
  useShortcut("?", () => setShortcuts(true));
  const shaping = useShape();
  const isEmpty = data.shape?.empty === true;

  async function chooseLocation(id: string) {
    const token = ++locationRequest.current;
    setPendingLocation(id);
    try {
      await setDeskLocation({ data: { slug: data.slug, location_id: id } });
      await router.invalidate({ filter: (match) => match.routeId === "/$org", sync: true });
      if (locationRequest.current === token) setPendingLocation(null);
    } catch {
      if (locationRequest.current === token) {
        setPendingLocation(null);
        toast.show({ tone: "error", title: "Location not changed", body: "The choice was not saved. Try again." });
      }
    }
  }

  const pageCrumb = matches.reduce<string | undefined>(
    (found, match) => match.staticData.crumb?.(match.loaderData) ?? found,
    undefined,
  );

  const actionsReserve = matches.reduce<ActionsReserveSize | undefined>(
    (found, match) => resolveActionsReserve(match.staticData.actionsReserve, match.loaderData, data.actor.permissions) ?? found,
    undefined,
  );
  const topbarLink = matches.reduce<TopbarLink | undefined>(
    (found, match) => match.staticData.topbarLink ?? found,
    undefined,
  );
  const allowedTopbarLink = resolveTopbarLink(topbarLink, data.actor.permissions);
  useShortcut(
    "n",
    () => {
      if (allowedTopbarLink) void navigate({ to: allowedTopbarLink.to, params: { org: data.slug } });
    },
    { enabled: allowedTopbarLink?.shortcut === "n" },
  );
  const sectionOverride = matches.reduce<RoutedPath | undefined>((found, match) => match.staticData.section ?? found, undefined);
  const trail = matches.reduce<{ label: string; program?: string }[] | undefined>(
    (found, match) => match.staticData.trail?.(match.loaderData, data.timezone) ?? found,
    undefined,
  );
  const owner = named.find((item) => item.to === sectionOverride);

  const section: { label: string; to?: RoutedPath } | null = owner
    ? { label: owner.label, to: owner.to }
    : routed
    ? atSectionRoot ? { label: routed.label } : { label: routed.label, to: routed.to }
    : pageCrumb
    ? { label: pageCrumb }
    : null;

  const pages: CommandPage[] = [
    ...readablePages(data.actor.permissions, [ASSISTANT_PAGE, ...named]).map((item) => ({
      label: item.label,
      icon: item.icon,
      open: () => void navigate({ to: item.to, params: { org: data.slug } }),
    })),
    ...appItems(data).flatMap((item) =>
      "app" in item
        ? [{
            label: item.label,
            icon: navIcon(item),
            open: () => void navigate({ to: APP_PAGE, params: { org: data.slug, appSlug: item.app.slug, pageSlug: item.pageSlug } }),
          }]
        : [],
    ),
    { label: "Settings", icon: "general", open: () => settings.open("general") },
    ...(shaping.allowed && !isEmpty ? [{ label: "Customize", icon: "edit" as const, open: () => shaping.customize(true) }] : []),
  ];

  const account = (side: "top" | "bottom", onNavigate?: () => void) => (
    <AccountMenu
      actor={data.actor}
      side={side}
      canSignOut={canSignOut}
      onNavigate={() => onNavigate?.()}
      onShortcuts={() => {
        onNavigate?.();
        setShortcuts(true);
      }}
    />
  );

  return (
    <SidebarProvider
      closeOnKey={pathname}
      data-accent={shaping.look.accent}
      data-navigation={isEmpty ? undefined : shaping.look.navigation}
      data-customizing={shaping.customizing || undefined}
    >
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <div className="window">
        {shaping.look.navigation === "top" && !isEmpty ? <TopNav data={data} account={account("bottom")} exact={owner !== undefined || onAppPage} activeTo={owner?.to} /> : null}
        <AppSidebar data={data} account={(close) => account("top", close)} activeTo={owner?.to} onAppPage={onAppPage} />
        <SidebarInset data-scroll-restoration-id="main">
          <header className="topbar">
            <div className="topbar__start">
              <SidebarTrigger className="nav-toggle" aria-controls="app-sidebar">
                <Icon name="sidebar" aria-hidden="true" focusable="false" />
                <span className="visually-hidden">Navigation menu</span>
              </SidebarTrigger>
              <div className="topbar__context">
                <ContextSwitcher
                  label="Organization"
                  strong
                  icon={<span className="org-tile">{initials(data.name).slice(0, 1)}</span>}
                  current={data.name}
                  options={
                    organizations && organizations.length > 0
                      ? organizations.map((choice) => ({
                          value: choice.slug,
                          label: choice.name,
                          aside: roleLabel(choice.role),
                          icon: <OrgTile name={choice.name} current={choice.slug === data.slug} />,
                        }))
                      : [
                          {
                            value: data.slug,
                            label: data.name,
                            aside: `${data.locations.length} ${data.locations.length === 1 ? "location" : "locations"}`,
                            icon: <OrgTile name={data.name} current />,
                          },
                        ]
                  }
                  value={data.slug}
                  onSelect={(slug) => {
                    if (slug !== data.slug) openOrganization(slug);
                  }}
                  searchLabel="Switch organization…"
                  emptyText="No organization matches."
                />
                <span className="topbar__slash" aria-hidden="true">
                  /
                </span>
                {data.locations.length > 0 ? (
                  <ContextSwitcher
                    label="Location"
                    icon={<Icon name="location" aria-hidden="true" focusable="false" />}
                    current={shownLocationName}
                    options={locationOptions}
                    value={shownLocation}
                    onSelect={(id) => void chooseLocation(id)}
                    searchLabel="Switch location…"
                    emptyText="No location matches."
                    footer={(close) => (
                      <button
                        type="button"
                        className="switcher__action"
                        onClick={() => {
                          close();
                          settings.open("locations");
                        }}
                      >
                        <Icon name="general" aria-hidden="true" focusable="false" />
                        Manage locations
                      </button>
                    )}
                  />
                ) : (
                  <span className="topbar__none">No locations</span>
                )}
                {section ? (
                  <>
                    <span className="topbar__slash topbar__slash--page" aria-hidden="true">
                      /
                    </span>
                    <nav className="breadcrumb" aria-label="Breadcrumb">
                      <ol>
                        <li>
                          {section.to ? (
                            <Link to={section.to} params={{ org: data.slug }} activeOptions={{ exact: true }}>
                              {section.label}
                            </Link>
                          ) : (
                            <span aria-current="page">{section.label}</span>
                          )}
                        </li>
                        {section.to && trail
                          ? trail.map((crumb, index) => (
                              <li key={index}>
                                {crumb.program ? (
                                  <Link to="/$org/programs/$programId" params={{ org: data.slug, programId: crumb.program }}>
                                    {crumb.label}
                                  </Link>
                                ) : (
                                  <span aria-current={index === trail.length - 1 ? "page" : undefined}>{crumb.label}</span>
                                )}
                              </li>
                            ))
                          : section.to && pageCrumb ? (
                              <li>
                                <span aria-current="page">{pageCrumb}</span>
                              </li>
                            ) : null}
                      </ol>
                    </nav>
                  </>
                ) : null}
              </div>
            </div>
            <div className="topbar__end">
              <button
                type="button"
                className="button button--secondary button--compact topbar__search"
                aria-keyshortcuts="Meta+K Control+K"
                aria-haspopup="dialog"
                onClick={() => setSearching(true)}
              >
                <Icon name="search" aria-hidden="true" focusable="false" />
                <span className="topbar__search-label">Search</span>
                <Kbd>{modKey}K</Kbd>
              </button>
              <div className="topbar__actions" ref={setActionsSlot} data-reserve={actionsSlot || allowedTopbarLink ? undefined : actionsReserve}>
                {allowedTopbarLink ? (
                  <Link
                    to={allowedTopbarLink.to}
                    params={{ org: data.slug }}
                    className={buttonVariants({ size: "compact" })}
                    aria-keyshortcuts={allowedTopbarLink.shortcut ? allowedTopbarLink.shortcut.toUpperCase() : undefined}
                  >
                    {allowedTopbarLink.label}
                    {allowedTopbarLink.shortcut ? <Kbd>{allowedTopbarLink.shortcut.toUpperCase()}</Kbd> : null}
                  </Link>
                ) : null}
              </div>
            </div>
          </header>
          <main className="main" id="main" tabIndex={-1}>
            <PageActionsSlot.Provider value={actionsSlot}>
              <Outlet />
            </PageActionsSlot.Provider>
          </main>
          {isEmpty ? null : <TabBar slug={data.slug} />}
        </SidebarInset>
        <AssistantButton modKey={modKey} />
        <AssistantPanel />
      </div>
      <CustomizeSheet />
      <CustomizeBar />
      <SettingsDialog />
      <KeyboardShortcuts open={shortcuts} onOpenChange={setShortcuts} />
      <CommandMenu
        slug={data.slug}
        open={searching}
        onOpenChange={setSearching}
        pages={pages}
        canSearchMembers={data.actor.permissions.includes("members:read")}
        actions={{
          sell: data.actor.permissions.includes("purchases:create")
            ? (member) => void navigate({ to: "/$org/sales/new", params: { org: data.slug }, search: { member: member.id } })
            : undefined,
        }}
      />
    </SidebarProvider>
  );
}

function AppSidebar({
  data,
  account,
  activeTo,
  onAppPage,
}: {
  data: OrganizationData;
  account: (close: () => void) => ReactNode;
  activeTo?: RoutedPath;
  onAppPage: boolean;
}) {
  const { open, setOpenMobile } = useSidebar();
  const closeDrawer = () => setOpenMobile(false);
  const isEmpty = data.shape?.empty === true;
  const groups = isEmpty ? [] : sidebarGroups(data);
  const assistant = isEmpty ? null : assistantItem(data);
  const inline = useInlinePanel();
  if (inline) {
    return (
      <Sidebar id="app-sidebar">
        <CustomizePanel />
      </Sidebar>
    );
  }
  const entry = (item: NavItem) => (
    <SidebarMenuItem key={item.key}>
      <SidebarMenuButton
        tooltip={item.label}
        render={<NavLink slug={data.slug} item={item} exact={activeTo !== undefined || onAppPage} activeTo={activeTo} onClick={closeDrawer} />}
      >
        <Icon name={navIcon(item)} aria-hidden="true" focusable="false" />
        <span className="nav-item__label">{item.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  return (
    <Sidebar id="app-sidebar">
      <SidebarHeader>
        <Link
          to="/$org"
          params={{ org: data.slug }}
          activeOptions={{ exact: true }}
          className="sidebar__logo"
          onClick={closeDrawer}
        >
          <img className="sidebar__mark" src={markUrl} width={20} height={20} alt="" />
          <span className="sidebar__name">Flowfokus</span>
        </Link>
        <SidebarTrigger
          className="sidebar__collapse"
          aria-label={open ? "Collapse sidebar" : "Expand sidebar"}
          aria-controls="app-sidebar"
        >
          <img className="sidebar__collapse-mark" src={markUrl} width={20} height={20} alt="" />
          <Icon name="sidebar" className="sidebar__collapse-close" aria-hidden="true" focusable="false" />
          <Icon name="sidebar" className="sidebar__collapse-open" aria-hidden="true" focusable="false" />
        </SidebarTrigger>
        <button type="button" className="sidebar__close" onClick={closeDrawer}>
          <Icon name="close" aria-hidden="true" focusable="false" />
          <span className="visually-hidden">Close navigation</span>
        </button>
      </SidebarHeader>
      <SidebarContent aria-label="Staff pages">
        {assistant ? (
          <NavSection label={assistant.label} hideLabel>
            {entry(assistant)}
          </NavSection>
        ) : null}
        {groups.map(({ label, hideLabel, items }, index) => (
          <NavSection key={`${index}:${label}`} label={label} hideLabel={hideLabel}>
            {items.map(entry)}
          </NavSection>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SetUpLink onOpen={closeDrawer} />
        <CustomizeButton onOpen={closeDrawer} />
        {account(closeDrawer)}
      </SidebarFooter>
    </Sidebar>
  );
}

function NavSection({ label, hideLabel = false, children }: { label: string; hideLabel?: boolean; children: ReactNode }) {
  return (
    <SidebarGroup>
      {hideLabel ? null : <SidebarGroupLabel aria-hidden="true">{label}</SidebarGroupLabel>}
      <SidebarMenu aria-label={label}>{children}</SidebarMenu>
    </SidebarGroup>
  );
}

function AccountMenu({
  actor,
  side,
  canSignOut,
  onNavigate,
  onShortcuts,
}: {
  actor: OrganizationData["actor"];
  side: "top" | "bottom";
  canSignOut: boolean;
  onNavigate: () => void;
  onShortcuts: () => void;
}) {
  const modKey = useModKeyLabel();
  const signOutForm = useRef<HTMLFormElement>(null);
  const icon = { "aria-hidden": true, focusable: false } as const;
  const settings = useSettings();
  const { theme, choose: chooseTheme } = useThemeChoice();
  const current = THEME_CHOICES.find((choice) => choice.value === theme)!;

  function openSettings() {
    onNavigate();
    settings.open("general");
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="account__button">
        <span className="account__avatar" aria-hidden="true">
          {initials(actor.name)}
        </span>
        <span className="account__name">{actor.name}</span>
        <Icon name="chevrons" className="account__chevron" {...icon} />
        <span className="visually-hidden">, account menu</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={side === "top" ? "start" : "end"}>
        <DropdownMenuHeader>
          <span className="menu__email">{actor.email}</span>
        </DropdownMenuHeader>
        <DropdownMenuItem onClick={openSettings}>
          <Icon name="general" {...icon} />
          Settings
          <DropdownMenuShortcut>{modKey},</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onShortcuts}>
          <Icon name="developer" {...icon} />
          Keyboard shortcuts
          <DropdownMenuShortcut>?</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Icon name="appearance" {...icon} />
            Theme
            <DropdownMenuShortcut>
              {current.label}
              <Icon name="chevronRight" {...icon} />
            </DropdownMenuShortcut>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={theme} onValueChange={(value) => chooseTheme(value as Theme)}>
              {THEME_CHOICES.map((choice) => (
                <DropdownMenuRadioItem key={choice.value} value={choice.value}>
                  <Icon name="appearance" {...icon} />
                  {choice.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {canSignOut ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => signOutForm.current?.requestSubmit()}>
              <Icon name="checkIns" className="icon--flip" {...icon} />
              Sign out
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
      {canSignOut ? <SignOutForm ref={signOutForm} showButton={false} /> : null}
    </DropdownMenu>
  );
}
