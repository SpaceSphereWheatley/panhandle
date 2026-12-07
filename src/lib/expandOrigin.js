// "Expand the same element": remembers which tappable card (an element marked
// `data-expand-origin`) the last pointer-down landed on, so the next Sheet to
// open can grow out of that card's position and shrink back into it on close,
// instead of appearing from nowhere. The rect is taken at pointer-down, since
// a long-press opens the editor 500ms+ later and the card hasn't moved.
//
// `peekExpandOrigin` doesn't clear anything: React StrictMode renders twice,
// so a consuming read would hand the origin to a render that's then thrown
// away. Staleness is handled instead by (a) every pointer-down resetting it
// (a tap on anything else clears it) and (b) a max age.

export const EXPAND_ORIGIN_MAX_AGE_MS = 2500;

let last = null;

export function recordExpandOrigin(target, now = Date.now()) {
  const el = target && typeof target.closest === "function" ? target.closest("[data-expand-origin]") : null;
  if (!el) {
    last = null;
    return;
  }
  const r = el.getBoundingClientRect();
  last = { el, rect: { left: r.left, top: r.top, width: r.width, height: r.height }, at: now };
}

export function peekExpandOrigin(now = Date.now()) {
  if (!last || now - last.at > EXPAND_ORIGIN_MAX_AGE_MS) return null;
  if (last.rect.width < 8 || last.rect.height < 8) return null;
  return last;
}

// Transform that maps the final (resting) box onto the origin box: both
// centres aligned, uniform scale from the narrower of the two widths so the
// content never stretches. Pure so it can be unit-tested without a DOM.
export function originTransform(originRect, targetRect) {
  const ocx = originRect.left + originRect.width / 2;
  const ocy = originRect.top + originRect.height / 2;
  const tcx = targetRect.left + targetRect.width / 2;
  const tcy = targetRect.top + targetRect.height / 2;
  const raw = originRect.width / Math.max(targetRect.width, 1);
  const scale = Math.min(0.95, Math.max(0.2, raw));
  return { dx: ocx - tcx, dy: ocy - tcy, scale };
}

if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (e) => recordExpandOrigin(e.target), true);
}
