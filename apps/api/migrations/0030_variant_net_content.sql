-- A variant's net content as printed on its package replaces its weight in
-- grams: perfumes and lotions are sold by volume ("Kaiak 100 ml"), creams
-- and lipsticks by weight ("Batom 3,5 g"), and small ones carry a decimal.
--
-- Stored exactly, never as a float: `net_content_tenths` counts tenths of
-- the unit (3,5 g = 35), 1..1 000 000 (0,1 to 100 000), and
-- `net_content_unit` is 'g' or 'ml'. Both are set or both are null. Mirrors
-- catalog_domain::VariantNetContent (test-checked).
--
-- Existing weights become grams with the same amount. 0010 allowed up to
-- 1 000 000 g; anything above 100 000 g (100 kg) was a typo in the wrong
-- unit, which the old ceiling only caught at 1 t, and is cleared.

ALTER TABLE variants
  ADD COLUMN net_content_tenths integer,
  ADD COLUMN net_content_unit text;

-- The UPDATE queues the deferred variant-rules trigger (0010), and ALTER
-- TABLE refuses a table with pending trigger events: run it at the end of
-- the statement instead (the rules still hold; only these columns change).
SET CONSTRAINTS variants_keep_product_rules IMMEDIATE;

UPDATE variants
SET net_content_tenths = weight_grams * 10, net_content_unit = 'g'
WHERE weight_grams BETWEEN 1 AND 100000;

ALTER TABLE variants DROP COLUMN weight_grams;

ALTER TABLE variants
  ADD CONSTRAINT variants_net_content_tenths_check
    CHECK (net_content_tenths BETWEEN 1 AND 1000000),
  ADD CONSTRAINT variants_net_content_unit_check
    CHECK (net_content_unit IN ('g', 'ml')),
  ADD CONSTRAINT variants_net_content_both_or_neither_check
    CHECK ((net_content_tenths IS NULL) = (net_content_unit IS NULL));

-- Dropping weight_grams dropped its column grants (0010); the app role
-- writes the new pair the same way.
GRANT INSERT (net_content_tenths, net_content_unit),
      UPDATE (net_content_tenths, net_content_unit)
  ON variants TO stockshift_app;
