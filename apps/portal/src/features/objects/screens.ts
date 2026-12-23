import type { Permission, Schemas } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";
import type { Result } from "../../lib/result";
import { listScreenFields } from "../../lib/staff.functions";

type ScreenName = Schemas["ScreenName"];

export const SCREENS: Record<ScreenName, { name: string; icon: IconName; write: Permission }> = {
  member: { name: "Member", icon: "members", write: "members:create" },
  program: { name: "Program", icon: "programs", write: "programs:manage" },
  sale: { name: "Sale", icon: "sales", write: "purchases:create" },
};

// WHY: The API can add a screen before this portal knows it.
export const knownScreens = (screens: readonly Schemas["ScreenFields"][]) => screens.filter(({ screen }) => Object.hasOwn(SCREENS, screen));

export async function loadScreenFields(slug: string, screen: string): Promise<Result<Schemas["ScreenFields"]>> {
  const screens = await listScreenFields({ data: { slug } });
  if (!screens.ok) return screens;
  const found = knownScreens(screens.data).find((item) => item.screen === screen);
  return found ? { ok: true, data: found } : { ok: false, error: { status: 404, code: "not_found", message: "Screen not found" } };
}
