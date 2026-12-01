import { describe, it, expect } from "vitest";
import { scrubStep, clampQty, SCRUB_STEP_PX, SCRUB_REARM_PX } from "./useQtyScrub.js";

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
