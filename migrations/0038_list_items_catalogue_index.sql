-- Index list_items by catalogue_id. GET /catalogue/suggestions runs
-- `NOT EXISTS (SELECT 1 FROM list_items li WHERE li.catalogue_id = c.id AND
-- li.bought = 0)` once per candidate catalogue row, and /list's lookups and
-- the ON DELETE CASCADE from item_catalogue match on the same column; with
-- only idx_list_bought(list_id, bought) available, each of those scanned the
-- list's rows. Part of the 1.77.4 fix for D1 daily row-read exhaustion.
--
-- Additive only: an index the deployed code is unaware of.
CREATE INDEX IF NOT EXISTS idx_list_items_catalogue ON list_items(catalogue_id, bought);
