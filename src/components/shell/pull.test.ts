import { describe, expect, it } from "vitest";
import { PULL_MAX, PULL_TRIGGER, resistPull } from "./pull";

describe("resistPull", () => {
  it("ignores upward travel, halves downward travel and caps it", () => {
    expect(resistPull(-40)).toBe(0);
    expect(resistPull(0)).toBe(0);
    expect(resistPull(100)).toBe(50);
    expect(resistPull(PULL_TRIGGER * 2)).toBeGreaterThanOrEqual(PULL_TRIGGER);
    expect(resistPull(1000)).toBe(PULL_MAX);
  });
});
