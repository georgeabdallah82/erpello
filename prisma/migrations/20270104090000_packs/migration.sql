-- Buying in boxes, cartons and the like (docs/decisions/015-packs.md). Stock stays in pieces.

CREATE TABLE "ProductPack" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  CONSTRAINT "ProductPack_size" CHECK ("size" BETWEEN 2 AND 100000 AND btrim("name") <> '')
);
CREATE UNIQUE INDEX "ProductPack_productId_name_key" ON "ProductPack"("productId", "name");

-- What part of `whole` pieces is worth, when all of them are worth `total` (lib/packs.ts has the same).
CREATE FUNCTION share_of(total integer, part integer, whole integer) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT div(2 * total::numeric * part + whole, 2 * whole::numeric)::integer $$;

-- A line keeps the pack it was bought in, and a total that a price for each piece, in whole cents, can't always make.
ALTER TABLE "PurchaseOrderItem" ADD COLUMN "packName" TEXT, ADD COLUMN "packSize" INTEGER, DROP CONSTRAINT "PurchaseOrderItem_counts",
  ADD CONSTRAINT "PurchaseOrderItem_counts" CHECK ("quantityOrdered" > 0 AND "quantityReceived" >= 0 AND "quantityReceived" <= "quantityOrdered" AND "unitCost" >= 0
    AND ("packSize" IS NULL) = ("packName" IS NULL)
    AND CASE WHEN "packSize" IS NULL OR "unitCost" IS NULL THEN "totalCost" = "quantityOrdered"::bigint * COALESCE("unitCost", 0)
      ELSE "totalCost" >= 0 AND "totalCost"::bigint * "packSize" % "quantityOrdered" = 0 AND "unitCost" = share_of("totalCost", 1, "quantityOrdered") END
    AND ("packSize" IS NULL OR ("packSize" >= 2 AND "quantityOrdered" % "packSize" = 0)));

ALTER TABLE "PurchaseReceiptLine" ADD COLUMN "packName" TEXT, ADD COLUMN "packSize" INTEGER, ADD COLUMN "total" INTEGER;
-- Deliveries never change. This fills in the new column only, with what each line was already worth.
ALTER TABLE "PurchaseReceiptLine" DISABLE TRIGGER "PurchaseReceiptLine_final";
UPDATE "PurchaseReceiptLine" SET "total" = "quantity" * "unitCost";
ALTER TABLE "PurchaseReceiptLine" ENABLE TRIGGER "PurchaseReceiptLine_final";
ALTER TABLE "PurchaseReceiptLine" ALTER COLUMN "total" SET NOT NULL;

ALTER TABLE "SupplierBillLine" ADD COLUMN "packName" TEXT, ADD COLUMN "packSize" INTEGER, DROP CONSTRAINT "SupplierBillLine_amounts",
  ADD CONSTRAINT "SupplierBillLine_amounts" CHECK ("quantity" > 0 AND "unitCost" >= 0 AND "total" >= 0 AND ("packSize" IS NULL) = ("packName" IS NULL)
    AND CASE WHEN "packSize" IS NULL THEN "total" = "quantity"::bigint * "unitCost" ELSE abs("total" - "quantity"::bigint * "unitCost") <= "quantity" / 2 + 1 END);
-- What goes back is worth its part of the bill's line. The trigger below checks it to the cent.
ALTER TABLE "SupplierReturnLine" DROP CONSTRAINT "SupplierReturnLine_amounts", ADD CONSTRAINT "SupplierReturnLine_amounts" CHECK ("quantity" > 0 AND "unitCost" >= 0 AND "total" >= 0);

-- The order says what a delivery's line is worth and which pack it came in: the next part of the order's line.
CREATE FUNCTION purchase_receipt_line_worth() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE i record; worth int;
BEGIN
  SELECT "totalCost", "quantityOrdered", "quantityReceived", "packName", "packSize" INTO i FROM "PurchaseOrderItem" WHERE "id" = NEW."orderItemId";
  worth := COALESCE(share_of(i."totalCost", i."quantityReceived" + NEW."quantity", i."quantityOrdered") - share_of(i."totalCost", i."quantityReceived", i."quantityOrdered"), 0);
  IF NEW."total" IS NOT NULL AND NEW."total" <> worth THEN
    RAISE EXCEPTION 'What arrives is worth what the order says' USING ERRCODE = 'P0001';
  END IF;
  NEW."total" := worth; NEW."packName" := i."packName"; NEW."packSize" := i."packSize";
  RETURN NEW;
END $$;
CREATE TRIGGER "PurchaseReceiptLine_worth" BEFORE INSERT ON "PurchaseReceiptLine" FOR EACH ROW EXECUTE FUNCTION purchase_receipt_line_worth();

-- As before, and the pack can't change once ordered.
CREATE OR REPLACE FUNCTION purchase_order_item_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT "status"::text INTO st FROM "PurchaseOrder" WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."purchaseOrderId" ELSE NEW."purchaseOrderId" END;
  IF st = 'DRAFT' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF NEW."quantityReceived" = 0 THEN RETURN NEW; END IF;
  -- Ordered: only how many arrived goes up, through a delivery (purchase_receipt_line_arrives).
  ELSIF st IN ('ORDERED', 'PARTIALLY_RECEIVED') AND TG_OP = 'UPDATE' THEN
    IF NEW."quantityReceived" = (SELECT COALESCE(sum("quantity"), 0) FROM "PurchaseReceiptLine" WHERE "orderItemId" = OLD."id")
      AND (NEW."id", NEW."purchaseOrderId", NEW."productId", NEW."variantId", NEW."quantityOrdered", NEW."unitCost", NEW."totalCost", NEW."packName", NEW."packSize") IS NOT DISTINCT FROM (OLD."id", OLD."purchaseOrderId", OLD."productId", OLD."variantId", OLD."quantityOrdered", OLD."unitCost", OLD."totalCost", OLD."packName", OLD."packSize") THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'What was ordered cannot change' USING ERRCODE = 'P0001';
END $$;

-- As before, and worth its part of the bill's line.
CREATE OR REPLACE FUNCTION supplier_return_line_fits() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE billed int; done int; ok boolean; worth int;
BEGIN
  SELECT l."quantity", l."total", l."billId" = r."billId" INTO billed, worth, ok FROM "SupplierBillLine" l, "SupplierReturn" r WHERE l."id" = NEW."billLineId" AND r."id" = NEW."returnId";
  IF billed IS NULL OR NOT ok THEN RAISE EXCEPTION 'A returned line must come from the return''s own bill' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM "SupplierBillLine" WHERE "id" = NEW."billLineId" FOR UPDATE;
  SELECT COALESCE(SUM("quantity"), 0) INTO done FROM "SupplierReturnLine" WHERE "billLineId" = NEW."billLineId";
  IF done + NEW."quantity" > billed THEN RAISE EXCEPTION 'More than was billed cannot be returned' USING ERRCODE = 'P0001'; END IF;
  IF NEW."total" <> share_of(worth, done + NEW."quantity", billed) - share_of(worth, done, billed) THEN RAISE EXCEPTION 'Returned goods are worth what the bill says' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
