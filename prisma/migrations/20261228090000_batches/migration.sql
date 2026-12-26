-- Batches with their expiry dates (docs/decisions/007-batches-labels.md).
-- Each batch keeps how many of it are left. The source worked that out from the stock on hand every time, so a lot that
-- was sold out came back when new stock arrived without a lot, and moving stock to another place lost its expiry date.
ALTER TABLE "StockBatch" ADD COLUMN "remaining" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "StockBatch" ALTER COLUMN "remaining" DROP DEFAULT;
ALTER TABLE "StockBatch" ALTER COLUMN "locationId" SET NOT NULL;
ALTER TABLE "StockBatch" ADD CONSTRAINT "StockBatch_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockBatch" ADD CONSTRAINT "StockBatch_remaining" CHECK ("remaining" >= 0 AND "remaining" <= "receivedQty" AND ("closedAt" IS NULL OR "remaining" = 0));

-- The batches on a shelf never hold more than the shelf does.
CREATE FUNCTION stock_batch_fits() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE on_shelf int;
BEGIN
  SELECT "quantity" INTO on_shelf FROM "InventoryItem" WHERE "id" = NEW."inventoryId" FOR UPDATE;
  IF (SELECT sum("remaining") FROM "StockBatch" WHERE "inventoryId" = NEW."inventoryId") > on_shelf THEN
    RAISE EXCEPTION 'The batches cannot hold more than is on the shelf' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER "StockBatch_fits" AFTER INSERT OR UPDATE OF "remaining" ON "StockBatch" FOR EACH ROW WHEN (NEW."remaining" > 0) EXECUTE FUNCTION stock_batch_fits();

-- Whatever takes stock off a shelf (a sale, a transfer, a count) also takes it out of the batches: first what is in no
-- batch, then the batch that expires soonest.
CREATE FUNCTION inventory_uses_batches() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE too_many bigint;
BEGIN
  SELECT sum("remaining") - NEW."quantity" INTO too_many FROM "StockBatch" WHERE "inventoryId" = NEW."id" AND "remaining" > 0;
  IF too_many > 0 THEN
    UPDATE "StockBatch" b SET "remaining" = b."remaining" - LEAST(b."remaining", too_many - w.before)
      FROM (SELECT "id", COALESCE(sum("remaining") OVER (ORDER BY "expiresOn" NULLS LAST, "receivedOn", "id" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
        FROM "StockBatch" WHERE "inventoryId" = NEW."id" AND "remaining" > 0) w
      WHERE b."id" = w."id" AND w.before < too_many;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER "InventoryItem_uses_batches" AFTER UPDATE OF "quantity" ON "InventoryItem" FOR EACH ROW WHEN (NEW."quantity" < OLD."quantity") EXECUTE FUNCTION inventory_uses_batches();

-- What a transfer took out of which batch, so the lot and its expiry date arrive with it.
ALTER TABLE "InventoryTransferItem" ADD COLUMN "batches" JSONB;
CREATE OR REPLACE FUNCTION transfer_item_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT "status"::text INTO st FROM "InventoryTransfer" WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."transferId" ELSE NEW."transferId" END;
  IF st = 'DRAFT' THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  -- On its way: only how many arrived is filled in.
  IF st = 'IN_TRANSIT' AND TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."transferId", NEW."productId", NEW."variantId", NEW."quantity", NEW."batches") IS NOT DISTINCT FROM (OLD."id", OLD."transferId", OLD."productId", OLD."variantId", OLD."quantity", OLD."batches") THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'What a transfer sent cannot change' USING ERRCODE = 'P0001';
END $$;
