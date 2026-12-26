-- Locations, transfers and stock takes (docs/decisions/006-stock.md).

-- Stock is always somewhere. The source also allowed "no location", which every screen had to treat as one more place.
ALTER TABLE "InventoryItem" ALTER COLUMN "locationId" SET NOT NULL;
ALTER TABLE "InventoryItem" DROP CONSTRAINT "InventoryItem_locationId_fkey";
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockTake" ALTER COLUMN "locationId" SET NOT NULL;

-- One row for each item in each location. A product without sizes has no variantId, and the old index took two empty
-- values for different ones, so the same product could get two rows in one place.
DROP INDEX "InventoryItem_productId_variantId_locationId_key";
CREATE UNIQUE INDEX "InventoryItem_productId_variantId_locationId_key" ON "InventoryItem"("productId", "variantId", "locationId") NULLS NOT DISTINCT;
-- What is promised to a customer is always on the shelf.
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_reserved_on_shelf" CHECK ("reserved" >= 0 AND "quantity" >= "reserved");
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_low_level" CHECK ("lowStockThreshold" >= 0);
CREATE INDEX "InventoryItem_locationId_idx" ON "InventoryItem"("locationId");

-- The history of stock: who, and never rewritten.
ALTER TABLE "InventoryMovement" ADD COLUMN "actorId" TEXT;
CREATE INDEX "InventoryMovement_inventoryId_createdAt_idx" ON "InventoryMovement"("inventoryId", "createdAt");
CREATE FUNCTION inventory_movement_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A stock movement is never changed or deleted; record another one' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "InventoryMovement_final" BEFORE UPDATE OR DELETE ON "InventoryMovement" FOR EACH ROW EXECUTE FUNCTION inventory_movement_final();

-- The company's first count, which the books take as opening stock and not as stock found.
ALTER TABLE "StockTake" ADD COLUMN "opening" BOOLEAN NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION stock_take_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stock takes are never deleted; cancel one instead' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'This stock take is % and cannot change', lower(OLD."status") USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."number", NEW."locationId", NEW."opening") IS DISTINCT FROM (OLD."number", OLD."locationId", OLD."opening") THEN
    RAISE EXCEPTION 'A stock take''s number, location and kind cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- A transfer has two different places, and once it has left, what was sent never changes.
ALTER TABLE "InventoryTransfer" ALTER COLUMN "fromLocationId" SET NOT NULL, ALTER COLUMN "toLocationId" SET NOT NULL;
ALTER TABLE "InventoryTransfer" DROP CONSTRAINT "InventoryTransfer_fromLocationId_fkey", DROP CONSTRAINT "InventoryTransfer_toLocationId_fkey";
ALTER TABLE "InventoryTransfer" ADD CONSTRAINT "InventoryTransfer_fromLocationId_fkey" FOREIGN KEY ("fromLocationId") REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryTransfer" ADD CONSTRAINT "InventoryTransfer_toLocationId_fkey" FOREIGN KEY ("toLocationId") REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryTransfer" ADD CONSTRAINT "InventoryTransfer_two_places" CHECK ("fromLocationId" <> "toLocationId");
ALTER TABLE "InventoryTransferItem" ADD CONSTRAINT "InventoryTransferItem_counts" CHECK ("quantity" > 0 AND "received" >= 0 AND "received" <= "quantity");
CREATE FUNCTION transfer_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Transfers are never deleted; cancel one instead' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" IN ('RECEIVED', 'CANCELLED') THEN
    RAISE EXCEPTION 'This transfer is % and cannot change', lower(OLD."status"::text) USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'IN_TRANSIT' AND (NEW."status" NOT IN ('IN_TRANSIT', 'RECEIVED', 'CANCELLED')
     OR (NEW."reference", NEW."fromLocationId", NEW."toLocationId") IS DISTINCT FROM (OLD."reference", OLD."fromLocationId", OLD."toLocationId")) THEN
    RAISE EXCEPTION 'A transfer on its way can only be received or sent back' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'IN_TRANSIT' AND NEW."status" = 'RECEIVED' THEN
    RAISE EXCEPTION 'A transfer is sent before it is received' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "InventoryTransfer_rules" BEFORE UPDATE OR DELETE ON "InventoryTransfer" FOR EACH ROW EXECUTE FUNCTION transfer_rules();
CREATE FUNCTION transfer_item_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT "status"::text INTO st FROM "InventoryTransfer" WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."transferId" ELSE NEW."transferId" END;
  IF st = 'DRAFT' THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  -- On its way: only how many arrived is filled in.
  IF st = 'IN_TRANSIT' AND TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."transferId", NEW."productId", NEW."variantId", NEW."quantity") IS NOT DISTINCT FROM (OLD."id", OLD."transferId", OLD."productId", OLD."variantId", OLD."quantity") THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'What a transfer sent cannot change' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "InventoryTransferItem_rules" BEFORE INSERT OR UPDATE OR DELETE ON "InventoryTransferItem" FOR EACH ROW EXECUTE FUNCTION transfer_item_rules();
