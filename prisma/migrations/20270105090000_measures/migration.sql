-- Goods counted in kilos, litres or metres (docs/decisions/016-measures.md). Their quantities are kept in thousandths, so
-- every quantity stays a whole number; their costs and prices are for one kilo, litre or metre.

ALTER TABLE "Product" ADD COLUMN "measure" TEXT NOT NULL DEFAULT 'PIECE', ADD CONSTRAINT "Product_measure" CHECK ("measure" IN ('PIECE', 'KG', 'L', 'M'));

CREATE FUNCTION measure_scale(measure text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN measure = 'PIECE' THEN 1 ELSE 1000 END $$;
-- What n of it is worth, to the nearest cent (lib/measures.ts and lib/packs.ts have the same).
CREATE FUNCTION stock_worth(n bigint, cost bigint, measure text) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN measure = 'PIECE' THEN n * cost ELSE floor((2 * n::numeric * cost + 1000) / 2000)::bigint END
$$;

-- All there is of one item, on the shelves and on its way between two. What it is worth is rounded once, for all of it.
CREATE FUNCTION item_pieces(product text, size text) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT sum(i."quantity") FROM "InventoryItem" i WHERE i."productId" = product AND i."variantId" IS NOT DISTINCT FROM size), 0)::bigint
    + COALESCE((SELECT sum(i."quantity") FROM "InventoryTransferItem" i JOIN "InventoryTransfer" t ON t."id" = i."transferId" WHERE t."status" = 'IN_TRANSIT' AND i."productId" = product AND i."variantId" IS NOT DISTINCT FROM size), 0)::bigint
$$;
-- What everything a cost covers (as in cost_pieces) is worth at it, without the last `gone` of the item itself.
CREATE FUNCTION cost_worth(product text, size text, cost integer, gone integer) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT COALESCE(sum(stock_worth(x.n - CASE WHEN x."variantId" IS NOT DISTINCT FROM size THEN gone ELSE 0 END, COALESCE(cost, 0), p."measure")), 0)::bigint FROM (
    SELECT y."variantId", sum(y.n)::bigint AS n FROM (
      SELECT i."variantId", i."quantity"::bigint AS n FROM "InventoryItem" i WHERE i."productId" = product
      UNION ALL SELECT i."variantId", i."quantity" FROM "InventoryTransferItem" i JOIN "InventoryTransfer" t ON t."id" = i."transferId" WHERE t."status" = 'IN_TRANSIT' AND i."productId" = product
    ) y GROUP BY 1
  ) x JOIN "Product" p ON p."id" = product LEFT JOIN "ProductVariant" v ON v."id" = x."variantId"
  WHERE CASE WHEN size IS NULL THEN x."variantId" IS NULL OR v."costPrice" IS NULL ELSE x."variantId" = size END
