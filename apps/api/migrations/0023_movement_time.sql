-- A unit's history is ordered by when each change happened (`at`, then id).
-- `at` defaulted to now(), the start of the writing transaction, so a change
-- that waited on the unit's row lock behind another one (a sale queued behind
-- the cancellation that returned the unit) was stamped before it: the
-- history read sold, sold, returned and the unit looked back in stock while
-- sold. clock_timestamp() is the time of the write itself, taken after the
-- row lock is held, so the order of movements is the order of changes.
-- Rows already written keep their time. Test:
-- unit_rules.rs a_movement_is_stamped_when_written_not_when_its_transaction_began.
ALTER TABLE unit_movements ALTER COLUMN at SET DEFAULT clock_timestamp();
