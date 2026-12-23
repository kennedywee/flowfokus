import { expect, test } from "bun:test";
import { formatValue } from "./format";

test("shows each kind of value as text", () => {
  const date = (iso: string) => `on ${iso}`;
  expect(formatValue("2027-03-31", "date", date)).toBe("on 2027-03-31");
  expect(formatValue(undefined, "date", date)).toBe("—");
  expect(formatValue(undefined, "checkbox", date)).toBe("No");
  expect(formatValue(true, "checkbox", date)).toBe("Yes");
  expect(formatValue(["Blue", "Red"], "choices", date)).toBe("Blue, Red");
  expect(formatValue(0, "number", date)).toBe("0");
});
