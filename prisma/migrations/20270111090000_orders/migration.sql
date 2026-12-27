-- Quotes, sales orders and their deliveries (docs/decisions/022-orders.md).
CREATE TABLE "SalesOrder" (
  "id" TEXT PRIMARY KEY, "kind" TEXT NOT NULL, "number" TEXT NOT NULL, "status" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "locationId" TEXT REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "quoteId" TEXT REFERENCES "SalesOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "currency" TEXT NOT NULL, "total" INTEGER NOT NULL, "vatAmount" INTEGER NOT NULL DEFAULT 0, "vatBps" INTEGER NOT NULL DEFAULT 0, "vatIncluded" BOOLEAN NOT NULL,
  "orderedOn" DATE NOT NULL, "wantedOn" DATE, "reference" TEXT, "notes" TEXT, "address" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1, "clientRef" TEXT NOT NULL, "createdById" TEXT, "confirmedAt" TIMESTAMP(3), "endedAt" TIMESTAMP(3), "endedById" TEXT, "endReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesOrder_amounts" CHECK ("total" > 0 AND "vatAmount" >= 0 AND "vatAmount" < "total" AND "vatBps" BETWEEN 0 AND 5000),
  -- A quote is open until the customer says yes or no, or it is taken back. An order is a draft, then open until it is all delivered or ended.
  CONSTRAINT "SalesOrder_status" CHECK (("kind" = 'QUOTE' AND "status" IN ('OPEN', 'ACCEPTED', 'DECLINED', 'CANCELLED') AND "quoteId" IS NULL AND "wantedOn" IS NOT NULL) OR ("kind" = 'ORDER' AND "status" IN ('DRAFT', 'OPEN', 'DONE', 'CLOSED', 'CANCELLED'))),
  CONSTRAINT "SalesOrder_days" CHECK ("wantedOn" IS NULL OR "wantedOn" >= "orderedOn")
);
CREATE UNIQUE INDEX "SalesOrder_number_key" ON "SalesOrder"("number");
CREATE UNIQUE INDEX "SalesOrder_clientRef_key" ON "SalesOrder"("clientRef");
-- One yes makes one order.
CREATE UNIQUE INDEX "SalesOrder_quoteId_key" ON "SalesOrder"("quoteId");
CREATE INDEX "SalesOrder_kind_status_idx" ON "SalesOrder"("kind", "status");
CREATE INDEX "SalesOrder_userId_idx" ON "SalesOrder"("userId");

-- `reserved`: how many of what is still to deliver are set aside on the shelf of the order's location. `delivered`: how many the customer has.
CREATE TABLE "SalesOrderLine" (
  "id" TEXT PRIMARY KEY, "orderId" TEXT NOT NULL REFERENCES "SalesOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "position" INTEGER NOT NULL,
  "description" TEXT NOT NULL, "productId" TEXT, "variantId" TEXT, "packName" TEXT, "packSize" INTEGER, "measure" TEXT NOT NULL DEFAULT 'PIECE',
  "quantity" INTEGER NOT NULL, "unitPrice" INTEGER NOT NULL, "discountBps" INTEGER NOT NULL DEFAULT 0, "vatBps" INTEGER NOT NULL DEFAULT 0, "vatAmount" INTEGER NOT NULL DEFAULT 0, "total" INTEGER NOT NULL,
  "reserved" INTEGER NOT NULL DEFAULT 0, "delivered" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "SalesOrderLine_amounts" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "total" >= 0 AND "vatAmount" >= 0 AND "discountBps" BETWEEN 0 AND 10000 AND "vatBps" BETWEEN 0 AND 5000 AND ("packSize" IS NULL) = ("packName" IS NULL) AND "quantity" % COALESCE("packSize", 1) = 0),
  CONSTRAINT "SalesOrderLine_counts" CHECK ("reserved" >= 0 AND "delivered" >= 0 AND "reserved" + "delivered" <= "quantity" AND ("productId" IS NOT NULL OR "reserved" = 0))
);
CREATE INDEX "SalesOrderLine_orderId_idx" ON "SalesOrderLine"("orderId");
CREATE INDEX "SalesOrderLine_productId_idx" ON "SalesOrderLine"("productId");

