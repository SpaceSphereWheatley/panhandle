import { useEffect, useState } from "react";
import { currentQtySwipe, subscribeQtySwipe } from "../lib/qtySwipe.js";

// Same shape as useStorageModuleEnabled.js: reacts to the Settings control so
// shopping rows pick up a change instantly, without a reload.
export function useQtySwipeMode() {
  const [mode, setMode] = useState(currentQtySwipe);
  useEffect(() => subscribeQtySwipe(setMode), []);
  return mode;
}
