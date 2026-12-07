import { useCallback, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { useToast } from "../../components/Toast";
import { failureMessage } from "../../lib/format";
import { useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { getDeveloperFeatures, setFeatureState } from "../../lib/staff.functions";
import { SettingsPage, SettingsRow, SettingsSection } from "./SettingsPage";
import { DidNotLoad } from "./Staff";

type DeveloperFeatures = Schemas["DeveloperFeaturesResponse"]["data"];
type FeatureState = Schemas["FeatureState"];

const FEATURE_STATES: readonly { value: FeatureState; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "labs", label: "Labs" },
  { value: "on", label: "On" },
];

function featureStateLabel(state: FeatureState): string {
  return FEATURE_STATES.find((choice) => choice.value === state)?.label ?? state;
}

export function Features() {
  const organization = useOrganization();
  const [features, setFeatures] = useState<Result<DeveloperFeatures> | null>(null);
  const fetchFeatures = useCallback(async () => {
    try {
      return await getDeveloperFeatures({ data: { slug: organization.slug } });
    } catch {
      return { ok: false, error: { status: 0, code: "invalid_input", message: "" } } as const;
    }
  }, [organization.slug]);
  const load = useCallback(async () => {
    setFeatures(await fetchFeatures());
  }, [fetchFeatures]);
  const loaderRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      let active = true;
      void fetchFeatures().then((next) => {
        if (active) setFeatures(next);
      });
      return () => {
        active = false;
      };
    },
    [fetchFeatures],
  );

  if (!features) {
    return (
      <SettingsPage title="Features" containerRef={loaderRef}>
        <p className="settings-state" role="status">
          Loading features…
        </p>
      </SettingsPage>
    );
  }
  if (!features.ok) {
    return (
      <SettingsPage title="Features" containerRef={loaderRef}>
        <DidNotLoad what="Features" reload={load} />
      </SettingsPage>
    );
  }
  return (
    <SettingsPage title="Features" containerRef={loaderRef}>
      <SettingsSection title="Organization">
        <SettingsRow title="WorkOS organization ID" description="Find this organization in WorkOS.">
          <span className="settings-row__value settings-row__value--code">
            {features.data.workos_organization_id ?? "Not linked"}
          </span>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Features">
        {features.data.features.map((feature) => (
          <FeatureRow key={feature.key} feature={feature} onSaved={(data) => setFeatures({ ok: true, data })} />
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}

function FeatureRow({
  feature,
  onSaved,
}: {
  feature: Schemas["DeveloperFeature"];
  onSaved: (data: DeveloperFeatures) => void;
}) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const [override, setOverride] = useState<{ base: FeatureState; value: FeatureState } | null>(null);
  const state = override && override.base === feature.state ? override.value : feature.state;
  const [pending, setPending] = useState(false);
  const titleId = `feature-${feature.key}-title`;

  async function choose(next: FeatureState) {
    if (next === state || pending) return;
    setPending(true);
    setOverride({ base: feature.state, value: next });
    try {
      const result = await setFeatureState({ data: { slug: organization.slug, key: feature.key, state: next } });
      if (result.ok) {
        onSaved(result.data);
        setOverride(null);
        toast.show({ tone: "success", title: `${feature.name} · ${featureStateLabel(next)}` });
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
    <SettingsRow title={feature.name} description={feature.description} id={titleId}>
      <SegmentedControl
        aria-labelledby={titleId}
        value={state}
        aria-busy={pending || undefined}
        onValueChange={(value) => {
          if (value) void choose(value as FeatureState);
        }}
      >
        {FEATURE_STATES.map((choice) => (
          <SegmentedControlItem key={choice.value} value={choice.value}>
            {choice.label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
    </SettingsRow>
  );
}
