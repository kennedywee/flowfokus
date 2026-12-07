import type { Schemas } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";

export const PRODUCT_ICON: Record<Schemas["ProductKind"], IconName> = {
  membership: "membership",
  pass: "pass",
  ticket: "pass",
};
