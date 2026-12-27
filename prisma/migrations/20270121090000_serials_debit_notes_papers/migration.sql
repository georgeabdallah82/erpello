-- Serial numbers, debit notes, and what is printed on each document (docs/decisions/028-serials-debit-notes-papers.md).

-- ---- Serial numbers ----
-- Goods where each piece has a number of its own: phones, machines. Only what is counted in pieces and kept in stock.
ALTER TABLE "Product" ADD COLUMN "serials" BOOLEAN NOT NULL DEFAULT false, ADD CONSTRAINT "Product_serials" CHECK (NOT "serials" OR ("measure" = 'PIECE' AND "trackInventory"));
-- One piece. ON_SHELF: on that shelf (`inventoryId`), and set aside for a delivery on its way (`deliveryId`). AWAY: between two locations.
-- OFF: lost, broken or sent back to the supplier. `ref`: the document that last moved it, as in InventoryMovement.
CREATE TABLE "SerialNumber" (
  "id" TEXT NOT NULL PRIMARY KEY, "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "variantId" TEXT REFERENCES "ProductVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "code" TEXT NOT NULL, "status" TEXT NOT NULL, "inventoryId" TEXT REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "deliveryId" TEXT REFERENCES "SalesDelivery"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "ref" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SerialNumber_code" CHECK (length("code") BETWEEN 1 AND 60 AND "code" = upper(btrim("code"))),
  CONSTRAINT "SerialNumber_place" CHECK ("status" IN ('ON_SHELF', 'SOLD', 'AWAY', 'OFF') AND ("status" = 'ON_SHELF') = ("inventoryId" IS NOT NULL) AND ("deliveryId" IS NULL OR "status" = 'ON_SHELF'))
);
CREATE UNIQUE INDEX "SerialNumber_productId_code_key" ON "SerialNumber"("productId", "code");
CREATE INDEX "SerialNumber_code_idx" ON "SerialNumber"("code");
CREATE INDEX "SerialNumber_inventoryId_idx" ON "SerialNumber"("inventoryId");
CREATE INDEX "SerialNumber_deliveryId_idx" ON "SerialNumber"("deliveryId");
CREATE INDEX "SerialNumber_ref_idx" ON "SerialNumber"("ref");
-- What happened to it, oldest first.
CREATE TABLE "SerialEvent" (
  "id" TEXT NOT NULL PRIMARY KEY, "serialId" TEXT NOT NULL REFERENCES "SerialNumber"("id") ON DELETE CASCADE ON UPDATE CASCADE, "kind" TEXT NOT NULL, "ref" TEXT, "customerId" TEXT REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "note" TEXT, "actorId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SerialEvent_kind" CHECK ("kind" IN ('ADDED', 'RECEIVED', 'SOLD', 'BACK', 'SENT', 'ARRIVED', 'SUPPLIER', 'OFF'))
);
CREATE INDEX "SerialEvent_serialId_createdAt_idx" ON "SerialEvent"("serialId", "createdAt");
CREATE INDEX "SerialEvent_customerId_idx" ON "SerialEvent"("customerId");
-- A shelf never has more numbers than pieces. Looked at when the save ends, whatever order it did things in.
CREATE FUNCTION serials_fit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE shelf TEXT := CASE WHEN TG_TABLE_NAME = 'InventoryItem' THEN to_jsonb(NEW)->>'id' ELSE to_jsonb(NEW)->>'inventoryId' END;
BEGIN
  IF (SELECT count(*) FROM "SerialNumber" WHERE "inventoryId" = shelf) > (SELECT "quantity" FROM "InventoryItem" WHERE "id" = shelf) THEN RAISE EXCEPTION 'More serial numbers than pieces on shelf %', shelf USING ERRCODE = 'check_violation'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "SerialNumber_fit" AFTER INSERT OR UPDATE OF "inventoryId" ON "SerialNumber" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."inventoryId" IS NOT NULL) EXECUTE FUNCTION serials_fit();
CREATE CONSTRAINT TRIGGER "InventoryItem_serials_fit" AFTER UPDATE OF "quantity" ON "InventoryItem" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."quantity" < OLD."quantity") EXECUTE FUNCTION serials_fit();
-- The numbers as the document shows them.
ALTER TABLE "OrderItem" ADD COLUMN "serials" TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE "CustomerInvoiceLine" ADD COLUMN "serials" TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE "SalesDeliveryLine" ADD COLUMN "serials" TEXT[] NOT NULL DEFAULT '{}';

-- ---- Debit notes ----
-- To a customer: more to pay, with no goods. It is an invoice in everything but its name and its number, so it is owed, paid, printed and posted as one.
ALTER TABLE "CustomerInvoice" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'INVOICE', ADD COLUMN "forInvoiceId" TEXT REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CustomerInvoice_kind" CHECK (("kind" = 'INVOICE' AND "forInvoiceId" IS NULL) OR ("kind" = 'DEBIT_NOTE' AND "locationId" IS NULL AND "notes" IS NOT NULL));
CREATE INDEX "CustomerInvoice_forInvoiceId_idx" ON "CustomerInvoice"("forInvoiceId");
-- To a supplier: an amount off their bill, with no goods sent back.
ALTER TABLE "SupplierReturn" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'GOODS', ADD CONSTRAINT "SupplierReturn_kind" CHECK ("kind" = 'GOODS' OR ("kind" = 'AMOUNT' AND "locationId" IS NULL));

-- ---- Printed documents ----
ALTER TABLE "CompanyProfile" ADD COLUMN "paperSize" TEXT NOT NULL DEFAULT 'A4', ADD COLUMN "paperLogo" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN "paperColor" TEXT NOT NULL DEFAULT '#000000',
  ADD CONSTRAINT "CompanyProfile_paper" CHECK ("paperSize" IN ('A4', 'A5') AND "paperColor" ~ '^#[0-9a-f]{6}$');
-- One kind of document (lib/papers.ts), where the company changed something. `kind` is also the name of its counter.
CREATE TABLE "PaperSetting" (
  "kind" TEXT NOT NULL PRIMARY KEY, "companyId" INTEGER NOT NULL DEFAULT 1 REFERENCES "CompanyProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE, "prefix" TEXT, "title" TEXT, "titleAr" TEXT, "note" TEXT, "noteAr" TEXT, "signatures" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaperSetting_prefix" CHECK ("prefix" IS NULL OR "prefix" ~ '^[A-Z0-9](-?[A-Z0-9]){0,9}$')
);
CREATE UNIQUE INDEX "PaperSetting_prefix_key" ON "PaperSetting"("prefix");
