import { mock } from "bun:test";
import { createElement } from "react";
import type { Permission } from "@flowfokus/api";

export const state: { allowed: Permission[]; locationScope: { id: string; name: string } | null } = {
  allowed: [],
  locationScope: null,
};

void mock.module("@tanstack/react-router", () => ({
  Link: ({ children, className, ...rest }: { children?: unknown; className?: string }) => createElement("a", { className, "data-link": JSON.stringify(rest) }, children as never),
  useNavigate: () => () => undefined,
  useRouter: () => ({ invalidate: () => undefined }),
  useBlocker: () => ({ status: "idle" }),
}));
void mock.module("../../lib/organization", () => ({
  useOrganization: () => ({ slug: "chainsaw", timezone: "Asia/Kuala_Lumpur", currency: "MYR", locations: [] }),
  useCan: () => (permission: Permission) => state.allowed.includes(permission),
  useLocationName: () => () => "Bangsar",
  useLocationScope: () => state.locationScope,
  useDeskLocation: () => state.locationScope ?? null,
}));
void mock.module("../../lib/shortcuts", () => ({ useShortcut: () => undefined, useModKeyLabel: () => "Ctrl" }));
const never = () => Promise.reject(new Error("not called"));
void mock.module("../../lib/staff.functions", () => ({ fulfillSale: never, recordPayment: never, recordRefund: never, revokeSale: never, voidSale: never, createSale: never }));
void mock.module("../../components/Toast", () => ({ useToast: () => ({ show: () => undefined }) }));
