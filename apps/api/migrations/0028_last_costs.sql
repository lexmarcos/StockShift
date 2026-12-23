-- The last cost recorded for a variant, to prefill the next entry's line
-- (`GET /stock/last-costs`). Several people receive boxes on their own
-- phones, and the cost of a product comes from each order, so the newest
-- recorded cost is read from the entries themselves (nothing new is stored:
-- no table to keep in step, nothing that can drift from what was recorded).
--
-- Company-wide, across the store scope: an order's cost doesn't depend on
-- the store that received it, and a receiver in Janduís should get the cost
-- Natal recorded last week. So the function is SECURITY DEFINER (the store
-- policy would hide other stores' entries), filtered by current_tenant_id()
-- by hand like inventory_store_directory() (0015); no tenant or no acting
-- user -> nothing. It returns the variant and the cost only: no store,
-- entry, date or quantity crosses the scope. The cost itself still leaves
-- the server only through CostSight (costs.view).
--
-- "Last" = the newest entry (created_at, then id for entries stamped in the
-- same instant), and within it the last line of that variant (position):
-- two lots of one variant in one order are typed top to bottom.
-- Tests: crates/inventory/module/tests/last_costs.rs.

CREATE INDEX stock_entry_items_variant_idx ON stock_entry_items (tenant_id, variant_id);

CREATE FUNCTION inventory_last_costs(p_variants uuid[])
RETURNS TABLE (variant_id uuid, unit_cost_cents bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT DISTINCT ON (i.variant_id) i.variant_id, i.unit_cost_cents
  FROM stock_entry_items i
  JOIN stock_entries e ON e.tenant_id = i.tenant_id AND e.id = i.entry_id
  WHERE i.tenant_id = current_tenant_id()
    AND nullif(current_setting('app.user_id', true), '') IS NOT NULL
    AND i.variant_id = ANY (p_variants)
  ORDER BY i.variant_id, e.created_at DESC, e.id DESC, i.position DESC
$$;

-- stock_entries was granted in 0014 (the movement trigger names entries).
GRANT SELECT ON stock_entry_items TO stockshift_auth;
ALTER FUNCTION inventory_last_costs(uuid[]) OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_last_costs(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory_last_costs(uuid[]) TO stockshift_app;
