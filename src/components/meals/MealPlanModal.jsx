import { useEffect, useRef, useState } from "react";
import { Modal } from "../Modal.jsx";
import { Button } from "../../design-system/components/forms/Button.jsx";
import { Input } from "../../design-system/components/forms/Input.jsx";
import { IconButton } from "../../design-system/components/forms/IconButton.jsx";
import { LoadingState } from "../../design-system/components/data-display/Spinner.jsx";
import { TokenInput } from "./TokenInput.jsx";
import { api } from "../../lib/api.js";
import { parseIngredients, dayOfWeekMonFirst, findMealByName, mealNameMatches, openRecipe } from "../../lib/mealUtils.js";
import { useOutsideClick } from "../../hooks/useOutsideClick.js";
import { useListUsers } from "../../context/ListUsersContext.jsx";
import { useRecurring } from "../../context/RecurringContext.jsx";
import { useToast } from "../../context/ToastContext.jsx";
import { useConfirm } from "../../context/ConfirmContext.jsx";
import { useLanguage, useTranslation } from "../../context/LanguageContext.jsx";
import { dateLocale } from "../../lib/i18n/dateLocale.js";

// Plans/edits a single day: meal name (with a dropdown of known meals),
// ingredients, and a responsible person (list member, or free-text "Other").
export function MealPlanModal({ iso, onClose, onSavePlan, onDeletePlanDay, onOpenIngredientPicker }) {
  const { people, nameFor } = useListUsers();
  const { schedule, ensureLoaded } = useRecurring();
  const toast = useToast();
  const confirm = useConfirm();
  const t = useTranslation();
  const { lang } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [mealCatalogue, setMealCatalogue] = useState([]);
  const [itemNames, setItemNames] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [current, setCurrent] = useState({});
  const [mealName, setMealName] = useState("");
  const [ingredients, setIngredients] = useState([]);
  // Lives on meal_catalogue like `ingredients`, so it follows the meal: picking
  // a known meal fills it in, and editing it here re-saves it for every day
  // that meal is planned on.
  const [recipeUrl, setRecipeUrl] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const [respSelect, setRespSelect] = useState("");
  const [respOther, setRespOther] = useState("");
  // Guards against a double-tap double-submit on a slow connection, same
  // pattern as BoxEditModal.jsx's saving/deleting. savePlan/deletePlanDay
  // delegate the actual write to MealsTab (onSavePlan/onDeletePlanDay) and
  // used to close the instant they were called, with no window to guard —
  // now they await that promise (MealsTab's own handlers already catch their
  // errors and never reject) before closing, so a second tap while the first
  // is still in flight has a busy flag to check.
  const [saving, setSaving] = useState(false);
  const [deletingDay, setDeletingDay] = useState(false);
  const [addingIngredients, setAddingIngredients] = useState(false);
  const busy = saving || deletingDay || addingIngredients;
  const fieldRef = useRef(null);
  // savePlan/deletePlanDay/the load-failure effect below all need to trigger
  // Sheet's dismissal animation, but they're defined outside <Modal>'s
  // render-prop closure (one of them runs from an effect, before the
  // "loaded" JSX below even renders) — so requestClose is captured here on
  // every render instead, via each of the two <Modal> bodies below.
  const requestCloseRef = useRef(() => onClose());

  useEffect(() => {
    (async () => {
      await ensureLoaded();
      let meals, plan, sugg, items;
      try {
        [meals, plan, sugg, items] = await Promise.all([
          api("/meals"),
          api(`/plan?from=${iso}&to=${iso}`),
          api("/meals/suggestions").catch(() => []),
          api("/catalogue").catch(() => []),
        ]);
      } catch {
        toast(t("meals.toast.loadFailed"), { error: true });
        requestCloseRef.current();
        return;
      }
      setMealCatalogue(meals);
      setItemNames(items.map((it) => it.name));
      setSuggestions(sugg);
      const cur = plan[0] || {};
      setCurrent(cur);
      setMealName(cur.meal_name || "");
      setIngredients(parseIngredients(cur.ingredients));
      setRecipeUrl(cur.recipe_url || "");
      const dow = dayOfWeekMonFirst(iso);
      const def = !cur.responsible ? schedule[dow] || "" : "";
      const resp = cur.responsible || "";
      const knownPeople = people;
      const isOther = resp && !knownPeople.includes(resp);
      setRespSelect(isOther ? "__other__" : resp || (def ? def : ""));
      setRespOther(isOther ? resp : "");
      setLoading(false);
    })();
  }, [iso]);

  useOutsideClick(fieldRef, () => setShowDropdown(false));

  function onMealNameChange(v) {
    setMealName(v);
    const match = findMealByName(mealCatalogue, v);
    if (match) {
      setIngredients(parseIngredients(match.ingredients));
      setRecipeUrl(match.recipe_url || "");
    }
    setShowDropdown(true);
  }

  function pickMeal(m) {
    setMealName(m.name);
    setIngredients(parseIngredients(m.ingredients));
    setRecipeUrl(m.recipe_url || "");
    setShowDropdown(false);
  }

  function getResp() {
    // "Other" here is a *stored* value (meal_plan.responsible), not display
    // text — it's written to the DB and read back by every other device
    // regardless of that device's language, so it stays canonical. Only the
    // picker's own option label above is translated.
    if (respSelect === "__other__") return respOther.trim() || "Other";
    return respSelect;
  }

  async function savePlan() {
    const name = mealName.trim();
    const responsible = getResp();
    if (!name && !responsible) {
      requestCloseRef.current();
      return;
    }
    setSaving(true);
    await onSavePlan(iso, { meal_name: name || null, responsible, ingredients, recipe_url: recipeUrl.trim() });
    requestCloseRef.current();
  }

  async function deletePlanDay() {
    if (
      !(await confirm(t("meals.confirm.deleteDay.body"), {
        title: t("meals.confirm.deleteDay.title"),
        confirmLabel: t("meals.confirm.deleteDay.confirmLabel"),
      }))
    )
      return;
    setDeletingDay(true);
    await onDeletePlanDay(iso);
    requestCloseRef.current();
  }

  // Persist the meal first so typed ingredients are remembered, then swap to
  // the ingredient picker. This swaps <MealPlanModal> straight for
  // <IngredientPickerModal> (MealsTab's single `modal` state), same as
  // MealCatalogueBrowseModal's row-click-to-edit — a navigate-forward, not a
  // dismissal, so it deliberately doesn't animate through requestClose.
  async function pickIngredients() {
    const name = mealName.trim();
    if (!ingredients.length) {
      toast(t("meals.toast.ingredientsFirst"));
      return;
    }
    if (name) {
      setAddingIngredients(true);
      try {
        await api("/plan", {
          method: "POST",
          body: JSON.stringify({ plan_date: iso, meal_name: name, responsible: getResp(), ingredients, recipe_url: recipeUrl.trim() }),
        });
      } catch {
        setAddingIngredients(false);
        toast(t("meals.toast.saveFailed"), { error: true });
        return;
      }
      setAddingIngredients(false);
    }
    onOpenIngredientPicker(ingredients, iso);
  }

  // The title names the day being planned ("Tirsdag 8. desember"), with
  // "Planlegg måltid" as a small line above it. Noon avoids a DST edge
  // shifting the date.
  const dayLabel = new Date(`${iso}T12:00:00`).toLocaleDateString(dateLocale(lang), { weekday: "long", day: "numeric", month: "long" });
  const title = (
    <>
      <span style={{ display: "block", fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--text-tertiary)", marginBottom: 2 }}>
        {t("meals.plan.title")}
      </span>
      {dayLabel.charAt(0).toUpperCase() + dayLabel.slice(1)}
    </>
  );

  if (loading) {
    return (
      <Modal onClose={onClose} title={title}>
        {(requestClose) => {
          requestCloseRef.current = requestClose;
          return <LoadingState />;
        }}
      </Modal>
    );
  }

  const dropdownMatches = mealCatalogue.filter((m) => mealNameMatches(m.name, mealName));

  return (
    <Modal onClose={onClose} title={title}>
      {(requestClose) => {
        requestCloseRef.current = requestClose;
        return (
          <>
            {/* Two groups: what is set for this day (meal, who cooks), then
                what belongs to the meal itself and is shared by every day
                it is planned on (ingredients, recipe). */}
            <div className="modal-section-title">{t("meals.plan.sectionDay")}</div>
            {suggestions.length > 0 && (
              <>
                <label>{t("meals.plan.suggestionsLabel")}</label>
                <div className="meal-suggestions">
                  {suggestions.map((m) => (
                    <button
                      type="button"
                      className="meal-chip"
                      key={m.id}
                      onClick={() => pickMeal(m)}
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              </>
            )}
            <label htmlFor="meal-plan-name">{t("meals.plan.mealLabel")}</label>
            <div className="meal-name-field" ref={fieldRef}>
              <input
                id="meal-plan-name"
                autoComplete="off"
                value={mealName}
                onChange={(e) => onMealNameChange(e.target.value)}
                onFocus={() => setShowDropdown(true)}
                placeholder={t("meals.mealNamePlaceholder")}
              />
              <IconButton
                icon="caret-down"
                size="md"
                variant="ghost"
                onClick={() => setShowDropdown((v) => !v)}
                label={t("meals.plan.showSaved")}
                style={{ position: "absolute", right: 0, top: "50%", transform: "translateY(-50%)", color: "var(--text-tertiary)" }}
              />
              <div className={`meal-name-dropdown${showDropdown ? "" : " hidden"}`}>
                {dropdownMatches.length ? (
                  dropdownMatches.map((m) => (
                    <div className="meal-name-option" key={m.id} onClick={() => pickMeal(m)}>
                      {m.name}
                    </div>
                  ))
                ) : (
                  <div className="meal-name-option meal-name-empty">
                    {t(mealName.trim() ? "meals.plan.noSavedMealsMatching" : "meals.plan.noSavedMeals")}
                  </div>
                )}
              </div>
            </div>
            <label htmlFor="meal-plan-resp">{t("meals.responsibleLabel")}</label>
            <select id="meal-plan-resp" value={respSelect} onChange={(e) => setRespSelect(e.target.value)}>
              <option value="">{t("meals.responsible.none")}</option>
              {people.map((p) => (
                <option value={p} key={p}>{nameFor(p)}</option>
              ))}
              <option value="__other__">{t("meals.responsible.other")}</option>
            </select>
            {respSelect === "__other__" && (
              <Input
                type="text"
                aria-label={t("meals.responsible.describeAria")}
                placeholder={t("meals.responsible.describePlaceholder")}
                style={{ marginTop: 8 }}
                value={respOther}
                onChange={(e) => setRespOther(e.target.value)}
              />
            )}

            <div className="modal-divider" style={{ marginTop: 20 }} />
            <div className="modal-section-title" style={{ marginTop: 12 }}>
              {mealName.trim() ? t("meals.plan.sectionMeal", { meal: mealName.trim() }) : t("meals.plan.sectionMealEmpty")}
            </div>
            <div className="modal-section-hint">{t("meals.plan.sectionMealHint")}</div>
            <label htmlFor="meal-plan-ingredients">{t("meals.ingredientsLabel")}</label>
            {/* `suggestions` stay canonical (untranslated) on purpose: a committed
                token is *stored* in meal_catalogue.ingredients and later matched
                back against item_catalogue by name (buildIngredientRows), so
                offering an English name here would persist one. */}
            <TokenInput
              id="meal-plan-ingredients"
              value={ingredients}
              onChange={setIngredients}
              suggestions={itemNames}
              placeholder={t("meals.ingredientsPlaceholder")}
            />
            <label htmlFor="meal-plan-recipe-url">{t("meals.recipeUrlLabel")}</label>
            <div style={{ display: "flex", gap: 8 }}>
              <Input
                id="meal-plan-recipe-url"
                type="url"
                inputMode="url"
                value={recipeUrl}
                onChange={(e) => setRecipeUrl(e.target.value)}
                placeholder={t("meals.recipeUrlPlaceholder")}
                style={{ flex: 1 }}
              />
              {/* Opening hands the URL straight to the browser (same
                  window.open pattern as ChangelogModal's full-changelog
                  button) — the app never fetches or renders the recipe. */}
              <Button
                variant="outline"
                icon="link"
                disabled={!recipeUrl.trim()}
                onClick={() => openRecipe(recipeUrl)}
              >
                {t("meals.openRecipe")}
              </Button>
            </div>
            <Button variant="outline" icon="shopping-cart-simple" disabled={busy} onClick={pickIngredients} style={{ width: "100%", marginTop: 12 }}>
              {t(addingIngredients ? "common.loading" : "meals.plan.addIngredientsToList")}
            </Button>
            <div className="actions">
              <Button variant="outline" disabled={busy} onClick={() => requestClose()}>{t("common.cancel")}</Button>
              <Button variant="primary" disabled={busy} onClick={savePlan}>{t(saving ? "common.loading" : "common.save")}</Button>
            </div>
            {(current.meal_name || current.responsible) && (
              <>
                <div className="modal-divider" />
                <Button variant="ghost" icon="trash" disabled={busy} onClick={deletePlanDay} style={{ width: "100%" }}>
                  {t(deletingDay ? "common.loading" : "meals.plan.removeDay")}
                </Button>
              </>
            )}
          </>
        );
      }}
    </Modal>
  );
}