ALTER TABLE "Driver" ALTER COLUMN "createdAt" SET DEFAULT CURRENT_TIMESTAMP;
-- On its way (OUT), then with the customer (DELIVERED, which made its invoice) or back (BACK). VOID: its invoice was voided.
CREATE TABLE "SalesDelivery" (
  "id" TEXT PRIMARY KEY, "number" TEXT NOT NULL, "orderId" TEXT NOT NULL REFERENCES "SalesOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "status" TEXT NOT NULL DEFAULT 'OUT',
  "driverId" TEXT REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "leftOn" DATE NOT NULL, "address" TEXT, "note" TEXT,
  "doneAt" TIMESTAMP(3), "doneById" TEXT, "problem" TEXT, "invoiceId" TEXT REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "clientRef" TEXT NOT NULL, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesDelivery_status" CHECK ("status" IN ('OUT', 'DELIVERED', 'BACK', 'VOID') AND ("status" IN ('DELIVERED', 'VOID')) = ("invoiceId" IS NOT NULL) AND ("status" = 'OUT') = ("doneAt" IS NULL))
);
CREATE UNIQUE INDEX "SalesDelivery_number_key" ON "SalesDelivery"("number");
CREATE UNIQUE INDEX "SalesDelivery_clientRef_key" ON "SalesDelivery"("clientRef");
CREATE UNIQUE INDEX "SalesDelivery_invoiceId_key" ON "SalesDelivery"("invoiceId");
CREATE INDEX "SalesDelivery_orderId_idx" ON "SalesDelivery"("orderId");
CREATE INDEX "SalesDelivery_status_leftOn_idx" ON "SalesDelivery"("status", "leftOn");
CREATE TABLE "SalesDeliveryLine" (
  "id" TEXT PRIMARY KEY, "deliveryId" TEXT NOT NULL REFERENCES "SalesDelivery"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "orderLineId" TEXT NOT NULL REFERENCES "SalesOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0)
);
CREATE UNIQUE INDEX "SalesDeliveryLine_once" ON "SalesDeliveryLine"("deliveryId", "orderLineId");
CREATE INDEX "SalesDeliveryLine_orderLineId_idx" ON "SalesDeliveryLine"("orderLineId");

-- What the database refuses by itself, whatever the code does.
CREATE FUNCTION sales_order_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Quotes and orders are never deleted; cancel one instead' USING ERRCODE = 'P0001'; END IF;
  IF (NEW."id", NEW."kind", NEW."number", NEW."quoteId", NEW."currency", NEW."clientRef", NEW."createdAt") IS DISTINCT FROM (OLD."id", OLD."kind", OLD."number", OLD."quoteId", OLD."currency", OLD."clientRef", OLD."createdAt") THEN
    RAISE EXCEPTION 'An order''s number and origin cannot change' USING ERRCODE = 'P0001';
  END IF;
  -- Only a finished order opens again, when the invoice of a delivery is voided.
  IF (OLD."kind" = 'QUOTE' AND OLD."status" <> 'OPEN') OR OLD."status" IN ('CANCELLED', 'CLOSED') OR (OLD."status" = 'DONE' AND NEW."status" NOT IN ('DONE', 'OPEN')) OR (OLD."status" = 'OPEN' AND NEW."status" = 'DRAFT') THEN
    RAISE EXCEPTION 'This order is % and cannot change', lower(OLD."status") USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SalesOrder_rules" BEFORE UPDATE OR DELETE ON "SalesOrder" FOR EACH ROW EXECUTE FUNCTION sales_order_rules();
CREATE FUNCTION sales_order_line_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o record; r record;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  SELECT "kind", "status" INTO o FROM "SalesOrder" WHERE "id" = r."orderId";
  IF TG_OP = 'UPDATE' THEN
    -- What was delivered is counted, and goods let go, whatever became of the order.
    IF (NEW."id", NEW."orderId", NEW."position", NEW."description", NEW."productId", NEW."variantId", NEW."packName", NEW."packSize", NEW."measure", NEW."quantity", NEW."unitPrice", NEW."discountBps", NEW."vatBps", NEW."vatAmount", NEW."total")
      IS NOT DISTINCT FROM (OLD."id", OLD."orderId", OLD."position", OLD."description", OLD."productId", OLD."variantId", OLD."packName", OLD."packSize", OLD."measure", OLD."quantity", OLD."unitPrice", OLD."discountBps", OLD."vatBps", OLD."vatAmount", OLD."total") THEN
      IF NEW."reserved" > 0 AND (o."kind", o."status") IS DISTINCT FROM ('ORDER', 'OPEN') AND NEW."reserved" > OLD."reserved" THEN RAISE EXCEPTION 'Goods are set aside for open orders only' USING ERRCODE = 'P0001'; END IF;
      RETURN NEW;
    END IF;
    IF (NEW."orderId", NEW."productId", NEW."variantId", NEW."measure") IS DISTINCT FROM (OLD."orderId", OLD."productId", OLD."variantId", OLD."measure") THEN RAISE EXCEPTION 'The item of a line cannot change' USING ERRCODE = 'P0001'; END IF;
  END IF;
  IF o."status" NOT IN ('DRAFT', 'OPEN') THEN RAISE EXCEPTION 'The lines of an order that is % cannot change', lower(o."status") USING ERRCODE = 'P0001'; END IF;
  IF TG_OP = 'DELETE' AND (OLD."reserved" > 0 OR OLD."delivered" > 0) THEN RAISE EXCEPTION 'A line with goods set aside or delivered cannot be removed' USING ERRCODE = 'P0001'; END IF;
  RETURN r;
