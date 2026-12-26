-- Suppliers and purchase orders (docs/decisions/008-buying.md).

-- Suppliers in a table of their own. In the source they were one setting, matched to products by the name typed there.
CREATE TABLE "Supplier" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "contact" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "address" TEXT,
  "vatNumber" TEXT,
  -- The VAT rate they usually charge, in hundredths of a percent (1100 = 11%).
  "vatBps" INTEGER NOT NULL DEFAULT 0,
  -- Days to pay, from the date of a bill.
  "paymentDays" INTEGER NOT NULL DEFAULT 0,
  -- The language orders are sent to them in.
  "language" TEXT NOT NULL DEFAULT 'en',
  "notes" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Supplier_name_clean" CHECK ("name" <> '' AND "name" = btrim(regexp_replace("name", '\s+', ' ', 'g'))),
  CONSTRAINT "Supplier_terms" CHECK ("vatBps" BETWEEN 0 AND 5000 AND "paymentDays" BETWEEN 0 AND 365 AND "language" IN ('en', 'ar'))
);
CREATE UNIQUE INDEX "Supplier_name_key" ON "Supplier"("name");
-- "Acme" and "ACME" are one supplier.
CREATE UNIQUE INDEX "Supplier_same_name" ON "Supplier"(lower("name"));

INSERT INTO "Supplier" ("id", "name") SELECT gen_random_uuid()::text, min(v) FROM (SELECT btrim(regexp_replace("vendor", '\s+', ' ', 'g')) AS v FROM "Product" WHERE "vendor" IS NOT NULL) x WHERE v <> '' GROUP BY lower(v);
UPDATE "Product" p SET "vendor" = (SELECT s."name" FROM "Supplier" s WHERE lower(s."name") = lower(btrim(regexp_replace(p."vendor", '\s+', ' ', 'g')))) WHERE "vendor" IS NOT NULL;

-- The supplier typed on a product is always one in the table, whatever saved the product: found whatever its capitals and spaces,
-- added when new. Renaming a supplier renames it on its products.
CREATE FUNCTION product_supplier() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE typed text := btrim(regexp_replace(NEW."vendor", '\s+', ' ', 'g'));
BEGIN
  IF typed = '' THEN NEW."vendor" := NULL; RETURN NEW; END IF;
  SELECT "name" INTO NEW."vendor" FROM "Supplier" WHERE lower("name") = lower(typed);
  IF NOT FOUND THEN
    INSERT INTO "Supplier" ("id", "name") VALUES (gen_random_uuid()::text, typed) ON CONFLICT DO NOTHING;
    SELECT "name" INTO NEW."vendor" FROM "Supplier" WHERE lower("name") = lower(typed);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Product_supplier" BEFORE INSERT OR UPDATE OF "vendor" ON "Product" FOR EACH ROW WHEN (NEW."vendor" IS NOT NULL) EXECUTE FUNCTION product_supplier();
ALTER TABLE "Product" ADD CONSTRAINT "Product_vendor_fkey" FOREIGN KEY ("vendor") REFERENCES "Supplier"("name") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Product_vendor_idx" ON "Product"("vendor");

-- Purchase orders. Nothing could make one before this version, so there are none to carry over.
ALTER TABLE "PurchaseOrder" DROP COLUMN "supplierName";
ALTER TABLE "PurchaseOrder" ADD COLUMN "supplierId" TEXT, ADD COLUMN "expectedOn" DATE, ADD COLUMN "createdById" TEXT;
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrder" DROP CONSTRAINT "PurchaseOrder_locationId_fkey";
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_who_and_where" CHECK ("status" IN ('DRAFT', 'CANCELLED') OR ("supplierId" IS NOT NULL AND "locationId" IS NOT NULL));
CREATE INDEX "PurchaseOrder_supplierId_idx" ON "PurchaseOrder"("supplierId");
-- A cost nobody knows yet is empty, not zero: zero is something free.
ALTER TABLE "PurchaseOrderItem" ALTER COLUMN "unitCost" DROP NOT NULL, ALTER COLUMN "unitCost" DROP DEFAULT, ALTER COLUMN "quantityOrdered" DROP DEFAULT;
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_counts" CHECK ("quantityOrdered" > 0 AND "quantityReceived" >= 0 AND "quantityReceived" <= "quantityOrdered" AND "unitCost" >= 0 AND "totalCost" = "quantityOrdered"::bigint * COALESCE("unitCost", 0));
CREATE UNIQUE INDEX "PurchaseOrderItem_once" ON "PurchaseOrderItem"("purchaseOrderId", "productId", "variantId") NULLS NOT DISTINCT;

