import { useId, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { useOrganization } from "../../lib/organization";
import { useShape } from "../shape/shape";
import { changeStateText } from "./facts";

type Answer = "confirm" | "dismiss";

export function ChangeCard({
  change: { id, title, facts, destructive, state, problem, shape_revision: revision, preview_pages: pages = [] },
  onAnswer,
  onPreview,
}: {
  change: Schemas["AssistantChange"];
  onAnswer?: (changeId: string, answer: Answer) => Promise<void>;
  onPreview?: (changeId: string, page: string) => void;
}) {
  const titleId = useId();
  const { shape } = useOrganization();
  const { undo, saving } = useShape();
  const canUndo = shape?.can_undo && revision !== undefined && revision === shape.revision;
  const [sent, setSent] = useState<Answer | null>(null);
  const answer = async (next: Answer) => {
    setSent(next);
    await onAnswer?.(id, next);
    setSent(null);
  };
  return (
    <section className="change-card" data-state={state} aria-labelledby={titleId}>
      <h3 id={titleId}>{title}</h3>
      {facts.length > 0 ? (
        <dl>
          {facts.map(({ label, value, before }, index) => (
            <div key={`${label}-${index}`}>
              <dt>{label}</dt>
              <dd>
                {before === null ? null : (
                  <del>
                    <span className="visually-hidden">Before: </span>
                    {before}
                  </del>
                )}
                {value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {onPreview && pages.length > 0 ? (
        <div className="change-card__actions">
          {pages.map(({ slug, title: page }) => (
            <Button key={slug} type="button" size="compact" variant="secondary" onClick={() => onPreview(id, slug)}>
              Preview {page}
            </Button>
          ))}
        </div>
      ) : null}
      {problem ? <p className="change-card__problem">{problem}</p> : null}
      {state === "waiting" ? (
        <div className="change-card__actions">
          <Button type="button" size="compact" variant={destructive ? "destructive" : "default"} disabled={sent !== null} onClick={() => void answer("confirm")}>
            {sent === "confirm" ? "Working…" : "Confirm"}
          </Button>
          <Button type="button" size="compact" variant="secondary" disabled={sent !== null} onClick={() => void answer("dismiss")}>
            Dismiss
          </Button>
        </div>
      ) : (
        <div className="change-card__foot">
          <p className="change-card__state">{changeStateText(state)}</p>
          {canUndo ? (
            <Button type="button" size="compact" variant="secondary" disabled={saving} onClick={() => void undo()}>
              Undo
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}
