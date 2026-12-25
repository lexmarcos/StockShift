-- How many installments a credit card payment was split in on a card machine
-- outside InfinitePay. Card fees will depend on it and nothing else knows it
-- once the sale is made.
--
-- card_installments is about the card (the customer pays the card company);
-- sale_payments.installment_count is about fiado (the customer pays the
-- store). They never go together.
--
-- One source per payment: a payment made with a charge (0025) or a payment
-- link (0026) reads them from there, so card_installments is refused on it
-- and the two can't disagree. Debit is always one, so it is never stored.
--
-- NULL on a credit card payment without charge or link = unknown: only rows
-- from before this migration. The *_card_installments_known constraints are
-- NOT VALID for that: they hold for every new row and must never be
-- validated (nobody knows what those rows were).
ALTER TABLE sale_payments
  ADD COLUMN card_installments smallint
    CONSTRAINT sale_payments_card_installments_range CHECK (card_installments BETWEEN 1 AND 12),
  ADD CONSTRAINT sale_payments_card_installments_credit
    CHECK (card_installments IS NULL
           OR (method = 'credit_card' AND num_nonnulls(charge_id, payment_link_id) = 0)),
  ADD CONSTRAINT sale_payments_card_installments_known
    CHECK (method <> 'credit_card' OR num_nonnulls(charge_id, payment_link_id, card_installments) > 0)
    NOT VALID;
GRANT INSERT (card_installments) ON sale_payments TO stockshift_app;

ALTER TABLE customer_payments
  ADD COLUMN card_installments smallint
    CONSTRAINT customer_payments_card_installments_range CHECK (card_installments BETWEEN 1 AND 12),
  ADD CONSTRAINT customer_payments_card_installments_credit
    CHECK (card_installments IS NULL OR method = 'credit_card'),
  ADD CONSTRAINT customer_payments_card_installments_known
    CHECK (method <> 'credit_card' OR card_installments IS NOT NULL) NOT VALID;
GRANT INSERT (card_installments) ON customer_payments TO stockshift_app;
