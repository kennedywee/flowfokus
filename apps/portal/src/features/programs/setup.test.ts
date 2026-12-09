import { describe, expect, test } from "bun:test";
import { firstOpenStep, parseSetupStep, reachableStep, setupComplete, setupState } from "./setup";

const price = { available: true, archived_at: null };
const program = (overrides: Partial<{ occurrences: unknown[]; ticket: unknown; published: boolean }> = {}) =>
  ({ occurrences: [{ id: "s1" }], ticket: { product_id: "p", prices: [price] }, published: false, ...overrides }) as never;

describe("setup", () => {
  test("a new program starts at sessions", () => {
    const state = setupState(program({ occurrences: [], ticket: null }));
    expect(state).toEqual({ sessions: false, ticket: false, published: false });
    expect(firstOpenStep(state)).toBe("sessions");
  });

  test("the first open step is the next one missing", () => {
    expect(firstOpenStep(setupState(program({ ticket: null })))).toBe("ticket");
    expect(firstOpenStep(setupState(program()))).toBe("publish");
    expect(firstOpenStep(setupState(program({ published: true })))).toBeUndefined();
  });

  test("a ticket must be on sale to count", () => {
    expect(setupState(program({ ticket: { product_id: "p", prices: [{ available: false, archived_at: null }] } })).ticket).toBe(false);
  });

  test("setup is complete only when all three are done", () => {
    expect(setupComplete(setupState(program({ published: true })))).toBe(true);
    expect(setupComplete(setupState(program()))).toBe(false);
  });

  test("the step in the URL must be a known step", () => {
    expect(parseSetupStep("ticket")).toBe("ticket");
    expect(parseSetupStep("members")).toBeUndefined();
    expect(parseSetupStep(undefined)).toBeUndefined();
  });

  test("staff can reach a done step or the first open step, never a later one", () => {
    const fresh = setupState(program({ occurrences: [], ticket: null }));
    expect(reachableStep("publish", fresh)).toBe("sessions");
    expect(reachableStep("ticket", fresh)).toBe("sessions");
    expect(reachableStep(undefined, fresh)).toBe("sessions");
    const ticketed = setupState(program({ ticket: { product_id: "p", prices: [price] } }));
    expect(reachableStep("sessions", ticketed)).toBe("sessions");
    expect(reachableStep("ticket", ticketed)).toBe("ticket");
    expect(reachableStep("publish", ticketed)).toBe("publish");
    expect(reachableStep("ticket", setupState(program({ published: true })))).toBe("ticket");
  });
});
