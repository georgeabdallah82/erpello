-- Supplier bills, payments and returns (docs/decisions/011-bills.md).

-- They belong to a supplier by id. In the source they were matched by the name typed on them. Nothing could make one
-- before this version; if there is one all the same, stop here and change nothing.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "SupplierBill") OR EXISTS (SELECT 1 FROM "SupplierPayment") OR EXISTS (SELECT 1 FROM "SupplierReturn") THEN
    RAISE EXCEPTION 'There are supplier bills or payments already';
  END IF;
END $$;
ALTER TABLE "SupplierBill" DROP COLUMN "supplierName", DROP COLUMN "supplierKey", ADD COLUMN "supplierId" TEXT NOT NULL, ADD COLUMN "receiptId" TEXT, ALTER COLUMN "issuedOn" TYPE DATE, ALTER COLUMN "dueOn" TYPE DATE;
ALTER TABLE "SupplierPayment" DROP COLUMN "supplierName", DROP COLUMN "supplierKey", ADD COLUMN "supplierId" TEXT NOT NULL, ALTER COLUMN "paidOn" TYPE DATE;
ALTER TABLE "SupplierReturn" DROP COLUMN "supplierName", DROP COLUMN "supplierKey", ADD COLUMN "supplierId" TEXT NOT NULL, ALTER COLUMN "issuedOn" TYPE DATE;
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierReturn" ADD CONSTRAINT "SupplierReturn_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "SupplierBill_supplierId_issuedOn_idx" ON "SupplierBill"("supplierId", "issuedOn");
CREATE INDEX "SupplierPayment_supplierId_paidOn_idx" ON "SupplierPayment"("supplierId", "paidOn");
CREATE INDEX "SupplierReturn_supplierId_issuedOn_idx" ON "SupplierReturn"("supplierId", "issuedOn");

-- One bill for each delivery, never two.
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PurchaseReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_from_delivery" CHECK (("source" = 'PURCHASE_ORDER') = ("receiptId" IS NOT NULL) AND ("receiptId" IS NULL) = ("purchaseOrderId" IS NULL));
CREATE UNIQUE INDEX "SupplierBill_receiptId_key" ON "SupplierBill"("receiptId");

-- The same rules as before, by the supplier's id.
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
    IF (NEW."number", NEW."supplierId", NEW."currency", NEW."total", NEW."issuedOn", NEW."source", NEW."purchaseOrderId", NEW."receiptId", NEW."vatAmount")
       IS DISTINCT FROM (OLD."number", OLD."supplierId", OLD."currency", OLD."total", OLD."issuedOn", OLD."source", OLD."purchaseOrderId", OLD."receiptId", OLD."vatAmount") THEN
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
CREATE OR REPLACE FUNCTION gate_supplier_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rule record;
BEGIN
  IF NEW."method" = 'RETURN' THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'supplier_payment';
  IF rule."enabled" AND NEW."amount" >= rule."threshold" THEN
    PERFORM "require_approval"('supplier_payment', NEW."supplierId", NEW."amount", 'a supplier payment this large');
  END IF;
  RETURN NEW;
END $$;
-- A delivery's bill stands as long as the delivery does: the goods are on the shelf. Sending them back is a return.
CREATE OR REPLACE FUNCTION supplier_bill_has_returns() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."voidedAt" IS NOT NULL AND OLD."voidedAt" IS NULL THEN
    IF OLD."receiptId" IS NOT NULL THEN
      RAISE EXCEPTION 'The bill of a delivery is never voided; return the goods instead' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM "SupplierReturn" WHERE "billId" = NEW."id") THEN
      RAISE EXCEPTION 'Goods were returned from this bill, so it cannot be voided' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- The bill of every delivery there is so far. The books have these already: a delivery is what is posted, not its bill.
INSERT INTO "SupplierBill" ("id", "number", "supplierId", "source", "purchaseOrderId", "receiptId", "reference", "currency", "total", "vatAmount", "issuedOn", "dueOn", "createdById")
  SELECT gen_random_uuid()::text, 'BILL-' || CASE WHEN n < 100000 THEN lpad(n::text, 5, '0') ELSE n::text END, x."supplierId", 'PURCHASE_ORDER', x."purchaseOrderId", x."id", x."reference", x."currency", x."goodsTotal" + x."vatAmount", x."vatAmount", x."receivedOn", x."receivedOn" + x."paymentDays", x."createdById"
  FROM (SELECT r.*, o."supplierId", o."currency", s."paymentDays", row_number() OVER (ORDER BY r."createdAt", r."id") AS n FROM "PurchaseReceipt" r JOIN "PurchaseOrder" o ON o."id" = r."purchaseOrderId" JOIN "Supplier" s ON s."id" = o."supplierId" WHERE r."goodsTotal" > 0) x;
INSERT INTO "SupplierBillLine" ("id", "billId", "description", "productId", "variantId", "quantity", "unitCost", "total")
  SELECT gen_random_uuid()::text, b."id", COALESCE(p."name" || COALESCE(' (' || v."name" || ')', ''), l."productId"), l."productId", l."variantId", l."quantity", l."unitCost", l."quantity" * l."unitCost"
  FROM "SupplierBill" b JOIN "PurchaseReceiptLine" l ON l."receiptId" = b."receiptId" LEFT JOIN "Product" p ON p."id" = l."productId" LEFT JOIN "ProductVariant" v ON v."id" = l."variantId";
INSERT INTO "Counter" ("name", "value", "updatedAt") SELECT 'supplierBill', count(*)::int, now() FROM "SupplierBill" HAVING count(*) > 0 ON CONFLICT ("name") DO UPDATE SET "value" = EXCLUDED."value";
