import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { type DotTone, TagChip } from "@/components/parts/marks";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { FailureNotice } from "../../components/ui";
import { formatWhen } from "../../lib/format";
import { useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { Section } from "../members/Section";
import { STEP_LABEL, type StepKind } from "./graph";

type Run = Schemas["AutomationRun"];
type Step = Schemas["AutomationRunStep"];

const STATUS: Record<string, { label: string; tone: DotTone }> = {
  running: { label: "Running", tone: "info" },
  waiting: { label: "Waiting", tone: "info" },
  done: { label: "Done", tone: "good" },
  stopped: { label: "Stopped", tone: "neutral" },
  failed: { label: "Failed", tone: "critical" },
};

function stepStatus({ status, email, answer, continues_at: until }: Step, when: (iso: string) => string): string {
  if (status === "failed") return "Failed";
  if (status === "skipped") return "Skipped";
  if (status === "waiting") return until ? `Until ${when(until)}` : "Waiting";
  if (email) return email.sent ? "Sent" : "Not sent";
  if (answer) return answer === "yes" ? "Yes" : "No";
  return "Done";
}

export function RunHistory({ runs }: { runs: Result<Run[]> }) {
  if (!runs.ok) return <FailureNotice error={runs.error} title="The history did not load" />;
  if (!runs.data.length) return null;
  return (
    <Section id="automation-runs" title="History">
      <ul className="settings-rows">
        {runs.data.map((run) => (
          <RunRow key={run.id} run={run} />
        ))}
      </ul>
    </Section>
  );
}

export function RunRow({ run, named = false }: { run: Run; named?: boolean }) {
  const { slug, timezone } = useOrganization();
  const { label, tone } = STATUS[run.status] ?? { label: run.status, tone: "neutral" as const };
  const when = (iso: string) => formatWhen(iso, timezone);
  return (
    <li>
      <Collapsible>
        <CollapsibleTrigger className="run-row">
          <span className="settings-row-text">
            <span className="settings-row-text__name">{run.member.name}</span>
            <span className="settings-row-text__sub">
              {named ? `${run.automation} · ` : ""}
              {when(run.created_at)}
            </span>
            {run.error ? <span className="settings-row-text__sub">{run.error}</span> : null}
          </span>
          <TagChip tone={tone}>{label}</TagChip>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <ol className="run-steps">
            {run.steps.map((step) => (
              <li key={step.node_id} className="run-step">
                <span>{STEP_LABEL[step.kind as StepKind] ?? step.kind}</span>
                <span className="run-step__status">{stepStatus(step, when)}</span>
                {step.reason ? <span className="run-step__more">{step.reason}</span> : null}
                {step.email ? (
                  <span className="flow-email run-step__more">
                    <span className="flow-email__subject">{step.email.subject}</span>
                    <span className="flow-email__body">{step.email.body}</span>
                  </span>
                ) : null}
              </li>
            ))}
            <li className="run-step">
              <Link to="/$org/members/$memberId" params={{ org: slug, memberId: run.member.id }}>
                Open {run.member.name}
              </Link>
            </li>
          </ol>
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}
