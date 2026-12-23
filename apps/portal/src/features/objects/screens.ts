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

export async function loadScreenFields(slug: string, screen: string): Promise<Result<Schemas["ScreenFields"]>> {
  const screens = await listScreenFields({ data: { slug } });
  if (!screens.ok) return screens;
  const found = screens.data.find((item) => item.screen === screen);
  return found ? { ok: true, data: found } : { ok: false, error: { status: 404, code: "not_found", message: "Screen not found" } };
}