END $$;
CREATE TRIGGER "SalesOrderLine_rules" BEFORE INSERT OR UPDATE OR DELETE ON "SalesOrderLine" FOR EACH ROW EXECUTE FUNCTION sales_order_line_rules();
CREATE FUNCTION sales_delivery_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Deliveries are never deleted' USING ERRCODE = 'P0001'; END IF;
  IF (NEW."id", NEW."number", NEW."orderId", NEW."clientRef", NEW."createdAt") IS DISTINCT FROM (OLD."id", OLD."number", OLD."orderId", OLD."clientRef", OLD."createdAt")
    OR OLD."status" IN ('BACK', 'VOID') OR (OLD."status" = 'DELIVERED' AND (NEW."status" <> 'VOID' OR NEW."invoiceId" <> OLD."invoiceId")) OR (OLD."status" = 'OUT' AND NEW."status" = 'VOID') THEN
    RAISE EXCEPTION 'This delivery cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SalesDelivery_rules" BEFORE UPDATE OR DELETE ON "SalesDelivery" FOR EACH ROW EXECUTE FUNCTION sales_delivery_rules();
CREATE FUNCTION sales_delivery_line_fits() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE l record;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'What a delivery holds cannot change' USING ERRCODE = 'P0001'; END IF;
  SELECT "quantity", "delivered", "orderId" INTO l FROM "SalesOrderLine" WHERE "id" = NEW."orderLineId" FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM "SalesDelivery" d JOIN "SalesOrder" o ON o."id" = d."orderId" WHERE d."id" = NEW."deliveryId" AND d."status" = 'OUT' AND d."orderId" = l."orderId" AND o."kind" = 'ORDER' AND o."status" = 'OPEN')
    OR NEW."quantity" + l."delivered" + COALESCE((SELECT sum(x."quantity") FROM "SalesDeliveryLine" x JOIN "SalesDelivery" d ON d."id" = x."deliveryId" WHERE x."orderLineId" = NEW."orderLineId" AND d."status" = 'OUT'), 0) > l."quantity" THEN
    RAISE EXCEPTION 'More is sent than was ordered' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SalesDeliveryLine_fits" BEFORE INSERT OR UPDATE OR DELETE ON "SalesDeliveryLine" FOR EACH ROW EXECUTE FUNCTION sales_delivery_line_fits();

-- As before, and also once it is on a quote or an order.
CREATE OR REPLACE FUNCTION product_measure_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE up int := measure_scale(NEW."measure"); down int := measure_scale(OLD."measure");
BEGIN
  IF EXISTS (SELECT 1 FROM "InventoryItem" i WHERE i."productId" = NEW."id" AND (i."quantity" <> 0 OR i."reserved" <> 0 OR EXISTS (SELECT 1 FROM "InventoryMovement" m WHERE m."inventoryId" = i."id") OR EXISTS (SELECT 1 FROM "StockTakeLine" l WHERE l."inventoryId" = i."id")))
    OR EXISTS (SELECT 1 FROM "PurchaseOrderItem" x WHERE x."productId" = NEW."id") OR EXISTS (SELECT 1 FROM "InventoryTransferItem" x WHERE x."productId" = NEW."id")
    OR EXISTS (SELECT 1 FROM "SupplierBillLine" x WHERE x."productId" = NEW."id") OR EXISTS (SELECT 1 FROM "OrderItem" x WHERE x."productId" = NEW."id") OR EXISTS (SELECT 1 FROM "CustomerInvoiceLine" x WHERE x."productId" = NEW."id") OR EXISTS (SELECT 1 FROM "SalesOrderLine" x WHERE x."productId" = NEW."id") THEN
    RAISE EXCEPTION 'What a product is counted in cannot change once it was used' USING ERRCODE = 'P0001';
  END IF;
  UPDATE "InventoryItem" SET "lowStockThreshold" = LEAST("lowStockThreshold"::bigint * up / down, 1000000000) WHERE "productId" = NEW."id";
  UPDATE "ProductPack" SET "size" = LEAST(GREATEST("size"::bigint * up / down, 2), 10000000) WHERE "productId" = NEW."id";
  RETURN NEW;
END $$;
