-- Freight, customs and other costs of bringing goods in, added to what the goods cost (docs/decisions/014-landed-cost.md).

-- How such a bill is split over its deliveries' items. Empty: an ordinary bill.
ALTER TABLE "SupplierBill" ADD COLUMN "landedBy" TEXT;
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_landed" CHECK ("landedBy" IS NULL OR ("landedBy" IN ('VALUE', 'QUANTITY') AND "receiptId" IS NULL));

-- The part of the bill that belongs to one line of a delivery, and how many of its pieces were still in stock to carry it.
CREATE TABLE "LandedCost" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "billId" TEXT NOT NULL REFERENCES "SupplierBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "receiptLineId" TEXT NOT NULL REFERENCES "PurchaseReceiptLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amount" INTEGER NOT NULL,
  "pieces" INTEGER NOT NULL,
  CONSTRAINT "LandedCost_not_negative" CHECK ("amount" >= 0 AND "pieces" >= 0)
);
CREATE UNIQUE INDEX "LandedCost_billId_receiptLineId_key" ON "LandedCost"("billId", "receiptLineId");
CREATE INDEX "LandedCost_receiptLineId_idx" ON "LandedCost"("receiptLineId");

CREATE FUNCTION landed_cost_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'What a bill added to a delivery never changes; void the bill instead' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "LandedCost_final" BEFORE UPDATE OR DELETE ON "LandedCost" FOR EACH ROW EXECUTE FUNCTION landed_cost_final();

-- The parts make up the whole bill, without its VAT, when the save ends.
CREATE FUNCTION landed_cost_whole() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  bill text := CASE WHEN TG_TABLE_NAME = 'SupplierBill' THEN to_jsonb(NEW) ->> 'id' ELSE to_jsonb(NEW) ->> 'billId' END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "SupplierBill" b WHERE b."id" = bill AND b."landedBy" IS NOT NULL
    AND b."total" - b."vatAmount" = (SELECT COALESCE(sum(l."amount"), 0) FROM "LandedCost" l WHERE l."billId" = bill)) THEN
    RAISE EXCEPTION 'The parts of a freight or customs bill must make up the whole bill' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "SupplierBill_landed_whole" AFTER INSERT ON "SupplierBill" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."landedBy" IS NOT NULL) EXECUTE FUNCTION landed_cost_whole();
CREATE CONSTRAINT TRIGGER "LandedCost_whole" AFTER INSERT ON "LandedCost" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION landed_cost_whole();

-- As before, and how the bill was split can't change either.
CREATE OR REPLACE FUNCTION payables_keep_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Supplier bills and payments are never deleted; void them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'SupplierBillLine' THEN
    RAISE EXCEPTION 'A supplier bill line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."voidedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This was already voided and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'SupplierBill' THEN
    IF (NEW."number", NEW."supplierId", NEW."currency", NEW."total", NEW."issuedOn", NEW."source", NEW."purchaseOrderId", NEW."receiptId", NEW."vatAmount", NEW."landedBy")
       IS DISTINCT FROM (OLD."number", OLD."supplierId", OLD."currency", OLD."total", OLD."issuedOn", OLD."source", OLD."purchaseOrderId", OLD."receiptId", OLD."vatAmount", OLD."landedBy") THEN
      RAISE EXCEPTION 'A supplier bill''s amount, supplier and date cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF (NEW."number", NEW."supplierId", NEW."currency", NEW."amount", NEW."paidOn", NEW."billId", NEW."method")
       IS DISTINCT FROM (OLD."number", OLD."supplierId", OLD."currency", OLD."amount", OLD."paidOn", OLD."billId", OLD."method") THEN
      RAISE EXCEPTION 'A supplier payment''s amount, supplier and date cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
