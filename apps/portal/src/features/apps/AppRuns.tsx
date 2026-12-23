import { useCallback } from "react";
import type { Schemas } from "@flowfokus/api";
import { TagChip } from "@/components/parts/marks";
import { listAppRuns } from "../../lib/app.functions";
import { failureMessage, formatWhen } from "../../lib/format";
import { useLoaded } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { SettingsSection } from "../settings/SettingsPage";

export function AppRuns({ id }: { id: string }) {
  const { slug } = useOrganization();
  const load = useCallback(() => listAppRuns({ data: { slug, id } }), [slug, id]);
  const { data, loaderRef } = useLoaded(load);
  return (
    <div className="app-runs" ref={loaderRef}>
      {data && !data.ok ? (
        <p className="settings-empty" role="alert">
          The automation history did not load. {failureMessage(data.error)}
        </p>
      ) : null}
      {data?.ok && data.data.length ? (
        <SettingsSection title="Automation history">
          <ul className="settings-rows">
            {data.data.map((run) => (
              <RunRow key={run.id} run={run} />
            ))}
          </ul>
        </SettingsSection>
      ) : null}
    </div>
  );
}

function RunRow({ run }: { run: Schemas["AppRun"] }) {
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