-- Each delivery: what arrived, when, and at what cost. The supplier's bill is made from it, so it never changes.
CREATE TABLE "PurchaseReceipt" (
  "id" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "purchaseOrderId" TEXT NOT NULL,
  "receivedOn" DATE NOT NULL,
  -- The supplier's own delivery note or invoice number.
  "reference" TEXT,
  "goodsTotal" INTEGER NOT NULL,
  "vatBps" INTEGER NOT NULL,
  "vatAmount" INTEGER NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PurchaseReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PurchaseReceipt_amounts" CHECK ("goodsTotal" >= 0 AND "vatAmount" >= 0 AND "vatBps" BETWEEN 0 AND 5000),
  CONSTRAINT "PurchaseReceipt_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PurchaseReceipt_number_key" ON "PurchaseReceipt"("number");
CREATE INDEX "PurchaseReceipt_purchaseOrderId_idx" ON "PurchaseReceipt"("purchaseOrderId");
CREATE TABLE "PurchaseReceiptLine" (
  "id" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "orderItemId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "variantId" TEXT,
  "quantity" INTEGER NOT NULL,
  "unitCost" INTEGER NOT NULL,
  "lot" TEXT,
  "expiresOn" DATE,
  CONSTRAINT "PurchaseReceiptLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PurchaseReceiptLine_counts" CHECK ("quantity" > 0 AND "unitCost" >= 0 AND ("expiresOn" IS NULL OR "lot" IS NOT NULL)),
  CONSTRAINT "PurchaseReceiptLine_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PurchaseReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PurchaseReceiptLine_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "PurchaseOrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PurchaseReceiptLine_receiptId_idx" ON "PurchaseReceiptLine"("receiptId");
CREATE INDEX "PurchaseReceiptLine_productId_variantId_idx" ON "PurchaseReceiptLine"("productId", "variantId");

-- An order is changed only while it is a draft. Once something arrived it can only be finished.
CREATE FUNCTION purchase_order_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Purchase orders are never deleted; cancel one instead' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" IN ('RECEIVED', 'CANCELLED') THEN
    RAISE EXCEPTION 'This purchase order is % and cannot change', lower(OLD."status"::text) USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'DRAFT' THEN
    IF NEW."status" NOT IN ('DRAFT', 'ORDERED', 'CANCELLED') THEN
      RAISE EXCEPTION 'An order is placed before it is received' USING ERRCODE = 'P0001';
    END IF;
    IF NEW."status" = 'ORDERED' AND (NOT EXISTS (SELECT 1 FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = NEW."id") OR EXISTS (SELECT 1 FROM "PurchaseOrderItem" WHERE "purchaseOrderId" = NEW."id" AND "unitCost" IS NULL)) THEN
      RAISE EXCEPTION 'An order needs items, each with its cost' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF (NEW."supplierId", NEW."locationId", NEW."currency", NEW."vatBps", NEW."totalCost") IS DISTINCT FROM (OLD."supplierId", OLD."locationId", OLD."currency", OLD."vatBps", OLD."totalCost") THEN
      RAISE EXCEPTION 'What was ordered cannot change' USING ERRCODE = 'P0001';
    END IF;
    IF NEW."status" IN ('DRAFT', 'CANCELLED') AND EXISTS (SELECT 1 FROM "PurchaseReceipt" WHERE "purchaseOrderId" = NEW."id") THEN
      RAISE EXCEPTION 'Part of this order has arrived' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF NEW."number" <> OLD."number" THEN
    RAISE EXCEPTION 'A purchase order''s number cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PurchaseOrder_rules" BEFORE UPDATE OR DELETE ON "PurchaseOrder" FOR EACH ROW EXECUTE FUNCTION purchase_order_rules();

CREATE FUNCTION purchase_order_item_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT "status"::text INTO st FROM "PurchaseOrder" WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."purchaseOrderId" ELSE NEW."purchaseOrderId" END;
  IF st = 'DRAFT' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF NEW."quantityReceived" = 0 THEN RETURN NEW; END IF;
  -- Ordered: only how many arrived goes up, through a delivery (purchase_receipt_line_arrives).
  ELSIF st IN ('ORDERED', 'PARTIALLY_RECEIVED') AND TG_OP = 'UPDATE' THEN
    IF NEW."quantityReceived" = (SELECT COALESCE(sum("quantity"), 0) FROM "PurchaseReceiptLine" WHERE "orderItemId" = OLD."id")
      AND (NEW."id", NEW."purchaseOrderId", NEW."productId", NEW."variantId", NEW."quantityOrdered", NEW."unitCost", NEW."totalCost") IS NOT DISTINCT FROM (OLD."id", OLD."purchaseOrderId", OLD."productId", OLD."variantId", OLD."quantityOrdered", OLD."unitCost", OLD."totalCost") THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'What was ordered cannot change' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "PurchaseOrderItem_rules" BEFORE INSERT OR UPDATE OR DELETE ON "PurchaseOrderItem" FOR EACH ROW EXECUTE FUNCTION purchase_order_item_rules();

CREATE FUNCTION purchase_receipt_opens() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "PurchaseOrder" WHERE "id" = NEW."purchaseOrderId" AND "status" IN ('ORDERED', 'PARTIALLY_RECEIVED')) THEN
    RAISE EXCEPTION 'Only a placed order can be received' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM "AccountingPeriodClose" WHERE "month" = to_char(NEW."receivedOn", 'YYYY-MM')) THEN
    RAISE EXCEPTION 'The books for % are closed', to_char(NEW."receivedOn", 'YYYY-MM') USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PurchaseReceipt_opens" BEFORE INSERT ON "PurchaseReceipt" FOR EACH ROW EXECUTE FUNCTION purchase_receipt_opens();

