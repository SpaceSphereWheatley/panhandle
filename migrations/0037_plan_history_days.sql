-- How long past meal-plan days are kept, per household. Before this, GET /plan
-- pruned anything older than a hard-coded 14 days. The default is 180 days
-- (about six months); the allowed values live in shared/planHistory.js.
-- Additive only: the deployed code never reads the column, and a list with no
-- notification_settings row falls back to the default in code.
ALTER TABLE notification_settings ADD COLUMN plan_history_days INTEGER NOT NULL DEFAULT 180;
