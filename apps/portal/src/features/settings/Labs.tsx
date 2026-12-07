import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Switch } from "@/components/ui/switch";
import { useToast } from "../../components/Toast";
import { failureMessage } from "../../lib/format";
import { useCan, useOrganization } from "../../lib/organization";
import { setLabsFeature } from "../../lib/staff.functions";
import { LockLine, SettingsPage, SettingsRow, SettingsSection } from "./SettingsPage";

export function Labs() {
  const organization = useOrganization();
  const editable = useCan()("settings:manage");
  return (
    <SettingsPage title="Labs">
      <SettingsSection title="Features">
        {organization.labs.map((feature) => (
          <LabsRow key={feature.key} feature={feature} editable={editable} />
        ))}
      </SettingsSection>
      {editable ? null : <LockLine>View only. Changing these needs a role that can change settings.</LockLine>}
    </SettingsPage>
  );
}

function LabsRow({ feature, editable }: { feature: Schemas["LabsFeature"]; editable: boolean }) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const [override, setOverride] = useState<{ base: boolean; value: boolean } | null>(null);
  const enabled = override && override.base === feature.enabled ? override.value : feature.enabled;
  const [pending, setPending] = useState(false);
  const id = `labs-${feature.key}`;

  async function turn(next: boolean) {
    if (pending) return;
    setPending(true);
    setOverride({ base: feature.enabled, value: next });
    try {
      const result = await setLabsFeature({ data: { slug: organization.slug, key: feature.key, enabled: next } });
      if (result.ok) {
        setOverride({ base: feature.enabled, value: result.data.enabled });
        toast.show({ tone: "success", title: `${feature.name} turned ${result.data.enabled ? "on" : "off"}` });
        void router.invalidate();
      } else {
        setOverride(null);
        toast.show({ tone: "error", title: `${feature.name} not changed`, body: failureMessage(result.error) });
      }
    } catch {
      setOverride(null);
      toast.show({ tone: "error", title: `${feature.name} not changed` });
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsRow title={feature.name} description={feature.description} htmlFor={id} tag="Beta">
      <Switch
        id={id}
        checked={enabled}
        disabled={!editable || pending}
        aria-describedby={`${id}-description`}
        onCheckedChange={(value) => void turn(value)}
      />
    </SettingsRow>
  );
}
