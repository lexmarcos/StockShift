-- Why an entry's units came into stock: bought now, or already owned before
-- the app was used. Both have a cost (what each unit really cost), but only
-- a purchase is money spent on the day of the entry; reports can't tell the
-- two apart later, so it is recorded with the entry and never changes (no
-- UPDATE grant on documents, 0014).
--
--   purchase  an order received
--   opening   stock the company already had
--
-- Existing entries become purchases: until now an entry meant an order
-- received. Mirrors inventory_domain::EntryKind (test-checked).

ALTER TABLE stock_entries
  ADD COLUMN kind text NOT NULL DEFAULT 'purchase'
    CONSTRAINT stock_entries_kind_check CHECK (kind IN ('purchase', 'opening'));

GRANT INSERT (kind) ON stock_entries TO stockshift_app;
