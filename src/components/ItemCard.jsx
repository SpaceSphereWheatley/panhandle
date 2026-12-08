import { useRef } from "react";
import { motion, useMotionValue, useTransform, animate } from "framer-motion";
import { ItemIcon } from "./ItemIcon.jsx";
import { cardComponent } from "../design-system/index.js";
import { cap, parseSqliteDatetime, haptic } from "../lib/shoppingUtils.js";
import { useLongPress } from "../hooks/useLongPress.js";
import { useQtyScrub } from "../hooks/useQtyScrub.js";
import { useQtySwipeMode } from "../hooks/useQtySwipeMode.js";
import { useMotionConfig } from "../hooks/useMotionConfig.js";
import { useDesignIntensity } from "../hooks/useDesignIntensity.js";
import { useIsDesktop } from "../hooks/useIsDesktop.js";
import { useLanguage, useTranslation } from "../context/LanguageContext.jsx";
import { translateItemName } from "../lib/i18n/itemNames.js";

const MotionDiv = motion.div;

// Choreographed stagger, expressive intensity only — cards ripple in instead
// of moving in lockstep. Capped so a long list doesn't produce a multi-second
// sweep; step kept small to stay "restrained" per motion.css's own framing.
const STAGGER_STEP_S = 0.024;
const STAGGER_CAP = 10;

// How long a "Recently bought" row's synced fade-out takes when a newer
// arrival pushes it past BOUGHT_CAP (see ShoppingListTab's `evicting` prop
// and its own EVICT_MS, kept in lockstep with this for the non-animated
// fallback path).
const EVICT_ANIM_S = 0.22;

// Swipe-right-to-mark-important thresholds (list-view values — grid view
// scales these down since its tiles are much narrower, see isGrid below).
const SWIPE_COMMIT_PX = 72;
const SWIPE_VELOCITY = 500;
const SWIPE_MAX_PX = 96;
const STAR_PATH = "M12 2.5l2.9 6.2 6.6.8-4.9 4.5 1.3 6.6-5.9-3.3-5.9 3.3 1.3-6.6-4.9-4.5 6.6-.8z";

