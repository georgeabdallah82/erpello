-- What the normal price of a product, or of one of its sizes, was before and after each change (docs/decisions/029-reports.md).
-- Written by the database, so no way of changing a price misses it. Who changed it is in the activity log.
CREATE TABLE "ProductPriceChange" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "variantId" TEXT,
  "oldPrice" INTEGER,
  "newPrice" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductPriceChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProductPriceChange_productId_createdAt_idx" ON "ProductPriceChange"("productId", "createdAt");
CREATE INDEX "ProductPriceChange_createdAt_idx" ON "ProductPriceChange"("createdAt");
CREATE INDEX "ProductPriceChange_variantId_idx" ON "ProductPriceChange"("variantId");
ALTER TABLE "ProductPriceChange" ADD CONSTRAINT "ProductPriceChange_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductPriceChange" ADD CONSTRAINT "ProductPriceChange_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE FUNCTION product_price_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "ProductPriceChange" ("id", "productId", "oldPrice", "newPrice") VALUES (gen_random_uuid()::text, NEW."id", OLD."basePrice", NEW."basePrice");
  RETURN NEW;
END $$;
CREATE FUNCTION variant_price_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "ProductPriceChange" ("id", "productId", "variantId", "oldPrice", "newPrice") VALUES (gen_random_uuid()::text, NEW."productId", NEW."id", OLD."price", NEW."price");
  RETURN NEW;
END $$;
CREATE TRIGGER "Product_price_history" AFTER UPDATE OF "basePrice" ON "Product" FOR EACH ROW WHEN (OLD."basePrice" IS DISTINCT FROM NEW."basePrice") EXECUTE FUNCTION product_price_history();
CREATE TRIGGER "ProductVariant_price_history" AFTER UPDATE OF "price" ON "ProductVariant" FOR EACH ROW WHEN (OLD."price" IS DISTINCT FROM NEW."price") EXECUTE FUNCTION variant_price_history();

-- A line of history is never changed. It goes only with its product.
CREATE FUNCTION price_history_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'The history of a price is never changed' USING ERRCODE = 'P0001'; END $$;
CREATE TRIGGER "ProductPriceChange_final" BEFORE UPDATE ON "ProductPriceChange" FOR EACH ROW EXECUTE FUNCTION price_history_final();
