import { createElement, Fragment, type ReactNode, useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CatchBoundary, ClientOnly, useNavigate, useRouter } from "@tanstack/react-router";
import { type FormDraft, nowIn, type Schemas, type SiteViewPage } from "@flowfokus/api";
import { createViewSession } from "@flowfokus/api/view-session";
import { createViewDrawer } from "@flowfokus/api/view-tree";
import { EntryAction } from "../components/EntryAction";
import { useDates, useGym } from "../lib/site";
import { getPageView, submitPageAction, submitPageRequest } from "../lib/site.functions";
import type { OwnEntries, PageName } from "../server/site";
import { siteViewData, splitAnswers } from "./facts";
import { KIT } from "./kit";

interface Shown {
  page: Schemas["PublicPage"];
  own: OwnEntries;
  name: PageName;
}
interface Around {
  notice: ReactNode;
  fallback: ReactNode;
}
type Result = Awaited<ReturnType<typeof submitPageAction>>;
type Values = Schemas["FormValues"];
interface Question {
  title: string;
  label: string;
  asks: Schemas["MemberAction"]["asks"];
  draft: FormDraft;
  run: (values: Values) => Promise<Result>;
  settle: (done: boolean) => void;
}
interface Message {
  text: string;
  isError: boolean;
}

const REACT = { createElement: createElement as (...args: unknown[]) => unknown, Fragment, useState };
const GESTURE_LASTS_MS = 5000;
const CLOCK_MS = 10_000;
const MESSAGE_LASTS_MS = 6000;

function subscribeToClock(onTick: () => void) {
  const timer = setInterval(onTick, CLOCK_MS);
  return () => clearInterval(timer);
}

const Waiting = () => <div className="view-waiting" />;

// WHY: The table says the same with less, so visitors get it whenever the view cannot run.
export function PageView({ notice, fallback, ...shown }: Shown & Around) {
  const version = shown.page.view?.version ?? "";
  return (
    <CatchBoundary getResetKey={() => version} errorComponent={() => fallback}>
      <ClientOnly fallback={<Waiting />}>
        <Running key={[shown.name.app, shown.name.page, version].join("/")} notice={notice} fallback={fallback} {...shown} />
      </ClientOnly>
    </CatchBoundary>
  );
}

function useSiteApp({ own, name: { app: appSlug, page: pageSlug } }: Shown) {
  const router = useRouter();
  const navigate = useNavigate();
  const [question, setQuestion] = useState<Question | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const lastGesture = useRef(-GESTURE_LASTS_MS);
  const answered = useRef(false);
  const onGesture = useCallback(() => {
    lastGesture.current = performance.now();
  }, []);
  const table = own.kind === "table" ? own.table : null;
  const kind = own.kind;

  const app = useMemo(() => {
    const name = { app: appSlug, page: pageSlug };
    // WHY: The code of a view has the session of the member, so it can only send something right after a click or a key.
    const isAsked = () => performance.now() - lastGesture.current < GESTURE_LASTS_MS;
    const say = (next: Message) => {
      setMessage(next);
      setTimeout(() => setMessage((now) => (now === next ? null : now)), MESSAGE_LASTS_MS);
    };
    const send = async (title: string, run: Question["run"], values: Values) => {
      const result = await run(values).catch((): Result => ({ ok: false, code: "UNAVAILABLE", message: "Nothing was sent. Reload the page and try again." }));
      if (result.ok) await router.invalidate({ sync: true });
      say(result.ok ? { text: `Done · ${title}`, isError: false } : { text: result.message, isError: true });
      return result;
    };
    const start = async ({ title, label, asks }: Pick<Question, "title" | "label" | "asks">, given: unknown, run: Question["run"]) => {
      const { values, draft, isComplete } = splitAnswers(asks, given);
      if (isComplete) return (await send(title, run, values)).ok;
      return new Promise<boolean>((settle) => {
        answered.current = false;
        setQuestion({ title, label, asks, draft, settle, run: (answers) => send(title, run, answers) });
      });
    };
    return {
      async run(target: { id: string }, id: string, answers?: unknown) {
        const index = table?.entries.findIndex((entry) => entry.id === target.id) ?? -1;
        const action = table?.entries[index]?.available_actions.includes(id) ? table.actions.find((candidate) => candidate.id === id) : undefined;
        if (!isAsked() || !action) return false;
        return start({ title: action.label, label: action.label, asks: action.asks }, answers, (values) => submitPageAction({ data: { ...name, entryId: target.id, actionId: id, values } }));
      },
      async request(answers?: unknown) {
        const request = table?.request;
        if (!isAsked() || !request) return false;
        return start({ title: request.label, label: "Send", asks: request.asks }, answers, (values) => submitPageRequest({ data: { ...name, values } }));
      },
      async goTo(page: SiteViewPage) {
        if (!isAsked()) return false;
        if (page === "sign_in" && kind === "signed_out") window.location.assign(`/auth/start?returnTo=/pages/${appSlug}/${pageSlug}`);
        else if (page === "schedule") await navigate({ to: "/schedule" });
        else if (page === "offers") await navigate({ to: "/" });
        else if (page === "account" || page === "sign_in") await navigate({ to: "/account" });
        else return false;
        return true;
      },
    };
  }, [kind, appSlug, pageSlug, navigate, router, table]);

  const dialog = question ? (
    <EntryAction
      title={question.title}
      action={question}
      start={question.draft}
      onClose={() => {
        question.settle(answered.current);
        setQuestion(null);
      }}
      onRun={async (values) => {
        const result = await question.run(values);
        answered.current = result.ok;
        return result;
      }}
    />
  ) : null;
  return { app, onGesture, dialog, message };
}

function Running({ notice, fallback, ...shown }: Shown & Around) {
  const { page, own, name } = shown;
  const { organization } = useGym();
  const { dayKey } = useDates();
  const now = useSyncExternalStore(subscribeToClock, () => nowIn(organization.timezone));
  const today = useSyncExternalStore(subscribeToClock, () => dayKey(new Date().toISOString()));
  const { app, onGesture, dialog, message } = useSiteApp(shown);
  const [broke, setBroke] = useState(false);
  const [session] = useState(() =>
    createViewSession({
      load: async () => {
        const found = await getPageView({ data: name });
        if (!found) throw new Error("The code of this page did not load.");
        return found.code;
      },
      onBroke: () => setBroke(true),
    }),
  );
  const [draw] = useState(() => createViewDrawer(REACT, KIT, session));
  const { tree, ready, problem } = useSyncExternalStore(session.subscribe, session.snapshot);
  const data = useMemo(() => ({ ...siteViewData(page, own), records: {}, today, now }), [page, own, today, now]);
  const show = useCallback((element: HTMLDivElement | null) => (element ? session.show(data, app) : undefined), [session, data, app]);
  if (problem || broke) return fallback;
  return (
    <>
      {notice}
      <div ref={show} className="app-view" onClickCapture={onGesture} onPointerUpCapture={onGesture} onKeyDownCapture={onGesture}>
        {ready ? (draw(tree) as ReactNode) : <Waiting />}
      </div>
      <div role="status">
        {message ? (
          <div className="notice view-message" data-tone={message.isError ? "error" : "success"}>
            <span className="lamp" data-state={message.isError ? "denied" : "granted"} aria-hidden="true" />
            <p className="notice__title">{message.text}</p>
          </div>
        ) : null}
      </div>
      {dialog}
    </>
  );
}
