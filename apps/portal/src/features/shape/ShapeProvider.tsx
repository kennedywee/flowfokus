import { type ReactNode, useState, useSyncExternalStore } from "react";
import { useRouter } from "@tanstack/react-router";
import { useToast } from "../../components/Toast";
import { failureMessage } from "../../lib/format";
import { useCan, useOrganization } from "../../lib/organization";
import { changeShape, getShape, startShape, undoShape } from "../../lib/shape.functions";
import { appErrorText } from "../apps/facts";
import { createShaper } from "./shaper";
import { type Outcome, type Shaping, ShapingContext } from "./shape";
import { shapeGroups } from "./sidebar";

export function ShapeProvider({ children }: { children: ReactNode }) {
  const organization = useOrganization();
  const router = useRouter();
  const toast = useToast();
  const allowed = useCan()("settings:manage");
  const [customizing, setCustomizing] = useState(false);
  const [panelOpen, openPanel] = useState(false);
  const [shaper] = useState(() => createShaper({ refresh: () => router.invalidate({ sync: true }) }));
  const { shown, waiting } = useSyncExternalStore(shaper.subscribe, shaper.snapshot, shaper.snapshot);
  const { slug, shape, look } = organization;
  const revision = shape?.revision ?? null;

  async function report(outcome: Outcome) {
    const result = await outcome;
    if (!result.ok) {
      toast.show({ tone: "error", title: "Not changed", body: appErrorText(result.error.details) ?? failureMessage(result.error) });
    }
    return result;
  }

  const shaping: Shaping = {
    allowed,
    customizing: allowed && customizing,
    customize(on) {
      setCustomizing(on);
      openPanel(on);
    },
    panelOpen,
    openPanel,
    groups: shown.groups ?? shapeGroups(organization),
    look: { ...look, ...shown.look },
    saving: waiting > 0,
    change(changes, { quiet = false } = {}) {
      const outcome = shaper.run(revision, (latest) => changeShape({ data: { slug, revision: latest, changes } }), {
        ...(changes.sidebar ? { groups: changes.sidebar.groups } : {}),
        ...(changes.look ? { look: { ...look, ...shown.look, ...changes.look } } : {}),
      });
      return quiet ? outcome : report(outcome);
    },
    edit(build, { quiet = false } = {}) {
      const outcome = shaper.run(revision, async () => {
        const now = await getShape({ data: { slug } });
        return now.ok ? changeShape({ data: { slug, revision: now.data.revision, changes: build(now.data.manifest) } }) : now;
      });
      return quiet ? outcome : report(outcome);
    },
    // WHY: A start replaces the whole shape, so it follows a change that the assistant made a moment ago.
    start: (blueprint) =>
      shaper.run(revision, async () => {
        const now = await getShape({ data: { slug } });
        return now.ok ? startShape({ data: { slug, revision: now.data.revision, blueprint } }) : now;
      }),
    undo: () => report(shaper.run(revision, (latest) => undoShape({ data: { slug, revision: latest ?? 0 } }))),
  };
  return <ShapingContext.Provider value={shaping}>{children}</ShapingContext.Provider>;
}
