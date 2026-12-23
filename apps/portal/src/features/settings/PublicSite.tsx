import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { Switch } from "@/components/ui/switch";
import { useToast } from "../../components/Toast";
import { failureMessage } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { updateOrganization } from "../../lib/staff.functions";
import { LockLine, SettingsPage, SettingsRow, SettingsSection } from "./SettingsPage";
import { siteAddress } from "./facts";

const sendOrganization = (input: Parameters<typeof updateOrganization>[0]["data"]) => updateOrganization({ data: input });

export function PublicSite() {
  const organization = useOrganization();
  const can = useCan();
  const editable = can("settings:manage");
  const router = useRouter();
  const toast = useToast();
  const action = useAction(sendOrganization);
  const [override, setOverride] = useState<{ base: boolean; value: boolean } | null>(null);
  const published = override && override.base === organization.published ? override.value : organization.published;

  async function publish(next: boolean) {
    if (action.pending) return;
    setOverride({ base: organization.published, value: next });
    const result = await action.run({ slug: organization.slug, published: next });
    if (result.ok) {
      setOverride({ base: organization.published, value: result.data.published });
      toast.show({ tone: "success", title: result.data.published ? "The site is public" : "The site is hidden" });
      void router.invalidate();
    } else {
      setOverride(null);
      toast.show({ tone: "error", title: "Site not changed", body: failureMessage(result.error) });
    }
  }

  return (
    <SettingsPage title="Public site">
      <SettingsSection title="Publication">
        <SettingsRow title="Address">
          <span className="settings-row__value">{siteAddress(organization.slug)}</span>
        </SettingsRow>
        <SettingsRow title="Public" htmlFor="site-public">
          <Switch
            id="site-public"
            checked={published}
            disabled={!editable || action.pending}
            onCheckedChange={(value) => void publish(value)}
          />
        </SettingsRow>
      </SettingsSection>
      {editable ? null : <LockLine>View only.</LockLine>}
    </SettingsPage>
  );
}
