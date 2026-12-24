import { type ComponentType, createElement, Fragment, type ReactNode, Suspense, use, useCallback, useMemo, useReducer, useState, useSyncExternalStore } from "react";
import { CatchBoundary, ClientOnly } from "@tanstack/react-router";
import { type Schemas, scopeClasses, VIEW_MODULE, VIEW_REFUSED, type ViewHook } from "@flowfokus/api";
import { Skeleton } from "@/components/ui/skeleton";
import { Notice } from "../../components/ui";
import { useOrganization } from "../../lib/organization";
import { AppTable } from "../apps/AppTable";
import { nowIn, viewData, type ViewEntry } from "./facts";
import { KIT } from "./kit";
import { useViewApp, type ViewApp } from "./useViewApp";

type Shown = Schemas["AppShownView"];
interface ViewProps {
  entries: ViewEntry[];
  records: Record<string, ViewEntry[]>;
  today: string;
  now: string;
  app: ViewApp;
}
type Make = (h: typeof draw, fragment: typeof Fragment, require: (name: string) => unknown) => ComponentType<ViewProps>;

const HOOKS = { useState, useReducer, useMemo, useCallback } satisfies Record<ViewHook, unknown>;
const PARTS = { Fragment, ...HOOKS, ...KIT };

function draw(type: string | ComponentType, props: Record<string, unknown> | null, ...children: ReactNode[]) {
  const given = { ...props };
  if (typeof given.className === "string") given.className = scopeClasses(given.className);
  if (typeof type === "string") {
    if (VIEW_REFUSED.tags.includes(type.toLowerCase())) return null;
    for (const name of VIEW_REFUSED.props) delete given[name];
    if (type === "button") given.type = "button";
  }
  return createElement(type, given, ...children);
}

const loaded = new Map<string, Promise<ComponentType<ViewProps>>>();

function loadView(url: string): Promise<ComponentType<ViewProps>> {
  const known = loaded.get(url);
  if (known) return known;
  const next = import(/* @vite-ignore */ url).then(({ default: make }: { default: Make }) =>
    make(draw, Fragment, (name) => {
      if (name !== VIEW_MODULE) throw new Error(`There is no ${name}.`);
      return PARTS;
    }),
  );
  loaded.set(url, next);
  // WHY: A failed load must not stay, so the next visit tries again.
  next.catch(() => loaded.delete(url));
  return next;
}

export function CustomView({ view, app: appSlug, draft, onOpen, onChanged }: { view: Shown; app: string; draft: boolean; onOpen: ((entry: Schemas["ObjectEntry"]) => void) | undefined; onChanged: () => Promise<void> }) {
  const { slug } = useOrganization();
  const url = `/${slug}/view-code/${encodeURIComponent(appSlug)}/${encodeURIComponent(view.view)}?v=${view.version}${draft ? "&draft=true" : ""}`;
  const [first] = view.sources;
  const plain = (problem: string) => (
    <>
      <Notice tone="warning" title="This screen did not load">
        {problem}
      </Notice>
      {first ? <AppTable table={first.table} onOpen={onOpen} onChanged={onChanged} /> : null}
    </>
  );
  if (view.problem) return plain(view.problem);
  return (
    <CatchBoundary getResetKey={() => view.version} errorComponent={({ error }) => plain(error instanceof Error ? error.message : "The code stopped.")}>
      <ClientOnly fallback={<Waiting />}>
        <Suspense fallback={<Waiting />}>
          <Running view={view} url={url} draft={draft} />
        </Suspense>
      </ClientOnly>
    </CatchBoundary>
  );
}

const CLOCK_MS = 10_000;

function subscribeToClock(onTick: () => void) {
  const timer = setInterval(onTick, CLOCK_MS);
  return () => clearInterval(timer);
}

const Waiting = () => <Skeleton className="view-waiting" />;

function Running({ view, url, draft }: { view: Shown; url: string; draft: boolean }) {
  const View = use(loadView(url));
  const { timezone } = useOrganization();
  const now = useSyncExternalStore(subscribeToClock, () => nowIn(timezone));
  const data = useMemo(() => viewData(view.sources), [view.sources]);
  const { app, onGesture, dialogs } = useViewApp(view.sources, draft);
  return (
    <>
      <div className="app-view" onClickCapture={onGesture} onPointerUpCapture={onGesture} onKeyDownCapture={onGesture}>
        {createElement(View, { ...data, today: view.today, now, app })}
      </div>
      {dialogs}
    </>
  );
}
