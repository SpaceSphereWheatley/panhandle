import { describe, it, expect, beforeEach, vi } from "vitest";
import { currentQtySwipe, setQtySwipe, subscribeQtySwipe, DEFAULT_QTY_SWIPE, QTY_SWIPE_MODES } from "./qtySwipe.js";

describe("qtySwipe", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to one-step-per-swipe, which is how the gesture first shipped", () => {
    expect(DEFAULT_QTY_SWIPE).toBe("step");
    expect(currentQtySwipe()).toBe("step");
  });

  it("round-trips every mode", () => {
    for (const mode of QTY_SWIPE_MODES) {
      setQtySwipe(mode);
      expect(currentQtySwipe()).toBe(mode);
    }
  });

  it("falls back to the default for a stored value it doesn't recognise", () => {
    localStorage.setItem("ph_qty_swipe", "sideways");
    expect(currentQtySwipe()).toBe("step");
  });

  it("ignores an invalid mode instead of storing it", () => {
    setQtySwipe("continuous");
    setQtySwipe("nonsense");
    expect(currentQtySwipe()).toBe("continuous");
  });

  it("notifies subscribers of a change, and stops after unsubscribing", () => {
    const cb = vi.fn();
    const off = subscribeQtySwipe(cb);
    setQtySwipe("off");
    expect(cb).toHaveBeenCalledWith("off");
    off();
    setQtySwipe("step");
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
