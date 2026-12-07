import { useCallback, useRef, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";
import { listMembers } from "../../lib/staff.functions";

export type MemberSearch =
  | { state: "idle" }
  | { state: "loading"; q: string }
  | { state: "done"; q: string; members: Schemas["Member"][] }
  | { state: "failed"; q: string };

const RESULTS = 8;

export function useMemberSearch() {
  const organization = useOrganization();
  const [search, setSearch] = useState<MemberSearch>({ state: "idle" });
  const timer = useRef<number | undefined>(undefined);
  const requestId = useRef(0);

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    requestId.current += 1;
  }, []);

  const cleanupRef = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      return cancel;
    },
    [cancel],
  );

  const onQueryChange = useCallback(
    (raw: string) => {
      const q = raw.trim();
      if (!q) {
        cancel();
        setSearch({ state: "idle" });
        return;
      }
      window.clearTimeout(timer.current);
      const id = ++requestId.current;
      setSearch({ state: "loading", q });
      timer.current = window.setTimeout(async () => {
        try {
          const result = await listMembers({ data: { slug: organization.slug, q } });
          if (requestId.current !== id) return;
          setSearch(result.ok ? { state: "done", q, members: result.data.slice(0, RESULTS) } : { state: "failed", q });
        } catch {
          if (requestId.current === id) setSearch({ state: "failed", q });
        }
      }, 200);
    },
    [cancel, organization.slug],
  );

  return { search, onQueryChange, cleanupRef };
}
