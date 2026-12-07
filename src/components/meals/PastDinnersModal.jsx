import { useEffect, useMemo, useState } from "react";
import { Modal } from "../Modal.jsx";
import { IconButton, LoadingState, EmptyState } from "../../design-system/index.js";
import { api } from "../../lib/api.js";
import { apiErrorMessage } from "../../lib/apiError.js";
import { localIso, mealNameMatches, openRecipe } from "../../lib/mealUtils.js";
import { useLanguage, useTranslation } from "../../context/LanguageContext.jsx";
import { useListUsers } from "../../context/ListUsersContext.jsx";
import { dateLocale } from "../../lib/i18n/dateLocale.js";
import { PLAN_HISTORY_DAYS_OPTIONS } from "../../../shared/planHistory.js";

// Read-only history of dinners planned before today, newest first, grouped by
// month. The planner itself only pages one week back; how far this list
// reaches is the household's "keep past dinners" setting (Settings → Dinner
// duty), because the server deletes anything older. Asks for the longest
// option so it never needs to know the current setting.
const LOOKBACK_DAYS = Math.max(...PLAN_HISTORY_DAYS_OPTIONS);

export function PastDinnersModal({ onClose }) {
  const t = useTranslation();
  const { lang } = useLanguage();
  const { nameFor } = useListUsers();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");

  useEffect(() => {
    (async () => {
      const now = new Date();
      const from = new Date(now);
      from.setDate(from.getDate() - LOOKBACK_DAYS);
      const to = new Date(now);
      to.setDate(to.getDate() - 1);
      const res = await api(`/plan?from=${localIso(from)}&to=${localIso(to)}`);
      if (res.error) {
        setError(apiErrorMessage(res, t));
        setRows([]);
        return;
      }
      setRows([...res].filter((r) => r.meal_name).sort((a, b) => b.plan_date.localeCompare(a.plan_date)));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups = useMemo(() => {
    if (!rows) return [];
    const out = [];
    for (const r of rows) {
      if (!mealNameMatches(r.meal_name, filter)) continue;
      const key = r.plan_date.slice(0, 7);
      let g = out[out.length - 1];
      if (!g || g.key !== key) {
        g = {
          key,
          label: new Date(`${key}-01T12:00:00`).toLocaleDateString(dateLocale(lang), { month: "long", year: "numeric" }),
          rows: [],
        };
        out.push(g);
      }
      g.rows.push(r);
    }
    return out;
  }, [rows, filter, lang]);

  return (
    <Modal onClose={onClose} title={t("meals.history.title")}>
      {() => (
        <>
          <input
            placeholder={t("meals.browse.searchPlaceholder")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div style={{ marginTop: 10, maxHeight: "55vh", overflowY: "auto" }}>
            {rows === null ? (
              <LoadingState />
            ) : groups.length === 0 ? (
              <EmptyState description={error || t(filter.trim() ? "meals.history.emptyFiltered" : "meals.history.empty")} />
            ) : (
              groups.map((g) => (
                <div key={g.key}>
                  <div style={{ margin: "12px 0 4px", fontSize: "var(--text-xs)", fontWeight: 700, color: "var(--text-tertiary)", textTransform: "capitalize" }}>
                    {g.label}
                  </div>
                  {g.rows.map((r) => (
                    <div
                      key={r.plan_date}
                      style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: "1px solid var(--border-default)" }}
                    >
                      <span style={{ flex: "0 0 auto", minWidth: 84, fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
                        {new Date(`${r.plan_date}T12:00:00`).toLocaleDateString(dateLocale(lang), { weekday: "short", day: "numeric", month: "short" })}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: "block", fontWeight: 600, color: "var(--text-primary)" }}>{r.meal_name}</span>
                        {r.responsible && (
                          <span style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--text-tertiary)" }}>
                            {nameFor(r.responsible) || r.responsible}
                          </span>
                        )}
                      </span>
                      {r.recipe_url && (
                        <IconButton
                          icon="link"
                          size="sm"
                          variant="subtle"
                          label={t("meals.day.aria.openRecipe", { meal: r.meal_name })}
                          onClick={() => openRecipe(r.recipe_url)}
                        />
                      )}
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
