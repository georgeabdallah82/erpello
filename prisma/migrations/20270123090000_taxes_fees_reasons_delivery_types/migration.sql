-- The short lists of a company, how its till's screen is laid out, and returns waiting to be finished (docs/decisions/030-lists-till-screen-held-returns.md).
-- Nothing on a list is deleted: it is turned off, and whatever used it keeps it.

-- `name` is what staff choose, `printName` what the customer reads. Empty on the first two: Erpello's own words, in the reader's language.
CREATE TABLE "Tax" (
  "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT, "printName" TEXT, "bps" INTEGER NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Tax_rate" CHECK ("bps" BETWEEN 0 AND 5000 AND ("id" <> 'exempt' OR "bps" = 0)),
  CONSTRAINT "Tax_first" CHECK ("id" IN ('vat', 'exempt') OR "name" IS NOT NULL), CONSTRAINT "Tax_stays" CHECK ("id" NOT IN ('vat', 'exempt') OR "active")
);
CREATE UNIQUE INDEX "Tax_name_key" ON "Tax"(lower("name"));
INSERT INTO "Tax" ("id", "bps") VALUES ('vat', COALESCE((SELECT "vatBps" FROM "CompanyProfile" WHERE "id" = 1), 0)), ('exempt', 0);
-- The company's VAT and the tax 'vat' are one figure, wherever it is changed.
CREATE FUNCTION tax_of_company() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'Tax' THEN UPDATE "CompanyProfile" SET "vatBps" = NEW."bps" WHERE "vatBps" <> NEW."bps";
  ELSE UPDATE "Tax" SET "bps" = NEW."vatBps" WHERE "id" = 'vat' AND "bps" <> NEW."vatBps"; END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER "Tax_of_company" AFTER UPDATE OF "bps" ON "Tax" FOR EACH ROW WHEN (NEW."id" = 'vat') EXECUTE FUNCTION tax_of_company();
CREATE TRIGGER "CompanyProfile_tax" AFTER INSERT OR UPDATE OF "vatBps" ON "CompanyProfile" FOR EACH ROW EXECUTE FUNCTION tax_of_company();

-- Empty: the company's VAT. `taxable` stays for what still reads it, and follows the tax.
ALTER TABLE "Product" ADD COLUMN "taxId" TEXT REFERENCES "Tax"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
UPDATE "Product" SET "taxId" = 'exempt' WHERE NOT "taxable";
CREATE INDEX "Product_taxId_idx" ON "Product"("taxId");
CREATE FUNCTION product_tax() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW."taxable" AND NEW."taxId" IS NULL AND (TG_OP = 'INSERT' OR OLD."taxable") THEN NEW."taxId" := 'exempt'; END IF;
  NEW."taxable" := NEW."taxId" IS DISTINCT FROM 'exempt';
  RETURN NEW;
END $$;
CREATE TRIGGER "Product_tax" BEFORE INSERT OR UPDATE OF "taxable", "taxId" ON "Product" FOR EACH ROW EXECUTE FUNCTION product_tax();

-- What the tax was called on each document, so a new name or rate changes nothing already given to a customer.
ALTER TABLE "OrderItem" ADD COLUMN "taxName" TEXT;
ALTER TABLE "CustomerInvoiceLine" ADD COLUMN "taxName" TEXT;
ALTER TABLE "CreditNoteLine" ADD COLUMN "taxName" TEXT, ADD COLUMN "vatBps" INTEGER;
ALTER TABLE "SalesOrderLine" ADD COLUMN "taxName" TEXT, ADD COLUMN "taxId" TEXT REFERENCES "Tax"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An amount or a percentage of the sale. `always`: on every sale at the till unless the cashier takes it off.
CREATE TABLE "Fee" (
  "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "amount" INTEGER, "bps" INTEGER, "taxId" TEXT REFERENCES "Tax"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "always" BOOLEAN NOT NULL DEFAULT false, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Fee_worth" CHECK (("amount" IS NULL) <> ("bps" IS NULL) AND COALESCE("amount", 1) > 0 AND COALESCE("bps", 1) BETWEEN 1 AND 10000)
);
CREATE UNIQUE INDEX "Fee_name_key" ON "Fee"(lower("name"));
-- A fee is a line of the sale with no product.
ALTER TABLE "OrderItem" ALTER COLUMN "productId" DROP NOT NULL, ADD COLUMN "feeId" TEXT REFERENCES "Fee"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "OrderItem_what" CHECK (("productId" IS NULL) = ("feeId" IS NOT NULL));
CREATE INDEX "OrderItem_feeId_idx" ON "OrderItem"("feeId");
ALTER TABLE "ReturnItem" ALTER COLUMN "productId" DROP NOT NULL;

CREATE TABLE "DiscountReason" ("id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "DiscountReason_name_key" ON "DiscountReason"(lower("name"));
-- `givenByHand`: everything the cashier took off, by a discount and by lower prices.
ALTER TABLE "Order" ADD COLUMN "discountReasonId" TEXT REFERENCES "DiscountReason"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD COLUMN "givenByHand" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "Order_given" CHECK ("givenByHand" >= 0 AND ("discountReasonId" IS NULL OR "givenByHand" > 0));
CREATE INDEX "Order_discountReasonId_idx" ON "Order"("discountReasonId");

CREATE TABLE "DeliveryType" ("id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "price" INTEGER, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "DeliveryType_price" CHECK ("price" IS NULL OR "price" > 0));
CREATE UNIQUE INDEX "DeliveryType_name_key" ON "DeliveryType"(lower("name"));
ALTER TABLE "SalesOrder" ADD COLUMN "deliveryTypeId" TEXT REFERENCES "DeliveryType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "SalesOrder_deliveryTypeId_idx" ON "SalesOrder"("deliveryTypeId");

-- The till's screen: categories without a button, products that come first and products without a tile.
ALTER TABLE "Collection" ADD COLUMN "tillHidden" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "TillTile" (
  "productId" TEXT NOT NULL PRIMARY KEY REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE, "position" INTEGER,
  CONSTRAINT "TillTile_place" CHECK ("position" IS NULL OR "position" >= 0)
);
COMMENT ON COLUMN "TillTile"."position" IS 'Its place before the best sellers. Empty: no tile.';

-- A return written down and not done yet. No stock and no money moved. `lines`: [{ id, quantity, goods, serials }] of the sale.
CREATE TABLE "HeldReturn" (
  "id" TEXT NOT NULL PRIMARY KEY, "orderId" TEXT NOT NULL REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "lines" JSONB NOT NULL, "reason" TEXT NOT NULL, "method" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'HELD', "heldById" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "endedById" TEXT, "endedAt" TIMESTAMP(3), "returnId" TEXT UNIQUE REFERENCES "ReturnRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "HeldReturn_state" CHECK ("status" IN ('HELD', 'DONE', 'DROPPED') AND ("status" = 'HELD') = ("endedAt" IS NULL) AND ("status" = 'DONE') = ("returnId" IS NOT NULL))
);
CREATE UNIQUE INDEX "HeldReturn_one" ON "HeldReturn"("orderId") WHERE "status" = 'HELD';
CREATE INDEX "HeldReturn_orderId_idx" ON "HeldReturn"("orderId");
CREATE INDEX "HeldReturn_status_createdAt_idx" ON "HeldReturn"("status", "createdAt");
