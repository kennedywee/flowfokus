import { useCallback, useState, type ReactNode } from "react";
import { Link, getRouteApi, useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { getTeam } from "../../lib/staff.functions";
import { Appearance } from "./Appearance";
import { General } from "./General";
import { Sales } from "./Sales";
import { Features } from "./Features";
import { GymSite } from "./GymSite";
import { Labs } from "./Labs";
import { Locations } from "./Locations";
import { Roles } from "./Roles";
import { Staff } from "./Staff";
import {
  SETTINGS_GROUPS,
  matchSettingsPages,
  settingsPagesFor,
  type SettingsPageInfo,
  type SettingsSlug,
} from "./sections";

const orgRoute = getRouteApi("/$org");
const isSettingsIndex = (pathname: string) => /^\/[^/]+\/settings\/?$/i.test(pathname);
const icon = { "aria-hidden": true, focusable: false } as const;

type Search = Record<string, unknown>;

export function useSettings() {
  const navigate = useNavigate();
  const router = useRouter();
  const open = useCallback(
    (settings: SettingsSlug, { replace = false }: { replace?: boolean } = {}) =>
      void navigate({
        to: ".",
        search: ((prev: Search) => ({ ...prev, settings })) as never,
        replace,
        resetScroll: false,
      }),
    [navigate],
  );
  const close = useCallback(
    () =>
      void navigate({
        to: ".",
        search: ((prev: Search) => {
          const { settings: _settings, ...rest } = prev;
          return isSettingsIndex(router.state.location.pathname) ? { ...rest, closed: true } : rest;
        }) as never,
        resetScroll: false,
      }),
    [navigate, router],
  );
  return { open, close };
}

export function SettingsDialog() {
  const { settings } = orgRoute.useSearch();
  const { open, close } = useSettings();
  const organization = useOrganization();
  const pages = settingsPagesFor({
    features: organization.features,
    labs: organization.labs,
    permissions: organization.actor.permissions,
  });
  const shown: SettingsSlug | undefined =
    settings === undefined ? undefined : pages.some((page) => page.slug === settings) ? settings : "general";
  const team = useTeam(organization.slug, shown === "staff" || shown === "roles");
  const mainRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      if (settings && shown !== settings) {
        open("general", { replace: true });
        return;
      }
      el.scrollTo({ top: 0 });
    },
    [settings, shown, open],
  );

  return (
    <Dialog open={settings !== undefined} onOpenChange={(next) => !next && close()}>
      <DialogContent className="settings-dialog" aria-describedby={undefined} initialFocus="content">
        <aside className="settings-dialog__side">
          <DialogTitle className="settings-dialog__title">Settings</DialogTitle>
          {shown ? <SettingsNav pages={pages} current={shown} onOpen={(slug) => open(slug, { replace: true })} /> : null}
        </aside>
        <div className="settings-dialog__main" ref={mainRef}>
          <div className="settings-dialog__column" ref={team.loaderRef}>
            {shown ? <SettingsContent slug={shown} team={team} /> : null}
          </div>
        </div>
        <button type="button" className="settings-dialog__close" onClick={close}>
          <Icon name="close" {...icon} />
          <span className="visually-hidden">Close settings</span>
        </button>
      </DialogContent>
    </Dialog>
  );
}

function SettingsContent({ slug, team }: { slug: SettingsSlug; team: TeamState }): ReactNode {
  switch (slug) {
    case "appearance":
      return <Appearance />;
    case "general":
      return <General />;
    case "sales":
      return <Sales />;
    case "gym-site":
      return <GymSite />;
    case "locations":
      return <Locations />;
    case "labs":
      return <Labs />;
    case "features":
      return <Features />;
    case "staff":
      return <Staff team={team.data} reload={team.reload} />;
    case "roles":
      return <Roles team={team.data} reload={team.reload} />;
  }
}

function SettingsNav({
  pages: available,
  current,
  onOpen,
}: {
  pages: readonly SettingsPageInfo[];
  current: SettingsSlug;
  onOpen: (slug: SettingsSlug) => void;
}) {
  const [query, setQuery] = useState("");
  const pages = matchSettingsPages(query, available);
  const activeLinkRef = useCallback((el: HTMLAnchorElement | null) => {
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  return (
    <>
      <div className="settings-dialog__search">
        <Icon name="search" {...icon} />
        <input
          type="search"
          className="settings-dialog__search-input"
          placeholder="Search"
          aria-label="Search settings"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && pages[0]) {
              event.preventDefault();
              onOpen(pages[0].slug);
            }
          }}
        />
      </div>
      <nav className="settings-dialog__nav" aria-label="Settings pages">
        {pages.length === 0 ? <p className="settings-dialog__none">No settings match.</p> : null}
        {SETTINGS_GROUPS.map((group) => {
          const items = pages.filter((page) => page.group === group);
          if (items.length === 0) return null;
          return (
            <div className="settings-dialog__group" key={group}>
              <p className="settings-dialog__group-label" id={`settings-group-${group}`}>
                {group}
              </p>
              <ul aria-labelledby={`settings-group-${group}`}>
                {items.map((page) => (
                  <li key={page.slug}>
                    <Link
                      to="."
                      search={((prev: Search) => ({ ...prev, settings: page.slug })) as never}
                      replace
                      resetScroll={false}
                      ref={page.slug === current ? activeLinkRef : undefined}
                      className="settings-dialog__item"
                      aria-current={page.slug === current ? "page" : undefined}
                    >
                      <Icon name={page.icon} {...icon} />
                      {page.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>
    </>
  );
}

type TeamState = {
  data: Result<Schemas["Team"]> | null;
  reload: () => Promise<void>;
  loaderRef: (el: HTMLDivElement | null) => (() => void) | void;
};

function useTeam(slug: string, needed: boolean): TeamState {
  const [data, setData] = useState<Result<Schemas["Team"]> | null>(null);
  const fetchTeam = useCallback(async () => {
    try {
      return await getTeam({ data: { slug } });
    } catch {
      return { ok: false, error: { status: 0, code: "invalid_input", message: "" } } as const;
    }
  }, [slug]);
  const reload = useCallback(async () => {
    setData(await fetchTeam());
  }, [fetchTeam]);
  const loaderRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !needed) return;
      let active = true;
      void fetchTeam().then((next) => {
        if (active) setData(next);
      });
      return () => {
        active = false;
      };
    },
    [needed, fetchTeam],
  );
  return { data, reload, loaderRef };
}

