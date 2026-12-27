-- Salespeople and what they sold, promotions at the till, and loyalty points (docs/decisions/027-salespeople-promotions-points.md).

-- ---- Salespeople ----
-- `commissionBps`: their part of what they sell, without VAT, in hundredths of a percent. `userId`: their own sign-in, if they have one.
CREATE TABLE "Salesperson" (
  "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "phone" TEXT, "userId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE, "commissionBps" INTEGER NOT NULL DEFAULT 0, "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Salesperson_fits" CHECK (length(btrim("name")) > 0 AND "commissionBps" BETWEEN 0 AND 10000)
);
CREATE UNIQUE INDEX "Salesperson_name_key" ON "Salesperson"(lower("name"));
CREATE UNIQUE INDEX "Salesperson_userId_key" ON "Salesperson"("userId");
-- Who made a till sale or an invoice, with their commission at that moment. Kept beside the document, which itself never changes.
CREATE TABLE "SalesCredit" (
  "id" TEXT NOT NULL PRIMARY KEY, "salespersonId" TEXT NOT NULL REFERENCES "Salesperson"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "orderId" TEXT REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE, "invoiceId" TEXT REFERENCES "CustomerInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE, "commissionBps" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesCredit_one" CHECK (("orderId" IS NULL) <> ("invoiceId" IS NULL) AND "commissionBps" BETWEEN 0 AND 10000)
);
CREATE UNIQUE INDEX "SalesCredit_orderId_key" ON "SalesCredit"("orderId");
CREATE UNIQUE INDEX "SalesCredit_invoiceId_key" ON "SalesCredit"("invoiceId");
CREATE INDEX "SalesCredit_salespersonId_idx" ON "SalesCredit"("salespersonId");
ALTER TABLE "Customer" ADD COLUMN "salespersonId" TEXT REFERENCES "Salesperson"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SalesOrder" ADD COLUMN "salespersonId" TEXT REFERENCES "Salesperson"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Customer_salespersonId_idx" ON "Customer"("salespersonId");
CREATE INDEX "SalesOrder_salespersonId_idx" ON "SalesOrder"("salespersonId");

-- ---- Promotions ----
-- PERCENT: that much off each chosen item. BUY_GET: buy `buyCount`, and `getCount` more, the cheapest, have `percentBps` off (10000: free).
-- `days`: a bit for each weekday, Sunday first. The hours are minutes since midnight where the company is.
CREATE TABLE "Promotion" (
  "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "kind" TEXT NOT NULL, "percentBps" INTEGER NOT NULL, "buyCount" INTEGER, "getCount" INTEGER, "everything" BOOLEAN NOT NULL DEFAULT false,
  "startsOn" DATE, "endsOn" DATE, "days" INTEGER NOT NULL DEFAULT 127, "fromMinute" INTEGER NOT NULL DEFAULT 0, "toMinute" INTEGER NOT NULL DEFAULT 1440, "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Promotion_kind" CHECK (length(btrim("name")) > 0 AND "percentBps" BETWEEN 1 AND 10000 AND (("kind" = 'PERCENT' AND "buyCount" IS NULL AND "getCount" IS NULL) OR ("kind" = 'BUY_GET' AND "buyCount" BETWEEN 1 AND 100 AND "getCount" BETWEEN 1 AND 100 AND "buyCount" IS NOT NULL AND "getCount" IS NOT NULL))),
  CONSTRAINT "Promotion_when" CHECK (("startsOn" IS NULL OR "endsOn" IS NULL OR "startsOn" <= "endsOn") AND "days" BETWEEN 1 AND 127 AND "fromMinute" >= 0 AND "toMinute" <= 1440 AND "fromMinute" < "toMinute")
);
-- What it is for: products, or whole categories.
CREATE TABLE "PromotionItem" (
  "id" TEXT NOT NULL PRIMARY KEY, "promotionId" TEXT NOT NULL REFERENCES "Promotion"("id") ON DELETE CASCADE ON UPDATE CASCADE, "productId" TEXT REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE, "collectionId" TEXT REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PromotionItem_one" CHECK (("productId" IS NULL) <> ("collectionId" IS NULL))
);
CREATE UNIQUE INDEX "PromotionItem_product_key" ON "PromotionItem"("promotionId", "productId");
CREATE UNIQUE INDEX "PromotionItem_collection_key" ON "PromotionItem"("promotionId", "collectionId");
CREATE INDEX "PromotionItem_productId_idx" ON "PromotionItem"("productId");
CREATE INDEX "PromotionItem_collectionId_idx" ON "PromotionItem"("collectionId");
-- What a promotion took off a line, and its name then. `totalPrice` is after it.
ALTER TABLE "OrderItem" ADD COLUMN "promotionId" TEXT REFERENCES "Promotion"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD COLUMN "promoName" TEXT, ADD COLUMN "promoOff" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "OrderItem_promotion" CHECK (("promotionId" IS NULL) = ("promoOff" = 0) AND ("promotionId" IS NULL) = ("promoName" IS NULL) AND "promoOff" >= 0);
CREATE INDEX "OrderItem_promotionId_idx" ON "OrderItem"("promotionId");

