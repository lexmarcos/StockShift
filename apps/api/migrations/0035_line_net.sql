-- What one line of a sale brought in after the sale's discount, for the
-- reports by brand and by product (a discount belongs to the whole sale,
-- 0021; nothing else splits it).
--
-- The discount is shared in proportion to price by cumulative rounding: with
-- the lines in a fixed order (their code), a line gets
--   round(total * until / subtotal) - round(total * (until - price) / subtotal)
-- where `until` is the sum of the prices up to and including it. The first
-- term of a line is the second of the next, so the lines add up to exactly
-- round(total) = total, whatever the order; and rounding never decreases, so
-- no line is negative. A sale of free units (subtotal 0) gives each 0.
--
-- Rounded half up like the percent discount (sales_domain::PercentBasisPoints),
-- on whole numbers: floor((2 * a + b) / (2 * b)) with div(), which is exact.
-- round(a / b) would round twice, since a numeric quotient is itself cut to
-- a scale that depends on its operands.
--
-- Property-tested in crates/sales/module/tests/line_net.rs.
CREATE FUNCTION sales_line_net_cents(p_total bigint, p_subtotal bigint, p_until numeric, p_price bigint)
RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$
  SELECT CASE WHEN p_subtotal = 0 THEN 0 ELSE
    div(2::numeric * p_total * p_until + p_subtotal, 2 * p_subtotal::numeric)
    - div(2::numeric * p_total * (p_until - p_price) + p_subtotal, 2 * p_subtotal::numeric)
  END::bigint
$$;
