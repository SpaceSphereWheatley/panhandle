-- "Someone else has been shopping" notifications. A shopping trip is tracked
-- per list in one row: who is buying, when the last purchase happened, and how
-- many items so far. A trip counts as real once it reaches a minimum item
-- count (see SHOPPING_TRIP in worker/index.js), and it ends when the list is
-- emptied or after a quiet spell; at that point a single summary push goes to
-- the devices that opted in.
--
-- Timestamps are epoch milliseconds (INTEGER), not datetime('now') text, so the
-- Worker's idle-gap arithmetic is plain integer maths that tests can drive
-- with a fabricated "now", like the reminder checks. `ended` flips to 1 the
-- moment a trip's summary is claimed, which is what stops a second request or
-- the next cron tick from sending it twice.
--
-- push_subscriptions.shopping_finish_notify is the per-device opt-in, same
-- reasoning as the meal/weekly reminder prefs living on the subscription: a
-- member can't switch on or off another person's notifications. Off by
-- default. Additive only: the deployed code never reads either.
CREATE TABLE IF NOT EXISTS shopping_trips (
  list_id INTEGER PRIMARY KEY REFERENCES lists(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  last_activity_at INTEGER NOT NULL,
  item_count INTEGER NOT NULL DEFAULT 0,
  ended INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE push_subscriptions ADD COLUMN shopping_finish_notify INTEGER NOT NULL DEFAULT 0;
