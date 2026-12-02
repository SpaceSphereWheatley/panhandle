// How (or whether) the hold-then-swipe quantity gesture on a shopping row
// works — a personal, per-device choice (Settings → Appearance), same
// localStorage + CustomEvent + subscribe shape as storageModule.js:
//   "step"       one swipe = exactly one step (the default, and how it first shipped)
//   "continuous" the quantity follows your finger, one step per STEP distance
//   "off"        no quantity gesture at all (a long-press still opens the editor)
// See useQtyScrub.js for the gesture itself.
const KEY = "ph_qty_swipe";
const EVENT = "ph:qty-swipe-change";

export const QTY_SWIPE_MODES = ["step", "continuous", "off"];
export const DEFAULT_QTY_SWIPE = "step";

export function currentQtySwipe() {
  const stored = localStorage.getItem(KEY);
  return QTY_SWIPE_MODES.includes(stored) ? stored : DEFAULT_QTY_SWIPE;
}

export function setQtySwipe(mode) {
  if (!QTY_SWIPE_MODES.includes(mode)) return;
  localStorage.setItem(KEY, mode);
  window.dispatchEvent(new CustomEvent(EVENT, { detail: mode }));
}

export function subscribeQtySwipe(cb) {
  const handler = (e) => cb(e.detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
