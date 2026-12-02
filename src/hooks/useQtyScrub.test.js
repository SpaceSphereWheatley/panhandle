import { describe, it, expect } from "vitest";
import { scrubStep, scrubContinuous, clampQty, SCRUB_STEP_PX, SCRUB_REARM_PX, SCRUB_CONTINUOUS_PX } from "./useQtyScrub.js";

describe("scrubStep", () => {
  it("does nothing until the finger passes the step distance", () => {
    expect(scrubStep(2, -SCRUB_STEP_PX, false)).toEqual({ qty: 2, latched: false });
    expect(scrubStep(2, SCRUB_STEP_PX, false)).toEqual({ qty: 2, latched: false });
  });

  it("steps exactly one up for an upward swipe and one down for a downward one", () => {
    expect(scrubStep(2, -(SCRUB_STEP_PX + 1), false)).toEqual({ qty: 3, latched: true });
    expect(scrubStep(2, SCRUB_STEP_PX + 1, false)).toEqual({ qty: 1, latched: true });
  });

  it("never skips ahead however far the finger goes while latched", () => {
    expect(scrubStep(3, -300, true)).toEqual({ qty: 3, latched: true });
  });

  it("re-arms only once the finger returns near where it started", () => {
    expect(scrubStep(3, -(SCRUB_REARM_PX + 1), true).latched).toBe(true);
    expect(scrubStep(3, -(SCRUB_REARM_PX - 1), true)).toEqual({ qty: 3, latched: false });
  });

  it("clamps to 1..99", () => {
    expect(scrubStep(1, SCRUB_STEP_PX + 5, false).qty).toBe(1);
    expect(scrubStep(99, -(SCRUB_STEP_PX + 5), false).qty).toBe(99);
    expect(clampQty(0)).toBe(1);
    expect(clampQty(150)).toBe(99);
  });
});

describe("scrubContinuous", () => {
  it("follows the finger, one step per SCRUB_CONTINUOUS_PX, from where it armed", () => {
    expect(scrubContinuous(3, 0)).toBe(3);
    expect(scrubContinuous(3, -SCRUB_CONTINUOUS_PX)).toBe(4);
    expect(scrubContinuous(3, -SCRUB_CONTINUOUS_PX * 3)).toBe(6);
    expect(scrubContinuous(3, SCRUB_CONTINUOUS_PX)).toBe(2);
  });

  it("rounds to the nearest step, so the number changes halfway between two steps", () => {
    expect(scrubContinuous(3, -(SCRUB_CONTINUOUS_PX / 2 - 1))).toBe(3);
    expect(scrubContinuous(3, -(SCRUB_CONTINUOUS_PX / 2 + 1))).toBe(4);
  });

  it("returns to the starting value when the finger comes back", () => {
    expect(scrubContinuous(3, -SCRUB_CONTINUOUS_PX * 2)).toBe(5);
    expect(scrubContinuous(3, 0)).toBe(3);
  });

  it("clamps to 1..99", () => {
    expect(scrubContinuous(2, SCRUB_CONTINUOUS_PX * 10)).toBe(1);
    expect(scrubContinuous(98, -SCRUB_CONTINUOUS_PX * 10)).toBe(99);
  });
});
