-- One barcode, whatever the spelling: a UPC-A read as 12 digits
-- ("036000291452") and the same code as a 13-digit EAN ("0036000291452")
-- are one product. Uniqueness and lookups use the GTIN-14 form (left-padded
-- with zeros, which keeps the check digit valid); `code` keeps the spelling
-- it was saved with, which the API returns.

ALTER TABLE variant_barcodes
  ADD COLUMN gtin14 text NOT NULL GENERATED ALWAYS AS (lpad(code, 14, '0')) STORED;

ALTER TABLE variant_barcodes DROP CONSTRAINT variant_barcodes_pkey;
ALTER TABLE variant_barcodes ADD CONSTRAINT variant_barcodes_pkey PRIMARY KEY (tenant_id, gtin14);
