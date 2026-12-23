import { expect, test } from "bun:test";
import { moveUp } from "./MoveUp";

test("moves one item up and leaves the rest in place", () => {
  expect(moveUp(["a", "b", "c"], 2)).toEqual(["a", "c", "b"]);
  expect(moveUp(["a", "b"], 0)).toEqual(["a", "b"]);
  expect(moveUp(["a", "b"], 5)).toEqual(["a", "b"]);
});
