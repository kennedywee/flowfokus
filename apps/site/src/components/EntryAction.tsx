import { useState } from "react";
import { type FormDraft, formProblems, type Schemas, toFormValues } from "@flowfokus/api";
import { SchemaForm } from "./SchemaForm";

type Result = { ok: true } | { ok: false; message: string; details?: Record<string, string[]> };

export function EntryAction({
  title,
  action: { label, asks },
  start = {},
  onRun,
  onClose,
}: {
  title: string;
  action: Pick<Schemas["MemberAction"], "label" | "asks">;
  start?: FormDraft;
  onRun: (values: Schemas["FormValues"]) => Promise<Result>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<FormDraft>(start);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function showProblems(found: Record<string, string>) {
    setProblems(found);
    const first = asks.find(({ id }) => found[id]);
    if (first) document.getElementById(`answer-${first.id}`)?.focus();
    return first !== undefined;
  }

  async function run() {
    const { values, problems: found } = toFormValues(asks, draft);
    if (showProblems(found)) return;
    setPending(true);
    setRefusal(null);
    try {
      const result = await onRun(values);
      if (result.ok) return onClose();
      if (!result.details || !showProblems(formProblems(result.details))) setRefusal(result.message);
    } catch {
      setRefusal("Nothing was sent. Reload the page and try again.");
    }
    setPending(false);
  }

  return (
    <dialog className="plate entry-action" aria-labelledby="entry-action-heading" ref={(node) => node?.showModal()} onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <h2 id="entry-action-heading">{title}</h2>
        {asks.length ? (
          <SchemaForm
            form={{ name: label, body: null, fields: asks }}
            draft={draft}
            problems={problems}
            disabled={pending}
            onChange={(id, value) => {
              setDraft((held) => ({ ...held, [id]: value }));
              setProblems(({ [id]: _answered, ...others }) => others);
            }}
          />
        ) : null}
        {refusal ? (
          <div className="notice" data-tone="error" role="alert">
            <span className="lamp" data-state="denied" aria-hidden="true" />
            <p className="notice__title">{refusal}</p>
          </div>
        ) : null}
        <div className="actions">
          <button type="submit" className="button" disabled={pending} aria-busy={pending}>
            {pending ? "Sending…" : label}
          </button>
          <button type="button" className="button button--quiet" disabled={pending} onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