// Single card for both the list row and grid tile — `viewMode` picks the
// layout. Deliberately the SAME component (not two components swapped by the
// caller) so Framer's `layout` FLIP-animates the shell across the grid/list
// toggle instead of React unmounting/remounting a fresh node on every switch.
// `clusterOn`/`clusterBg`/`clusterBadge` — the aisle-cluster accent colors.
// `clusterBg` is the pale per-aisle card backdrop; `clusterOn` is the
// readable text color on top of it (used for the qty label below — both
// correctly invert per theme, see categoryClusters.js). `clusterBadge` is a
// third, deliberately theme-invariant color for the icon badge's backdrop:
// the hand-drawn item icons are hardcoded white-stroke SVGs, not currentColor
// (see itemIcons.js), so that backdrop must always stay dark/saturated
// rather than following `clusterOn`'s per-theme flip — see clusters.css's
// --cluster-*-badge tokens.
export function ItemCard({ item, resolving, evicting, onToggle, onToggleImportant, onSetQty, onEdit, onResolved, onEvicted, clusterOn, clusterBg, clusterBadge, viewMode = "list", index = 0, staleItemDays }) {
  const isGrid = viewMode === "grid";
  const { lang } = useLanguage();
  const t = useTranslation();
  const displayName = cap(translateItemName(item.name, lang));
  // Discreet "been on the list a while" marker — purely visual, computed from
  // added_at (see /notification-settings' stale_item_days, NotificationsSubpage.jsx),
  // never shown once the item's bought.
  const isStale =
    !item.bought &&
    !!staleItemDays &&
    Date.now() - parseSqliteDatetime(item.added_at).getTime() > staleItemDays * 24 * 60 * 60 * 1000;
  const cancelScrubRef = useRef(null);
  const longPress = useLongPress(() => {
    cancelScrubRef.current?.();
    onEdit(item.id);
  });
  const { shouldAnimate, transition } = useMotionConfig();
  const intensity = useDesignIntensity();
  const isDesktop = useIsDesktop();
  // Hold-then-swipe to change quantity (see useQtyScrub). Touch affordance like
  // the important-swipe: off on desktop, and only for rows the caller passes
  // `onSetQty` to (unbought rows — "Recently bought" doesn't), and the per-device
  // Appearance setting can turn it off or make it continuous.
  const qtySwipeMode = useQtySwipeMode();
  const { scrub, scrubbedRef, cancel: cancelScrub, handlers: scrubHandlers } = useQtyScrub({
    enabled: !!onSetQty && !item.bought && !isDesktop && qtySwipeMode !== "off",
    mode: qtySwipeMode,
    qty: item.qty || 1,
    onChange: (q) => onSetQty(item.id, q),
  });
  cancelScrubRef.current = cancelScrub;
  // Both hooks listen on the same pointer events; run both rather than let the
  // later spread clobber the earlier one.
  const gestureHandlers = {};
  for (const key of new Set([...Object.keys(longPress), ...Object.keys(scrubHandlers)])) {
    gestureHandlers[key] = (e) => {
      longPress[key]?.(e);
      scrubHandlers[key]?.(e);
    };
  }
  const shownQty = scrub ? scrub.qty : item.qty;
  const CardComponent = cardComponent(shouldAnimate);
  const ContentWrapper = shouldAnimate ? MotionDiv : "div";

  // Grid tiles are much narrower than list rows (ShoppingListTab's gridStyle
  // can go under 140px per tile on narrow screens with 3 columns), so a flat
  // 72px commit distance would consume most of a tile's width — scale it
  // down there. Velocity threshold stays the same in both: a fast flick
  // reads the same regardless of tile width.
  const swipeCommitPx = isGrid ? 40 : SWIPE_COMMIT_PX;
  const swipeMaxPx = isGrid ? 56 : SWIPE_MAX_PX;
  const x = useMotionValue(0);
  const swipeBackdropOpacity = useTransform(x, [0, swipeCommitPx], [0, 1]);
  // Distinguishes a genuine swipe from a tap-with-negligible-movement, same
  // pattern as MealsTab's week-pager swipe (see its onDrag comment): the
  // browser's native click on release fires before Framer calls onDragEnd,
  // so the suppress flag has to be set in onDrag, not onDragEnd.
  const dragActiveRef = useRef(false);
  const swipeSuppressRef = useRef(false);

  function onSwipeDragStart() {
    dragActiveRef.current = false;
  }
  function onSwipeDrag(_e, info) {
    if (Math.abs(info.offset.x) > 5) {
      dragActiveRef.current = true;
      swipeSuppressRef.current = true;
    }
  }
  function onSwipeDragEnd(_e, info) {
    if (dragActiveRef.current) {
      // Cleared a tick later so the click that follows this release (if
      // any) still sees it as suppressed.
      setTimeout(() => { swipeSuppressRef.current = false; }, 0);
    }
    // A hold-then-swipe quantity scrub is vertical; any sideways drift during
    // it must not also count as the important swipe.
    const committed = !scrubbedRef.current && (info.offset.x > swipeCommitPx || info.velocity.x > SWIPE_VELOCITY);
    if (committed) {
      haptic();
      onToggleImportant(item.id);
    }
    animate(x, 0, transition); // always spring back — never a persistent "open" state
  }

  const staggerDelay = shouldAnimate && intensity === "expressive" ? Math.min(index, STAGGER_CAP) * STAGGER_STEP_S : 0;
  const layoutTransition = { ...transition, delay: staggerDelay };

  // `layout` is always on (never conditionally toggled per render) — Framer's
  // exit/projection tracking for a card gets permanently stuck (frozen in
  // place, blocking reflow of the rest of the list) if `layout` is flipped
  // off and back on for a card during its resolve/exit lifecycle, which
  // happened here whenever this card's pane was hidden (`display: none` in
  // AppShell) and shown again mid-animation. ShoppingListTab.jsx forces a
  // clean remount of the whole list on reactivation instead (`renderGeneration`
  // key), which is what actually avoids Framer measuring a stale zero-size
  // rect while hidden — a fresh AnimatePresence instance has no prior layout
  // to FLIP from, so items just reappear already in their settled position.
  //
  // `resolving`'s "pop, then settle dimmed" is driven here (not a parallel
  // CSS `animation`) so a single engine owns transform/opacity on this node —
  // mixing a native CSS animation with Framer's motion values on the same
  // element is an unstable combination.
  //
  // ShoppingListTab holds a checked-off item in place (via `resolving`) until
  // it's told to let go. Rather than that caller guessing how long this pop
  // animation takes, onAnimationComplete reports the real finish back to it —
  // the `resolving` check guards against firing for the plain enter/settle
  // animation too, since that one shares this same callback.
  //
  // `evicting` is the mirror case at the other end of "Recently bought": a
  // row that's just been pushed past BOUGHT_CAP by a newer arrival. Rather
  // than letting AnimatePresence's default `exit` fire only once the caller
  // has already dropped it from the array (which is what let the section
  // balloon to one extra row for the length of that exit), the caller keeps
  // it in the array for one more beat, flagged `evicting`, so this fade plays
  // via `animate` — in sync with the new arrival's own enter — instead of a
  // lingering `exit`. onAnimationComplete reports that finish back too, same
  // shape as `resolving`/onResolved.
  const motionProps = shouldAnimate
    ? {
        layout: true,
        transition: { ...transition, layout: layoutTransition },
        initial: { opacity: 0, y: 8 },
        animate: resolving
          ? { opacity: 0.55, scale: [1, 1.05, 1], y: 0, transition: { duration: 0.3, ease: "easeOut" } }
          : evicting
            ? { opacity: 0, scale: 0.92, y: 10, transition: { duration: EVICT_ANIM_S, ease: "easeIn" } }
            : { opacity: 1, scale: 1, y: 0 },
        exit: { opacity: 0, scale: 0.9 },
        onAnimationComplete: () => {
          if (resolving) onResolved?.(item.id);
          else if (evicting) onEvicted?.(item.id);
        },
      }
    : {};
  // The icon badge and text block track their own position/size within the
  // shell (moving left→top, resizing 40→48px) instead of just riding along
  // with the shell's own FLIP — Framer's nested `layout` also auto-corrects
  // for the shell's scale so text never stretches through the transition.
  const contentMotionProps = shouldAnimate ? { layout: true, transition: layoutTransition } : {};

  // Flex layout for the icon badge + text block — used to live directly on
  // CardComponent; now lives one level down on the content layer instead,
  // so a sibling backdrop layer (below) can sit behind it and be revealed by
  // the swipe-right gesture. CardComponent's own padding is untouched, so
  // this still sits inside the same padded box as before.
  const contentLayerStyle = {
    position: "relative",
    zIndex: 1,
    display: "flex",
    flexDirection: isGrid ? "column" : "row",
    alignItems: "center",
    justifyContent: isGrid ? "flex-start" : undefined,
    textAlign: isGrid ? "center" : undefined,
    gap: isGrid ? 4 : 12,
  };

  const contentChildren = (
    <>
      <ContentWrapper
        {...contentMotionProps}
        className={isGrid ? "grid-badge" : "item-badge"}
        style={{
          position: "relative",
          width: isGrid ? 48 : 40,
          height: isGrid ? 48 : 40,
          borderRadius: "var(--radius-pill)",
          background: clusterBadge || clusterOn || "var(--accent-secondary)",
          color: "var(--icon-badge-on)",
          fontWeight: "var(--weight-semibold)",
          fontSize: isGrid ? 20 : 16,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <ItemIcon name={item.name} />
        {onToggleImportant ? (
          <span
            role="button"
            tabIndex={0}
            aria-pressed={!!item.important}
            aria-label={item.important ? t("itemCard.unmarkImportant") : t("itemCard.markImportant")}
            title={item.important ? t("itemCard.unmarkImportant") : t("itemCard.markImportant")}
            onClick={(e) => {
              e.stopPropagation();
              onToggleImportant(item.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onToggleImportant(item.id);
              }
            }}
            style={{
              position: "absolute",
              top: -4,
              left: -4,
              width: 18,
              height: 18,
              borderRadius: "50%",
              // Only important items get a visible marker — that's what makes
              // it readable at a glance. Non-important items keep this same
              // hit area (invisible, no background/border) so a tap here
              // still marks the item important instead of needing a separate
              // affordance.
              background: item.important ? "var(--surface-sunken)" : "transparent",
              border: item.important ? "1.5px solid var(--surface-card)" : "none",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              touchAction: "manipulation",
            }}
          >
            {item.important ? (
              <svg
                viewBox="0 0 24 24"
                width="11"
                height="11"
                fill="var(--accent-tertiary)"
                stroke="var(--accent-tertiary)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.5 1.3 6.6-5.9-3.3-5.9 3.3 1.3-6.6-4.9-4.5 6.6-.8z" />
              </svg>
            ) : null}
          </span>
        ) : null}
        {isStale ? (
          <span
            title={t("itemCard.staleTooltip", { days: staleItemDays })}
            style={{
              position: "absolute",
              top: -4,
              right: -4,
              width: 16,
              height: 16,
              borderRadius: "50%",
              background: "var(--surface-sunken)",
              border: "1.5px solid var(--surface-card)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="var(--text-tertiary)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
          </span>
        ) : null}
      </ContentWrapper>
      <ContentWrapper
        {...contentMotionProps}
        style={{
          minWidth: 0,
          flex: isGrid ? undefined : 1,
          display: isGrid ? "flex" : undefined,
          flexDirection: isGrid ? "column" : undefined,
          justifyContent: isGrid ? "center" : undefined,
          gap: isGrid ? 2 : undefined,
          width: isGrid ? "100%" : undefined,
        }}
      >
        <div
          style={{
            fontFamily: "var(--font-sans)",
            fontSize: isGrid ? "var(--text-xs)" : "var(--text-sm)",
            fontWeight: "var(--weight-medium)",
            lineHeight: isGrid ? 1.2 : undefined,
            width: isGrid ? "100%" : undefined,
            color: "var(--text-primary)",
            textDecoration: item.bought ? "line-through" : "none",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: isGrid ? undefined : "nowrap",
            display: isGrid ? "-webkit-box" : undefined,
            WebkitBoxOrient: isGrid ? "vertical" : undefined,
            WebkitLineClamp: isGrid ? 2 : undefined,
          }}
        >
          {displayName}
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: isGrid ? "center" : undefined,
            gap: isGrid ? 5 : 6,
            overflow: "hidden",
            textOverflow: isGrid ? undefined : "ellipsis",
            whiteSpace: "nowrap",
            maxWidth: isGrid ? "100%" : undefined,
            minHeight: 16,
          }}
        >
          {shownQty > 1 && !scrub ? (
            <span
              style={{
                fontFamily: "var(--font-sans)",
                fontSize: isGrid ? "var(--text-2xs)" : "var(--text-xs)",
                fontWeight: "var(--weight-display-max)",
                color: clusterOn || "var(--accent-primary)",
                flexShrink: 0,
              }}
            >
              {isGrid ? "x" : "×"}{shownQty}
            </span>
          ) : null}
          {item.notes ? (
            <span
              style={{
                fontFamily: "var(--font-sans)",
                fontSize: isGrid ? "var(--text-2xs)" : "var(--text-xs)",
                color: "var(--text-secondary)",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {item.notes}
            </span>
          ) : null}
        </div>
      </ContentWrapper>
    </>
  );

  return (
    <CardComponent
      padding={isGrid ? "none" : "sm"}
      role="button"
      tabIndex={0}
      data-expand-origin=""
      aria-label={`${displayName}${item.important ? t("itemCard.importantSuffix") : ""}${item.bought ? t("itemCard.boughtSuffix") : ""}`}
      onClick={() => {
        if (swipeSuppressRef.current) return;
        onToggle(item.id);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggle(item.id);
        }
      }}
      {...gestureHandlers}
      {...motionProps}
      style={{
        position: "relative",
        overflow: "hidden",
        background: clusterBg || "var(--surface-card)",
        opacity: item.bought ? 0.55 : 1,
        transition: "opacity var(--duration-fast) var(--ease-out)",
        touchAction: "manipulation",
        userSelect: "none",
        ...(isGrid ? { padding: "16px 10px" } : null),
        ...(resolving || evicting ? { pointerEvents: "none" } : null),
        WebkitTouchCallout: "none",
      }}
    >
      {scrub ? (
        // The "armed" frame is its own element, not a boxShadow on the card
        // itself: the card is a Framer Motion node with `layout`, which keeps a
        // style key's last value when the key later disappears from `style`, so
        // a boxShadow set while scrubbing never went away (it stayed on every
        // item that had been held). An overlay simply unmounts.
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "inherit",
            boxShadow: "inset 0 0 0 2px var(--accent-primary)",
            pointerEvents: "none",
            zIndex: 2,
          }}
        />
      ) : null}
      {scrub ? (
        // Live quantity bubble while a hold-then-swipe is in progress. Purely
        // visual (aria-hidden, pointer-events none) — the keyboard/screen-reader
        // route to the same change is the item editor.
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            zIndex: 2,
            top: isGrid ? 6 : "50%",
            right: isGrid ? 6 : 12,
            transform: isGrid ? undefined : "translateY(-50%)",
            display: "flex",
            alignItems: "center",
            gap: 4,
            padding: "4px 12px",
            borderRadius: "var(--radius-pill)",
            background: "var(--accent-primary)",
            color: "var(--text-on-accent)",
            fontFamily: "var(--font-sans)",
            fontSize: isGrid ? "var(--text-sm)" : "var(--text-lg)",
            fontWeight: "var(--weight-display-max)",
            pointerEvents: "none",
          }}
        >
          <span style={{ fontSize: "0.6em", opacity: 0.8 }}>▲▼</span>×{scrub.qty}
        </div>
      ) : null}
      {shouldAnimate && onToggleImportant ? (
        // Swipe-right reveal — a full-bleed backdrop (its `inset:0` fills
        // CardComponent's padding box regardless of CardComponent's own
        // padding, per CSS's containing-block rules) that fades in as the
        // content layer above it slides right, mirroring the same star used
        // by the corner badge. Always rendered when shouldAnimate (list AND
        // grid) — only "classic"/reduced-motion users skip it, since they
        // still have the corner badge as an unconditional fallback. Gated on
        // onToggleImportant same as that badge — e.g. "Recently bought" rows
        // don't get it, since a bought item's important flag is always 0
        // (see ShoppingListTab's toggleItem) and there'd be nothing to swipe
        // toward.
        <motion.div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: isGrid ? "center" : "flex-start",
            paddingLeft: isGrid ? 0 : 20,
            background: "var(--accent-tertiary-subtle)",
            opacity: swipeBackdropOpacity,
          }}
        >
          <svg
            viewBox="0 0 24 24"
            width={isGrid ? 18 : 20}
            height={isGrid ? 18 : 20}
            fill="var(--accent-tertiary)"
            stroke="var(--accent-tertiary)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={STAR_PATH} />
          </svg>
        </motion.div>
      ) : null}
      {shouldAnimate && onToggleImportant ? (
        // Swipe-to-mark-important is a touch affordance, same reasoning as
        // MealsTab's week-pager (TODO #150) — disabled on desktop, where the
        // always-present star badge (above) is the non-gesture route
        // already, rather than left mouse-draggable with no other
        // `useIsDesktop()` gate in this file.
        <motion.div
          style={{ ...contentLayerStyle, x, touchAction: "pan-y" }}
          drag={isDesktop ? false : "x"}
          dragConstraints={{ left: 0, right: swipeMaxPx }}
          dragElastic={{ left: 0, right: 0.35 }}
          dragMomentum={false}
          onDragStart={onSwipeDragStart}
          onDrag={onSwipeDrag}
          onDragEnd={onSwipeDragEnd}
        >
          {contentChildren}
        </motion.div>
      ) : (
        <div style={contentLayerStyle}>{contentChildren}</div>
      )}
    </CardComponent>
  );
}
