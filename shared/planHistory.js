// How long a household's past meal-plan days are kept. Stored per list as a
// day count on notification_settings.plan_history_days; GET /plan prunes
// anything older. Both the Worker (validation + pruning) and Settings (the
// radio options) import this, so the allowed values can't drift apart.
export const PLAN_HISTORY_DAYS_OPTIONS = [14, 30, 90, 180, 365];
export const PLAN_HISTORY_DAYS_DEFAULT = 180;