$$;
-- As before, with each item worth what it is worth as a whole.
CREATE OR REPLACE FUNCTION record_cost_change(product text, size text, old_cost integer, new_cost integer, why text, ref text, received integer, received_value bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  pieces bigint := cost_pieces(product, size);
  before_it bigint := pieces - COALESCE(received, 0);
  in_measure text := COALESCE((SELECT "measure" FROM "Product" WHERE "id" = product), 'PIECE');
  change bigint := cost_worth(product, size, new_cost, 0) - cost_worth(product, size, old_cost, COALESCE(received, 0)) - COALESCE(received_value, 0);
  opening bigint := 0;
  since timestamp;
BEGIN
  IF why = 'receipt' AND change = 0 AND old_cost IS NOT DISTINCT FROM new_cost THEN RETURN; END IF;
  IF old_cost IS NULL AND new_cost IS NOT NULL AND before_it > 0 THEN
    SELECT max(c."createdAt") INTO since FROM "ProductCostChange" c WHERE c."productId" = product AND (c."variantId" IS NULL OR c."variantId" = size);
    SELECT COALESCE(sum(m."quantity"), 0) INTO opening FROM "InventoryMovement" m JOIN "InventoryItem" i ON i."id" = m."inventoryId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId"
      WHERE i."productId" = product AND CASE WHEN size IS NULL THEN i."variantId" IS NULL OR v."costPrice" IS NULL ELSE i."variantId" = size END
        AND m."unitCost" IS NULL AND m."referenceId" LIKE 'opening:%' AND (since IS NULL OR m."createdAt" >= since);
    opening := stock_worth(LEAST(GREATEST(opening, 0), before_it), new_cost, in_measure);
  END IF;
  INSERT INTO "ProductCostChange" ("id", "productId", "variantId", "oldCost", "newCost", "source", "reference", "quantityOnHand", "quantityReceived", "receivedUnitCost", "valueChange", "openingValue")
  VALUES (gen_random_uuid()::text, product, size, old_cost, new_cost, why, ref, before_it, received, CASE WHEN received > 0 THEN round(received_value::numeric * measure_scale(in_measure) / received) END, change, opening);
END $$;

-- What a movement did to the value of the stock. Weighed goods can't be worked out from the movement alone: the parts would
-- not always make up the whole. Empty on older movements, which are all of pieces: quantity x cost.
ALTER TABLE "InventoryMovement" ADD COLUMN "value" BIGINT;
CREATE FUNCTION movement_says_value() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT p."measure" FROM "InventoryItem" i JOIN "Product" p ON p."id" = i."productId" WHERE i."id" = NEW."inventoryId") <> 'PIECE' THEN
    RAISE EXCEPTION 'A movement of weighed goods must say what it is worth' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "InventoryMovement_says_value" BEFORE INSERT ON "InventoryMovement" FOR EACH ROW WHEN (NEW."unitCost" IS NOT NULL AND NEW."value" IS NULL) EXECUTE FUNCTION movement_says_value();

-- What a product is counted in changes only before it is used: 5 pieces must never become 5 grams.
CREATE FUNCTION product_measure_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE up int := measure_scale(NEW."measure"); down int := measure_scale(OLD."measure");
BEGIN
  IF EXISTS (SELECT 1 FROM "InventoryItem" i WHERE i."productId" = NEW."id" AND (i."quantity" <> 0 OR i."reserved" <> 0 OR EXISTS (SELECT 1 FROM "InventoryMovement" m WHERE m."inventoryId" = i."id") OR EXISTS (SELECT 1 FROM "StockTakeLine" l WHERE l."inventoryId" = i."id")))
    OR EXISTS (SELECT 1 FROM "PurchaseOrderItem" x WHERE x."productId" = NEW."id") OR EXISTS (SELECT 1 FROM "InventoryTransferItem" x WHERE x."productId" = NEW."id")
    OR EXISTS (SELECT 1 FROM "SupplierBillLine" x WHERE x."productId" = NEW."id") OR EXISTS (SELECT 1 FROM "OrderItem" x WHERE x."productId" = NEW."id") THEN
    RAISE EXCEPTION 'What a product is counted in cannot change once it was used' USING ERRCODE = 'P0001';
  END IF;
  UPDATE "InventoryItem" SET "lowStockThreshold" = LEAST("lowStockThreshold"::bigint * up / down, 1000000000) WHERE "productId" = NEW."id";
  UPDATE "ProductPack" SET "size" = LEAST(GREATEST("size"::bigint * up / down, 2), 10000000) WHERE "productId" = NEW."id";
  RETURN NEW;
END $$;
CREATE TRIGGER "Product_measure_fixed" BEFORE UPDATE OF "measure" ON "Product" FOR EACH ROW WHEN (OLD."measure" IS DISTINCT FROM NEW."measure") EXECUTE FUNCTION product_measure_fixed();
-- A sack of 25 kg is 25000.
ALTER TABLE "ProductPack" DROP CONSTRAINT "ProductPack_size", ADD CONSTRAINT "ProductPack_size" CHECK ("size" BETWEEN 2 AND 10000000 AND btrim("name") <> '');

