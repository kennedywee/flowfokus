import { createElement, Fragment, type ReactNode, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { ClientOnly, CatchBoundary } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { createViewSession } from "@flowfokus/api/view-session";
import { createViewDrawer } from "@flowfokus/api/view-tree";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "../../components/Toast";
import { Notice } from "../../components/ui";
import { getViewCode } from "../../lib/app.functions";
import { useOrganization } from "../../lib/organization";
import { AppTable } from "../apps/AppTable";
import { nowIn, viewData } from "./facts";
import { KIT } from "./kit";
import { FixScreen } from "../assistant/FixScreen";
import { useViewApp } from "./useViewApp";

type Shown = Schemas["AppShownView"];

const REACT = { createElement: createElement as (...args: unknown[]) => unknown, Fragment, useState };
const loaded = new Map<string, Promise<string>>();

// WHY: The version is a part of the key, so changed code loads again and the same code does not.
function loadCode(key: string, input: Parameters<typeof getViewCode>[0]["data"]): Promise<string> {
  const known = loaded.get(key);
  if (known) return known;
  const next = getViewCode({ data: input }).then((found) => (found.ok ? found.data.code : Promise.reject(new Error("The code of this screen did not load."))));
  loaded.set(key, next);
  // WHY: A failed load must not stay, so the next visit tries again.
  next.catch(() => loaded.delete(key));
  return next;
}

export function CustomView({ view, app: appSlug, draft, preview, onOpen, onChanged }: { view: Shown; app: string; draft: boolean; preview?: { codes: ReadonlyMap<string, string>; chatId: string }; onOpen: ((entry: Schemas["ObjectEntry"]) => void) | undefined; onChanged: () => Promise<void> }) {
  const { slug } = useOrganization();
  const code = { slug, app: appSlug, view: view.view, draft };
  const key = [slug, appSlug, view.view, view.version, draft].join("/");
  const previewed = preview?.codes.get(view.view);
  const [first] = view.sources;
  const plain = (problem: string) => (
    <>
      <Notice tone="warning" title="This screen did not load" action={<FixScreen title={view.title} problem={problem} chatId={preview?.chatId ?? null} />}>
        {problem}
      </Notice>
      {first ? <AppTable table={first.table} onOpen={onOpen} onChanged={onChanged} /> : null}
    </>
  );
  if (view.problem) return plain(view.problem);
  return (
    <CatchBoundary getResetKey={() => view.version} errorComponent={({ error }) => plain(error instanceof Error ? error.message : "The code stopped.")}>
      <ClientOnly fallback={<Waiting />}>
        <Running key={key} view={view} load={() => (previewed === undefined ? loadCode(key, code) : Promise.resolve(previewed))} draft={draft} plain={plain} />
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

function Running({ view, load, draft, plain }: { view: Shown; load: () => Promise<string>; draft: boolean; plain: (problem: string) => ReactNode }) {
  const toast = useToast();
  const { timezone } = useOrganization();
  const now = useSyncExternalStore(subscribeToClock, () => nowIn(timezone));
  const { app, onGesture, dialogs } = useViewApp(view, draft);
  const [session] = useState(() =>
    createViewSession({ load, onBroke: (body) => toast.show({ tone: "error", title: "That did not work", body }) }),
  );
  const [draw] = useState(() => createViewDrawer(REACT, KIT, session));
  const { tree, ready, problem } = useSyncExternalStore(session.subscribe, session.snapshot);
  const data = useMemo(() => ({ ...viewData(view.sources, view.record), today: view.today, now }), [view.sources, view.record, view.today, now]);
  const show = useCallback((element: HTMLDivElement | null) => (element ? session.show(data, app) : undefined), [session, data, app]);
  if (problem) return plain(problem);
  return (
    <>
      <div ref={show} className="app-view" onClickCapture={onGesture} onPointerUpCapture={onGesture} onKeyDownCapture={onGesture} onDropCapture={onGesture}>
        {ready ? (draw(tree) as ReactNode) : <Waiting />}
      </div>
      {dialogs}
    </>
  );
}