-- ---- Loyalty points ----
-- One point is worth one cent, always, so what customers hold is an amount of money. Off until the company turns them on.
ALTER TABLE "CompanyProfile" ADD COLUMN "tillPoints" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "pointsPerDollar" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "pointsLeast" INTEGER NOT NULL DEFAULT 100,
  ADD CONSTRAINT "CompanyProfile_points" CHECK ("pointsPerDollar" BETWEEN 1 AND 50 AND "pointsLeast" >= 1);
-- EARNED on a sale, taken BACK when it is returned, GIVEN or TAKEN by hand. Points spent, and given back on a return, are TillPayments.
CREATE TABLE "PointEntry" (
  "id" TEXT NOT NULL PRIMARY KEY, "customerId" TEXT NOT NULL REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "type" TEXT NOT NULL, "points" INTEGER NOT NULL,
  "orderId" TEXT REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "returnId" TEXT REFERENCES "ReturnRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "reason" TEXT, "actorId" TEXT NOT NULL, "clientRef" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PointEntry_kind" CHECK (("type" IN ('EARNED', 'GIVEN') AND "points" > 0) OR ("type" IN ('BACK', 'TAKEN') AND "points" < 0)),
  CONSTRAINT "PointEntry_from" CHECK (("type" = 'EARNED') = ("orderId" IS NOT NULL) AND ("type" = 'BACK') = ("returnId" IS NOT NULL) AND ("type" IN ('EARNED', 'BACK') OR ("reason" IS NOT NULL AND length("reason") >= 3)))
);
CREATE UNIQUE INDEX "PointEntry_orderId_key" ON "PointEntry"("orderId");
CREATE UNIQUE INDEX "PointEntry_returnId_key" ON "PointEntry"("returnId");
CREATE UNIQUE INDEX "PointEntry_clientRef_key" ON "PointEntry"("clientRef");
CREATE INDEX "PointEntry_customerId_idx" ON "PointEntry"("customerId");

ALTER TABLE "TillPayment" ADD COLUMN "pointsOfId" TEXT REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE, DROP CONSTRAINT "TillPayment_method",
  ADD CONSTRAINT "TillPayment_method" CHECK ("method" IN ('CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER', 'ACCOUNT', 'GIFT_CARD', 'POINTS') AND ("method" = 'CASH_LBP') = ("lbp" IS NOT NULL) AND ("method" = 'GIFT_CARD') = ("giftCardId" IS NOT NULL) AND ("method" = 'POINTS') = ("pointsOfId" IS NOT NULL));
CREATE INDEX "TillPayment_pointsOfId_idx" ON "TillPayment"("pointsOfId");

CREATE FUNCTION points_left(customer text) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT sum("points") FROM "PointEntry" WHERE "customerId" = customer), 0) - COALESCE((SELECT sum("amount") FROM "TillPayment" WHERE "pointsOfId" = customer), 0)
$$;
-- Whatever is written, the customer is held first and never has less than no points.
CREATE FUNCTION points_hold() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE who text; taken bigint;
BEGIN
  IF TG_TABLE_NAME = 'TillPayment' THEN who := NEW."pointsOfId"; taken := NEW."amount"; ELSE who := NEW."customerId"; taken := -NEW."points"; END IF;
  IF who IS NULL THEN RETURN NEW; END IF;
  PERFORM 1 FROM "Customer" WHERE "id" = who FOR NO KEY UPDATE;
  IF taken > 0 AND points_left(who) < taken THEN RAISE EXCEPTION 'This customer has fewer points than that' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "TillPayment_points" BEFORE INSERT ON "TillPayment" FOR EACH ROW EXECUTE FUNCTION points_hold();
CREATE TRIGGER "PointEntry_points" BEFORE INSERT ON "PointEntry" FOR EACH ROW EXECUTE FUNCTION points_hold();
CREATE TRIGGER "PointEntry_till_final" BEFORE UPDATE OR DELETE ON "PointEntry" FOR EACH ROW EXECUTE FUNCTION till_final();

INSERT INTO "LedgerAccount" ("id", "code", "name", "type", "systemKey", "createdAt") VALUES ('acct_points', '2210', 'Loyalty points customers hold', 'LIABILITY', 'points', CURRENT_TIMESTAMP);
UPDATE "LedgerAccount" SET "name" = 'Loyalty points given' WHERE "systemKey" = 'loyalty' AND "name" = 'Loyalty coins used';
