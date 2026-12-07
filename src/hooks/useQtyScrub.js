import { useEffect, useRef, useState } from "react";
import { haptic } from "../lib/shoppingUtils.js";

// Hold-then-swipe to change an item's quantity, one step per swipe.
//
// Press and hold still for ARM_MS and the row "arms" (a haptic tick plus the
// bubble ItemCard renders from `scrub`). Then each vertical swipe past
// STEP_PX from where the finger came down changes the quantity by exactly one
// (up = +1, down = -1); to step again the finger has to come back within
// REARM_PX of that origin. A long drag therefore can never skip ahead.
//
// Why arm-by-holding rather than a plain vertical swipe: rows live in a
// vertically scrolling list, so an immediate vertical drag has to keep meaning
// "scroll". Moving before ARM_MS cancels the arm (the browser scrolls); once
// armed, a window-level non-passive `touchmove` listener stops the page
// scrolling under the gesture (React's own touchmove handlers are passive, so
// it can't be done from a prop). `useLongPress` still owns the 500ms "open the
// editor" hold: holding armed *without moving* for that long opens the editor,
// exactly as before, while any movement past its tolerance cancels it.
//
// A per-device setting (Settings → Appearance, src/lib/qtySwipe.js) can switch
// this off or make it continuous: the quantity then follows the finger, one
// step per SCRUB_CONTINUOUS_PX, instead of one step per swipe.
//
// The caller gets `onChange(nextQty)` only on release, and only if the value
// moved from where it started, so a scrub is one write, not one per step.
export const SCRUB_ARM_MS = 250;
export const SCRUB_SLOP_PX = 8;
export const SCRUB_STEP_PX = 28;
export const SCRUB_REARM_PX = 10;
// Continuous mode: how far the finger travels per step. Longer than the
// one-per-swipe threshold on purpose — it has to be easy to land on the number
// you want without overshooting.
export const SCRUB_CONTINUOUS_PX = 56;
export const QTY_MIN = 1;
export const QTY_MAX = 99;

export function clampQty(n) {
  return Math.max(QTY_MIN, Math.min(QTY_MAX, n));
}

// Pure step rule, split out so it can be unit tested without pointer events.
// `dy` is the finger's vertical offset from where it came down (negative = up),
// `latched` whether a step already fired and the finger hasn't returned yet.
// Returns { qty, latched }.
export function scrubStep(qty, dy, latched) {
  if (latched) return { qty, latched: Math.abs(dy) >= SCRUB_REARM_PX };
  if (Math.abs(dy) <= SCRUB_STEP_PX) return { qty, latched: false };
  return { qty: clampQty(qty + (dy < 0 ? 1 : -1)), latched: true };
}

// Continuous mode: the quantity tracks the finger. `startQty` is the value when
// the row armed and `dy` the vertical offset from where it came down (negative =
// up); returns the clamped quantity.
export function scrubContinuous(startQty, dy) {
  return clampQty(startQty + Math.round(-dy / SCRUB_CONTINUOUS_PX));
}

const blockTouchScroll = (e) => {
  if (e.cancelable) e.preventDefault();
};

