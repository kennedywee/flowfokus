import type { Schemas } from "@flowfokus/api";
import { TagChip } from "@/components/parts/marks";
import { FailureNotice } from "../../components/ui";
import { formatWhen } from "../../lib/format";
import { useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { Section } from "../members/Section";

export function AppRuns({ runs }: { runs: Result<Schemas["AppRun"][]> }) {
  if (!runs.ok) return <FailureNotice error={runs.error} title="The automation history did not load" />;
  if (!runs.data.length) return null;
  return (
    <Section id="app-runs" title="Automation history">
      <ul className="settings-rows">
        {runs.data.map((run) => (
          <AppRunRow key={run.id} run={run} />
        ))}
      </ul>
    </Section>
  );
}

export function AppRunRow({ run }: { run: Schemas["AppRun"] }) {
  const { timezone } = useOrganization();
  return (
    <li className="app-version">
      <span className="settings-row-text">
        <span className="settings-row-text__name">
          {run.object_name} {run.entry_name}
        </span>
        <span className="settings-row-text__sub">
          {run.automation} · {formatWhen(run.ran_at, timezone)}
        </span>
        {run.error ? <span className="settings-row-text__sub">{run.error}</span> : null}
      </span>
      {run.error ? <TagChip>Failed</TagChip> : null}
    </li>
  );
}
