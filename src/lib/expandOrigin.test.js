import { describe, it, expect, beforeEach } from "vitest";
import { recordExpandOrigin, peekExpandOrigin, originTransform, EXPAND_ORIGIN_MAX_AGE_MS } from "./expandOrigin.js";

function card(rect) {
  const el = document.createElement("div");
  el.setAttribute("data-expand-origin", "");
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, ...rect });
  const inner = document.createElement("span");
  el.appendChild(inner);
  return { el, inner };
}

describe("expandOrigin", () => {
  beforeEach(() => recordExpandOrigin(null));

  it("remembers the tapped card (via a child) and its rect", () => {
    const { el, inner } = card({ left: 10, top: 20, width: 100, height: 60 });
    recordExpandOrigin(inner, 1000);
    const o = peekExpandOrigin(1500);
    expect(o.el).toBe(el);
    expect(o.rect).toEqual({ left: 10, top: 20, width: 100, height: 60 });
  });

  it("peeking does not clear it (StrictMode renders twice)", () => {
    const { el } = card({ width: 100, height: 60 });
    recordExpandOrigin(el, 1000);
    expect(peekExpandOrigin(1100)).not.toBeNull();
    expect(peekExpandOrigin(1200)).not.toBeNull();
  });

  it("forgets it when too old, or when the next tap is elsewhere", () => {
    const { el } = card({ width: 100, height: 60 });
    recordExpandOrigin(el, 1000);
    expect(peekExpandOrigin(1000 + EXPAND_ORIGIN_MAX_AGE_MS + 1)).toBeNull();
    recordExpandOrigin(el, 1000);
    recordExpandOrigin(document.createElement("button"), 1100);
    expect(peekExpandOrigin(1200)).toBeNull();
  });

  it("ignores tiny elements", () => {
    const { el } = card({ width: 2, height: 2 });
    recordExpandOrigin(el, 1000);
    expect(peekExpandOrigin(1001)).toBeNull();
  });
});

describe("originTransform", () => {
  it("aligns centres and scales by width, clamped", () => {
    const t = originTransform({ left: 0, top: 100, width: 100, height: 50 }, { left: 0, top: 300, width: 400, height: 500 });
    expect(t.dx).toBe(50 - 200);
    expect(t.dy).toBe(125 - 550);
    expect(t.scale).toBe(0.25);
    expect(originTransform({ left: 0, top: 0, width: 1000, height: 10 }, { left: 0, top: 0, width: 400, height: 10 }).scale).toBe(0.95);
    expect(originTransform({ left: 0, top: 0, width: 10, height: 10 }, { left: 0, top: 0, width: 400, height: 10 }).scale).toBe(0.2);
  });
});