CREATE FUNCTION purchase_receipt_line_arrives() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "PurchaseOrderItem" i SET "quantityReceived" = i."quantityReceived" + NEW."quantity" FROM "PurchaseReceipt" r
    WHERE i."id" = NEW."orderItemId" AND r."id" = NEW."receiptId" AND i."purchaseOrderId" = r."purchaseOrderId"
      AND (i."productId", i."variantId", i."unitCost") IS NOT DISTINCT FROM (NEW."productId", NEW."variantId", NEW."unitCost");
  IF NOT FOUND THEN
    RAISE EXCEPTION 'What arrives must be on the order, at its cost' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER "PurchaseReceiptLine_arrives" AFTER INSERT ON "PurchaseReceiptLine" FOR EACH ROW EXECUTE FUNCTION purchase_receipt_line_arrives();

CREATE FUNCTION purchase_receipt_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A delivery is never changed or deleted' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "PurchaseReceipt_final" BEFORE UPDATE OR DELETE ON "PurchaseReceipt" FOR EACH ROW EXECUTE FUNCTION purchase_receipt_final();
CREATE TRIGGER "PurchaseReceiptLine_final" BEFORE UPDATE OR DELETE ON "PurchaseReceiptLine" FOR EACH ROW EXECUTE FUNCTION purchase_receipt_final();
