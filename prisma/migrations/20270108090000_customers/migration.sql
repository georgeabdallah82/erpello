-- Customers, their addresses and groups, and price lists (docs/decisions/019-customers.md).

-- Customers were kept among the people who sign in. They are not: a customer has no sign-in, often no email, and must never
-- become one of the company's own people. Any that are there move over with the same id.
CREATE TABLE "Customer" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "contact" TEXT,
  "phone" TEXT,
  -- The number in full, digits only (lib/phone.ts), to find it however it is written.
  "phoneKey" TEXT,
  "email" TEXT,
  "vatNumber" TEXT,
  "language" TEXT NOT NULL DEFAULT 'en',
  "notes" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "priceListId" TEXT REFERENCES "PriceList"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Customer_words" CHECK (btrim("name") <> '' AND btrim("code") <> '')
);
CREATE UNIQUE INDEX "Customer_code_key" ON "Customer" (lower("code"));
CREATE INDEX "Customer_phoneKey_idx" ON "Customer"("phoneKey");
CREATE INDEX "Customer_name_idx" ON "Customer"(lower("name"));
CREATE INDEX "Customer_priceListId_idx" ON "Customer"("priceListId");
INSERT INTO "Customer" ("id", "code", "name", "phone", "email", "active", "priceListId", "createdAt", "updatedAt")
  SELECT u."id", 'C-' || lpad((row_number() OVER (ORDER BY u."createdAt", u."id"))::text, 5, '0'), COALESCE(NULLIF(btrim(u."name"), ''), u."email"), u."phone", u."email", u."isActive", l."priceListId", u."createdAt", u."updatedAt"
  FROM "User" u LEFT JOIN "PriceListCustomer" l ON l."userId" = u."id" WHERE u."role" = 'CUSTOMER';
INSERT INTO "Counter" ("name", "value", "updatedAt") SELECT 'customer', count(*)::int, now() FROM "Customer" ON CONFLICT ("name") DO NOTHING;
-- The customer's own list is now on the customer.
DROP TABLE "PriceListCustomer";

-- Whatever names a customer now holds to it: one with any history can be turned off, never deleted.
ALTER TABLE "Address" DROP CONSTRAINT "Address_userId_fkey";
ALTER TABLE "Address" RENAME COLUMN "userId" TO "customerId";
ALTER TABLE "Address" ADD CONSTRAINT "Address_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- One name instead of a first and a last one: it is often a shop or a caretaker.
ALTER TABLE "Address" ADD COLUMN "name" TEXT, ADD COLUMN "notes" TEXT, ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "Address" SET "name" = NULLIF(btrim("firstName" || ' ' || "lastName"), '');
ALTER TABLE "Address" DROP COLUMN "firstName", DROP COLUMN "lastName";
UPDATE "Address" a SET "isDefault" = false WHERE a."isDefault" AND EXISTS (SELECT 1 FROM "Address" b WHERE b."customerId" = a."customerId" AND b."isDefault" AND b."id" < a."id");
CREATE UNIQUE INDEX "Address_one_usual" ON "Address"("customerId") WHERE "isDefault";
CREATE INDEX "Address_customerId_idx" ON "Address"("customerId");

ALTER TABLE "Order" DROP CONSTRAINT "Order_userId_fkey";
ALTER TABLE "Order" ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WalletTransaction" DROP CONSTRAINT "WalletTransaction_userId_fkey";
ALTER TABLE "WalletTransaction" ADD CONSTRAINT "WalletTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CoinTransaction" DROP CONSTRAINT "CoinTransaction_userId_fkey";
ALTER TABLE "CoinTransaction" ADD CONSTRAINT "CoinTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerAccount" ADD CONSTRAINT "CustomerAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CustomerAccountEntry" ADD CONSTRAINT "CustomerAccountEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerInvoice" ADD CONSTRAINT "CustomerInvoice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerQuote" ADD CONSTRAINT "CustomerQuote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RepeatInvoice" ADD CONSTRAINT "RepeatInvoice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DraftOrder" ADD CONSTRAINT "DraftOrder_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReturnRequest" ADD CONSTRAINT "ReturnRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GiftCard" ADD CONSTRAINT "GiftCard_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerTagMember" ADD CONSTRAINT "CustomerTagMember_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CustomerSegmentMember" ADD CONSTRAINT "CustomerSegmentMember_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Groups and lists are one by name, whatever the capitals.
CREATE UNIQUE INDEX "CustomerTag_value_lower" ON "CustomerTag" (lower("value"));
CREATE UNIQUE INDEX "PriceList_name_lower" ON "PriceList" (lower("name"));
ALTER TABLE "PriceList" ADD CONSTRAINT "PriceList_customerTagId_fkey" FOREIGN KEY ("customerTagId") REFERENCES "CustomerTag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PriceList" ADD CONSTRAINT "PriceList_discount" CHECK ("discountBps" BETWEEN 0 AND 9000);

-- A price on a list can be for one size, and for a pack of it, like a supplier's price.
DROP INDEX "PriceListItem_priceListId_productId_variantKey_key";
ALTER TABLE "PriceListItem" ADD COLUMN "variantId" TEXT, ADD COLUMN "packName" TEXT, ADD COLUMN "packSize" INTEGER, ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
UPDATE "PriceListItem" SET "variantId" = NULLIF("variantKey", '');
ALTER TABLE "PriceListItem" DROP COLUMN "variantKey";
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_pack" CHECK (("packName" IS NULL) = ("packSize" IS NULL) AND "packSize" >= 2);
CREATE UNIQUE INDEX "PriceListItem_one" ON "PriceListItem" ("priceListId", "productId", COALESCE("variantId", ''), COALESCE("packName", ''));
CREATE INDEX "PriceListItem_variantId_idx" ON "PriceListItem"("variantId");

-- A product counted in something else takes the packs in these prices along too.
CREATE OR REPLACE FUNCTION product_measure_prices() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "SupplierPrice" SET "packSize" = LEAST(GREATEST("packSize"::bigint * measure_scale(NEW."measure") / measure_scale(OLD."measure"), 2), 10000000) WHERE "productId" = NEW."id" AND "packSize" IS NOT NULL;
  UPDATE "PriceListItem" SET "packSize" = LEAST(GREATEST("packSize"::bigint * measure_scale(NEW."measure") / measure_scale(OLD."measure"), 2), 10000000) WHERE "productId" = NEW."id" AND "packSize" IS NOT NULL;
  RETURN NULL;
END $$;
