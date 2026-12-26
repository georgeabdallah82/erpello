-- What kind of supplier each is, and what each asks for what they sell (docs/decisions/018-supplier-prices.md).

ALTER TABLE "Supplier" ADD COLUMN "type" TEXT;

CREATE TABLE "SupplierPrice" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "supplierId" TEXT NOT NULL REFERENCES "Supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- Empty: the product itself, or every size that has no price of its own.
  "variantId" TEXT REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- The pack as it was when they gave the price. Once the product's is another one, the price is no longer used.
  "packName" TEXT,
  "packSize" INTEGER,
  -- Of one pack, or of a whole one (a piece, a kilo).
  "price" INTEGER NOT NULL,
  "supplierCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupplierPrice_pack" CHECK (("packName" IS NULL) = ("packSize" IS NULL) AND "packSize" >= 2),
  CONSTRAINT "SupplierPrice_price" CHECK ("price" BETWEEN 1 AND 1000000000)
);
-- One price for each way to buy an item from a supplier.
CREATE UNIQUE INDEX "SupplierPrice_one" ON "SupplierPrice" ("supplierId", "productId", COALESCE("variantId", ''), COALESCE("packName", ''));
CREATE INDEX "SupplierPrice_productId_idx" ON "SupplierPrice"("productId");
CREATE INDEX "SupplierPrice_variantId_idx" ON "SupplierPrice"("variantId");

-- A product counted in something else takes the packs in its prices along, like its own packs.
CREATE FUNCTION product_measure_prices() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "SupplierPrice" SET "packSize" = LEAST(GREATEST("packSize"::bigint * measure_scale(NEW."measure") / measure_scale(OLD."measure"), 2), 10000000) WHERE "productId" = NEW."id" AND "packSize" IS NOT NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER "Product_measure_prices" AFTER UPDATE OF "measure" ON "Product" FOR EACH ROW WHEN (OLD."measure" IS DISTINCT FROM NEW."measure") EXECUTE FUNCTION product_measure_prices();