// `mode` is "step" (one change per swipe) or "continuous" (see qtySwipe.js);
// whether the gesture exists at all is the caller's `enabled`.
export function useQtyScrub({ enabled, qty, onChange, mode = "step" }) {
  const [scrub, setScrub] = useState(null); // null, or { qty } while armed
  const timerRef = useRef(null);
  const stateRef = useRef({ armed: false, startX: 0, startY: 0, startQty: 0, qty: 0, latched: false });
  const suppressClickRef = useRef(false);
  // True from arming until the next pointerdown — lets ItemCard's horizontal
  // important-swipe know this gesture was a scrub even after release.
  const scrubbedRef = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  function clearTimer() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  // Armed-gesture safety net: the row's own pointerup/cancel can be lost (the
  // release lands on another element, a modal takes it, the row re-renders into
  // a new position), which would leave the scrub frame and the scroll block on
  // for good. While armed, the window hears the release as well.
  const windowEndRef = useRef(null);
  function removeWindowEnd() {
    if (!windowEndRef.current) return;
    window.removeEventListener("pointerup", windowEndRef.current);
    window.removeEventListener("pointercancel", windowEndRef.current);
    windowEndRef.current = null;
  }

  function disarm() {
    clearTimer();
    removeWindowEnd();
    window.removeEventListener("touchmove", blockTouchScroll);
    stateRef.current.armed = false;
    setScrub(null);
  }

  // Never leave the page's scrolling blocked if the row unmounts mid-gesture
  // (e.g. a poll tick removes it).
  useEffect(
    () => () => {
      clearTimeout(timerRef.current);
      window.removeEventListener("touchmove", blockTouchScroll);
      if (windowEndRef.current) {
        window.removeEventListener("pointerup", windowEndRef.current);
        window.removeEventListener("pointercancel", windowEndRef.current);
      }
    },
    []
  );

  function onPointerDown(e) {
    suppressClickRef.current = false;
    scrubbedRef.current = false;
    // Touch/pen only. A mouse has no implicit pointer capture, so a click held
    // past ARM_MS and released off the row would never end the scrub.
    if (!enabled || e.pointerType === "mouse") return;
    const s = stateRef.current;
    s.armed = false;
    s.startX = e.clientX;
    s.startY = e.clientY;
    s.startQty = qty;
    s.qty = qty;
    s.latched = false;
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      s.armed = true;
      suppressClickRef.current = true;
      scrubbedRef.current = true;
      window.addEventListener("touchmove", blockTouchScroll, { passive: false });
      removeWindowEnd();
      windowEndRef.current = (ev) => end(ev.type === "pointerup");
      window.addEventListener("pointerup", windowEndRef.current);
      window.addEventListener("pointercancel", windowEndRef.current);
      haptic();
      setScrub({ qty: s.qty });
    }, SCRUB_ARM_MS);
  }

  function onPointerMove(e) {
    const s = stateRef.current;
    const dy = e.clientY - s.startY;
    if (!s.armed) {
      // Moved before the hold completed: this is a scroll (or the important
      // swipe), not a scrub.
      if (timerRef.current && Math.hypot(e.clientX - s.startX, dy) > SCRUB_SLOP_PX) clearTimer();
      return;
    }
    let nextQty;
    if (mode === "continuous") {
      nextQty = scrubContinuous(s.startQty, dy);
    } else {
      const next = scrubStep(s.qty, dy, s.latched);
      s.latched = next.latched;
      nextQty = next.qty;
    }
    if (nextQty !== s.qty) {
      s.qty = nextQty;
      haptic();
      setScrub({ qty: nextQty });
    }
  }

  function end(commit) {
    const s = stateRef.current;
    const wasArmed = s.armed;
    disarm();
    if (commit && wasArmed && s.qty !== s.startQty) onChangeRef.current(s.qty);
  }

  function onPointerUp() {
    end(true);
  }

  function onPointerCancel() {
    end(false);
  }

  // Leaving the row only cancels a *pending* arm. A touch keeps its implicit
  // pointer capture while armed, so this is for the mouse case where the cursor
  // slides off before the hold completes.
  function onPointerLeave() {
    if (!stateRef.current.armed) clearTimer();
  }

  // Swallow the click the browser fires after an armed gesture, so releasing a
  // scrub doesn't also toggle the item bought.
  function onClickCapture(e) {
    if (suppressClickRef.current) {
      e.stopPropagation();
      e.preventDefault();
      suppressClickRef.current = false;
    }
  }

  function onContextMenu(e) {
    // Android fires a context menu on a long press; not while scrubbing.
    if (stateRef.current.armed) e.preventDefault();
  }

  // Drops an armed scrub without saving. ItemCard calls this when the 500ms
  // long-press opens the editor: the modal then swallows the pointerup, so
  // without it the scrub (its accent frame and the page scroll block) never ends.
  function cancel() {
    end(false);
  }

  return {
    scrub,
    scrubbedRef,
    cancel,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave, onClickCapture, onContextMenu },
  };
}
