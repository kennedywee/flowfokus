import { expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import type { Result } from "../../lib/result";
import { createShaper } from "./shaper";

const at = (revision: number): Result<Schemas["Shape"]> => ({ ok: true, data: { revision } as Schemas["Shape"] });
const refused: Result<Schemas["Shape"]> = { ok: false, error: { status: 409, code: "version_conflict", message: "Changed" } };

function shaperWith() {
  const seen = { refreshes: 0, revisions: [] as (number | null)[] };
  const shaper = createShaper({
    refresh: async () => {
      seen.refreshes += 1;
    },
  });
  const send = (answer: Result<Schemas["Shape"]>) => async (revision: number | null) => {
    seen.revisions.push(revision);
    return answer;
  };
  return { shaper, seen, send };
}

test("sends quick changes one at a time, each with the revision of the one before, and refreshes once", async () => {
  const { shaper, seen, send } = shaperWith();
  await Promise.all([shaper.run(null, send(at(1))), shaper.run(null, send(at(2))), shaper.run(null, send(at(3)))]);
  expect(seen).toEqual({ refreshes: 1, revisions: [null, 1, 2] });
});

test("shows the new sidebar at once, until the refresh brings the saved one", async () => {
  const { shaper, send } = shaperWith();
  const groups = [{ items: [{ page: "sales" as const }] }];
  const done = shaper.run(4, send(at(5)), { groups });
  expect(shaper.snapshot()).toEqual({ shown: { groups }, waiting: 1 });
  await done;
  expect(shaper.snapshot()).toEqual({ shown: {}, waiting: 0 });
});

test("a refused or lost change takes the new sidebar back, and the next change still goes", async () => {
  const { shaper, seen, send } = shaperWith();
  expect((await shaper.run(4, send(refused), { groups: [] })).ok).toBe(false);
  expect((await shaper.run(4, () => Promise.reject(new Error("offline")))).ok).toBe(false);
  expect(shaper.snapshot().shown).toEqual({});
  await shaper.run(6, send(at(7)));
  expect(seen.revisions).toEqual([4, 6]);
});
