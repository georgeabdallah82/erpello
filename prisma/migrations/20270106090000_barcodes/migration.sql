-- More barcodes for one item, and barcodes on its packs (docs/decisions/017-barcodes.md). The main one stays where it is.

CREATE TABLE "ProductBarcode" (
  "code" TEXT NOT NULL PRIMARY KEY,
  "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "variantId" TEXT REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- The pack it is printed on. Empty: on the piece itself.
  "packName" TEXT,
  CONSTRAINT "ProductBarcode_code" CHECK ("code" <> '' AND "code" = btrim("code") AND length("code") <= 120),
  CONSTRAINT "ProductBarcode_productId_packName_fkey" FOREIGN KEY ("productId", "packName") REFERENCES "ProductPack"("productId", "name") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ProductBarcode_productId_idx" ON "ProductBarcode"("productId");
CREATE INDEX "ProductBarcode_variantId_idx" ON "ProductBarcode"("variantId");