-- Lines keep what they were counted in, so that a total can be checked by itself.
ALTER TABLE "PurchaseOrderItem" ADD COLUMN "measure" TEXT NOT NULL DEFAULT 'PIECE', DROP CONSTRAINT "PurchaseOrderItem_counts",
  ADD CONSTRAINT "PurchaseOrderItem_counts" CHECK ("quantityOrdered" > 0 AND "quantityReceived" >= 0 AND "quantityReceived" <= "quantityOrdered" AND "unitCost" >= 0
    AND ("packSize" IS NULL) = ("packName" IS NULL)
    AND CASE WHEN "packSize" IS NULL OR "unitCost" IS NULL THEN "totalCost" = stock_worth("quantityOrdered", COALESCE("unitCost", 0), "measure")
      ELSE "totalCost" >= 0 AND "totalCost"::bigint * "packSize" % "quantityOrdered" = 0 AND "unitCost" = share_of("totalCost", measure_scale("measure"), "quantityOrdered") END
    AND ("packSize" IS NULL OR ("packSize" >= 2 AND "quantityOrdered" % "packSize" = 0)));
ALTER TABLE "PurchaseReceiptLine" ADD COLUMN "measure" TEXT NOT NULL DEFAULT 'PIECE';
ALTER TABLE "SupplierBillLine" ADD COLUMN "measure" TEXT NOT NULL DEFAULT 'PIECE', DROP CONSTRAINT "SupplierBillLine_amounts",
  ADD CONSTRAINT "SupplierBillLine_amounts" CHECK ("quantity" > 0 AND "unitCost" >= 0 AND "total" >= 0 AND ("packSize" IS NULL) = ("packName" IS NULL)
    AND CASE WHEN "packSize" IS NULL AND "measure" = 'PIECE' THEN "total" = "quantity"::bigint * "unitCost" ELSE abs("total" - stock_worth("quantity", "unitCost", "measure")) <= "quantity" / measure_scale("measure") / 2 + 1 END);
CREATE FUNCTION purchase_order_item_measure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."measure" := COALESCE((SELECT "measure" FROM "Product" WHERE "id" = NEW."productId"), 'PIECE');
  RETURN NEW;
END $$;
CREATE TRIGGER "PurchaseOrderItem_measure" BEFORE INSERT ON "PurchaseOrderItem" FOR EACH ROW EXECUTE FUNCTION purchase_order_item_measure();
-- As before, with the measure.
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
      AND (NEW."id", NEW."purchaseOrderId", NEW."productId", NEW."variantId", NEW."quantityOrdered", NEW."unitCost", NEW."totalCost", NEW."packName", NEW."packSize", NEW."measure") IS NOT DISTINCT FROM (OLD."id", OLD."purchaseOrderId", OLD."productId", OLD."variantId", OLD."quantityOrdered", OLD."unitCost", OLD."totalCost", OLD."packName", OLD."packSize", OLD."measure") THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'What was ordered cannot change' USING ERRCODE = 'P0001';
END $$;
CREATE OR REPLACE FUNCTION purchase_receipt_line_worth() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE i record; worth int;
BEGIN
  SELECT "totalCost", "quantityOrdered", "quantityReceived", "packName", "packSize", "measure" INTO i FROM "PurchaseOrderItem" WHERE "id" = NEW."orderItemId";
  worth := COALESCE(share_of(i."totalCost", i."quantityReceived" + NEW."quantity", i."quantityOrdered") - share_of(i."totalCost", i."quantityReceived", i."quantityOrdered"), 0);
  IF NEW."total" IS NOT NULL AND NEW."total" <> worth THEN
    RAISE EXCEPTION 'What arrives is worth what the order says' USING ERRCODE = 'P0001';
  END IF;
  NEW."total" := worth; NEW."packName" := i."packName"; NEW."packSize" := i."packSize"; NEW."measure" := i."measure";
  RETURN NEW;
END $$;
