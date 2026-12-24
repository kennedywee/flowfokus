import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas, ViewPage } from "@flowfokus/api";
import { useToast } from "../../components/Toast";
import { changeEntries, runEntryAction } from "../../lib/app.functions";
import { failureMessage } from "../../lib/format";
import { useCan, useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { attendBooking, saveEntry } from "../../lib/staff.functions";
import { ActionDialog } from "../apps/ActionDialog";
import { brokenRuleText } from "../apps/facts";
import { useOpenRecord } from "../apps/useRecordOpener";
import { EntryDialog } from "../objects/EntryDialog";
import { type Entry, findEntry, lacksValue, mergeValues, linkedValues, needsQuestion, type PageRecord, planTogether, type Source, type TogetherStep, type Values } from "./facts";

type Table = Schemas["AppTable"];
type Question =
  | { kind: "action"; table: Table & { object_id: string }; action: Schemas["AppAction"]; entry: Entry; settle: (done: boolean) => void }
  | { kind: "entry"; table: Table & { object_id: string }; entry: Entry | undefined; values: Values; settle: (done: boolean) => void };

export interface ViewApp {
  run: (entry: { id: string }, action: string, answers?: Record<string, unknown>) => Promise<boolean>;
  add: (source: string, values?: Record<string, unknown>) => Promise<boolean>;
  change: (entry: { id: string }, values: Record<string, unknown>) => Promise<boolean>;
  together: (steps: readonly TogetherStep[]) => Promise<boolean>;
  open: (entry: { id: string }) => Promise<boolean>;
  checkIn: (booking: { id: string }) => Promise<boolean>;
  goTo: (page: ViewPage) => Promise<boolean>;
}

const GESTURE_LASTS_MS = 5000;
const PAGES = {
  calendar: "/$org/calendar",
  members: "/$org/members",
  new_member: "/$org/members/new",
  sales: "/$org/sales",
  new_sale: "/$org/sales/new",
  programs: "/$org/programs",
  products: "/$org/products",
} as const satisfies Record<ViewPage, string>;

const isOwned = (table: Table): table is Table & { object_id: string } => table.object_id !== null;

export function useViewApp({ sources, record }: Schemas["AppShownView"], draft: boolean): { app: ViewApp; onGesture: () => void; dialogs: ReactNode } {
  const { slug: org } = useOrganization();
  const canWrite = useCan()("members:create");
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const openRecord = useOpenRecord();
  const [question, setQuestion] = useState<Question | null>(null);
  const lastGesture = useRef(-GESTURE_LASTS_MS);
  const answered = useRef(false);
  const onGesture = useCallback(() => {
    lastGesture.current = performance.now();
  }, []);
  const refresh = useCallback(() => router.invalidate({ sync: true }), [router]);

  const app = useMemo((): ViewApp => {
    const refuse = (title: string, body?: string) => {
      toast.show({ tone: "error", title, body });
      return false;
    };
    // WHY: The code of a view has the session of the person, so it can only change something right after a click, a key, or a drop.
    const isAsked = () => performance.now() - lastGesture.current < GESTURE_LASTS_MS;
    const ready = () => (isAsked() ? !draft || refuse("Nothing changes in a preview") : false);
    const ask = (next: (settle: (done: boolean) => void) => Question) =>
      new Promise<boolean>((settle) => {
        answered.current = false;
        setQuestion(next(settle));
      });
    async function send<T>(sent: Promise<Result<T>>, title: (data: T) => string, fields: Schemas["FormField"][] = []) {
      const result = await sent;
      await refresh();
      if (!result.ok) return refuse("Nothing changed", brokenRuleText(fields, result.error.details) ?? failureMessage(result.error));
      toast.show({ tone: "success", title: title(result.data) });
      return true;
    }
    const save = (table: Table & { object_id: string }, entry: Entry | undefined, values: Values) =>
      send(
        saveEntry({ data: { slug: org, id: table.object_id, ...(entry ? { entryId: entry.id, updatedAt: entry.updated_at } : {}), values } }),
        ({ display_name: name }) => `${entry ? "Saved" : "Added"} · ${name}`,
        table.fields,
      );
    return {
      async run(target, id, answers = {}) {
        if (!ready()) return false;
        const found = findEntry(sources, target.id);
        const action = found?.table.actions.find((candidate) => candidate.id === id);
        if (!found || !action || !isOwned(found.table) || !found.entry.available_actions.includes(id)) return refuse("This is not possible now");
        const { table, entry } = found;
        const values = mergeValues({}, answers);
        if (!isOwned(table)) return false;
        if (needsQuestion(action, values)) {
          return ask((settle) => ({ kind: "action", table, action, entry: { ...entry, values: { ...entry.values, ...values } }, settle }));
        }
        return send(
          runEntryAction({ data: { slug: org, id: table.object_id, entryId: entry.id, action: id, values } }),
          ({ display_name: name }) => `${action.label} · ${name}`,
          table.fields,
        );
      },
      async add(source, given = {}) {
        if (!ready()) return false;
        const table = sources.find(({ as }) => as === source)?.table;
        if (!table || !isOwned(table)) return refuse("Entries cannot be added here");
        const values = mergeValues({}, linkedValues(source, given, record));
        if (lacksValue(table.fields, values)) return ask((settle) => ({ kind: "entry", table, entry: undefined, values, settle }));
        return save(table, undefined, values);
      },
      async change(target, values) {
        if (!ready()) return false;
        const found = findEntry(sources, target.id);
        if (!found || !isOwned(found.table)) return refuse("This cannot be changed here");
        return save(found.table, found.entry, mergeValues(found.entry.values, values));
      },
      async together(steps) {
        if (!ready()) return false;
        const plan = planTogether(sources, steps, record);
        if (!plan.ok) return refuse("Nothing changed", plan.problem);
        const fields = sources.flatMap(({ table }) => table.fields);
        return send(changeEntries({ data: { slug: org, changes: plan.changes } }), (made) => (made.length === 1 ? "Saved" : `Saved · ${made.length} changes`), fields);
      },
      async open(target) {
        const found = findEntry(sources, target.id);
        if (!found || !isAsked()) return false;
        const { table, entry } = found;
        if (table.record) {
          openRecord(table.record, entry);
          return true;
        }
        if (!isOwned(table) || draft) return false;
        return ask((settle) => ({ kind: "entry", table, entry, values: {}, settle }));
      },
      async checkIn(target) {
        if (!ready()) return false;
        const found = findEntry(sources, target.id);
        if (found?.table.record !== "booking") return refuse("This is not a booking");
        return send(attendBooking({ data: { slug: org, id: found.entry.id } }), () => `Here · ${found.entry.display_name}`);
      },
      async goTo(page) {
        if (!isAsked() || !Object.hasOwn(PAGES, page)) return false;
        await navigate({ to: PAGES[page], params: { org } });
        return true;
      },
    };
  }, [draft, navigate, openRecord, org, record, refresh, sources, toast]);

  const close = () => {
    question?.settle(answered.current);
    setQuestion(null);
  };
  const onDone = () => {
    answered.current = true;
  };
  const dialogs =
    question?.kind === "action" ? (
      <ActionDialog
        objectId={question.table.object_id}
        action={question.action}
        entry={question.entry}
        fields={question.table.fields}
        onClose={close}
        onRan={refresh}
        onDone={onDone}
      />
    ) : question ? (
      <EntryDialog
        object={{ id: question.table.object_id, name: question.table.object_name, fields: question.table.fields }}
        entry={question.entry}
        values={question.values}
        preset={namedPreset(question.table, question.values, sources, record)}
        editable={canWrite}
        onClose={close}
        onSaved={refresh}
        onDone={onDone}
      />
    ) : null;
  return { app, onGesture, dialogs };
}

function namedPreset({ fields }: Table, values: Values, sources: readonly Source[], record: PageRecord): Entry["references"] {
  return Object.fromEntries(
    fields.flatMap(({ id, reference_target: target }) => {
      const value = values[id];
      const entry = record?.entry.id === value ? record?.entry : typeof value === "string" ? findEntry(sources, value)?.entry : undefined;
      return entry && target ? [[id, { id: entry.id, name: entry.display_name, target }]] : [];
    }),
  );
}
