import { useCallback, useRef, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";
import { listMembers } from "../../lib/staff.functions";

export type MemberSearch =
  | { state: "idle" }
  | { state: "loading"; q: string; members?: Schemas["Member"][] }
  | { state: "done"; q: string; members: Schemas["Member"][] }
  | { state: "failed"; q: string };

const DEBOUNCE_MS = 250;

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

  const run = useCallback(
    (q: string, delay: number) => {
      window.clearTimeout(timer.current);
      const id = ++requestId.current;
      // WHY: Keep the last results on screen while the next query loads, so the list does not flash.
      setSearch((previous) => ({ state: "loading", q, members: previous.state === "done" || previous.state === "loading" ? previous.members : undefined }));
      timer.current = window.setTimeout(async () => {
        try {
          const result = await listMembers({ data: { slug: organization.slug, q } });
          if (requestId.current !== id) return;
          setSearch(result.ok ? { state: "done", q, members: result.data } : { state: "failed", q });
        } catch {
          if (requestId.current === id) setSearch({ state: "failed", q });
        }
      }, delay);
    },
    [organization.slug],
  );

  const onQueryChange = useCallback((raw: string) => {
    const q = raw.trim();
    run(q, q ? DEBOUNCE_MS : 0);
  }, [run]);

  const showAll = useCallback(() => {
    if (search.state === "idle") run("", 0);
  }, [run, search.state]);

  return { search, onQueryChange, showAll, cleanupRef };
}
