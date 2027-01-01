-- The faster counter: weighed goods with the scale's own barcode, and an exchange in one step (docs/decisions/034-counter.md).

-- How the shop's scale writes its barcodes: {"starts":"21","digits":5,"skip":0,"value":"WEIGHT"}. Empty: it has none.
ALTER TABLE "CompanyProfile" ADD COLUMN "scaleRule" JSONB,
  ADD CONSTRAINT "CompanyProfile_scale" CHECK ("scaleRule" IS NULL OR (jsonb_typeof("scaleRule") = 'object' AND "scaleRule"->>'starts' ~ '^2[0-9]{0,2}$' AND "scaleRule"->>'value' IN ('WEIGHT', 'PRICE')));

-- What came back was used to pay for this new sale. Both are saved together, the return first.
ALTER TABLE "ReturnRequest" ADD CONSTRAINT "ReturnRequest_exchangeOrderId_fkey" FOREIGN KEY ("exchangeOrderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX "ReturnRequest_exchangeOrderId_key" ON "ReturnRequest"("exchangeOrderId");

-- EXCHANGE: worth moved from a return to the sale it became. No money.
ALTER TABLE "TillPayment" DROP CONSTRAINT "TillPayment_method",
  ADD CONSTRAINT "TillPayment_method" CHECK ("method" IN ('CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER', 'ACCOUNT', 'GIFT_CARD', 'POINTS', 'EXCHANGE') AND ("method" = 'CASH_LBP') = ("lbp" IS NOT NULL) AND ("method" = 'GIFT_CARD') = ("giftCardId" IS NOT NULL) AND ("method" = 'POINTS') = ("pointsOfId" IS NOT NULL));

-- Looked at when the save ends: what one side gave, the other side took, in the same drawer.
CREATE FUNCTION till_exchange() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE own text := NEW."orderId"; back text := NEW."returnId";
BEGIN
  IF back IS NULL THEN SELECT "id" INTO back FROM "ReturnRequest" WHERE "exchangeOrderId" = own; ELSE SELECT "exchangeOrderId" INTO own FROM "ReturnRequest" WHERE "id" = back; END IF;
  IF own IS NULL OR back IS NULL OR (SELECT count(*) <> 2 OR sum("amount") <> 0 OR count(DISTINCT "shiftId") <> 1 FROM "TillPayment" WHERE "method" = 'EXCHANGE' AND ("orderId" = own OR "returnId" = back)) THEN
    RAISE EXCEPTION 'An exchange at the till does not add up' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "TillPayment_exchange" AFTER INSERT ON "TillPayment" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."method" = 'EXCHANGE') EXECUTE FUNCTION till_exchange();
