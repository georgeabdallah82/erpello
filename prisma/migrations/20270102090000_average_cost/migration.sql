-- Average cost for each size, and the books' stock always equal to pieces x cost (docs/decisions/012-average-cost.md).

-- A size's own cost. Empty: the product's.
ALTER TABLE "ProductVariant" ADD COLUMN "costPrice" INTEGER;
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_costPrice_not_negative" CHECK ("costPrice" IS NULL OR "costPrice" >= 0);

-- What a change of cost did to the value of the stock, and how much of that is opening stock (the owner's).
ALTER TABLE "ProductCostChange" ADD COLUMN "variantId" TEXT, ADD COLUMN "valueChange" BIGINT NOT NULL DEFAULT 0, ADD COLUMN "openingValue" BIGINT NOT NULL DEFAULT 0;

-- The pieces a cost covers, on the shelves and on their way between two: a size's, or for a product its own and those of
-- the sizes without a cost of their own.
CREATE FUNCTION cost_pieces(product text, size text) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT COALESCE(sum(x.n), 0)::bigint FROM (
    SELECT i."productId", i."variantId", i."quantity"::bigint AS n FROM "InventoryItem" i WHERE i."productId" = product
    UNION ALL SELECT i."productId", i."variantId", i."quantity" FROM "InventoryTransferItem" i JOIN "InventoryTransfer" t ON t."id" = i."transferId" WHERE t."status" = 'IN_TRANSIT' AND i."productId" = product
  ) x LEFT JOIN "ProductVariant" v ON v."id" = x."variantId"
  WHERE CASE WHEN size IS NULL THEN x."variantId" IS NULL OR v."costPrice" IS NULL ELSE x."variantId" = size END
$$;

-- Writes one line of cost history. The stock was worth pieces x old cost, plus what a delivery just brought at its own
-- price; now it is worth pieces x new cost. The difference is what the books post. Stock with no cost is worth nothing
-- until it has one; what was counted as opening stock meanwhile is then the owner's.
CREATE FUNCTION record_cost_change(product text, size text, old_cost integer, new_cost integer, why text, ref text, received integer, received_value bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  pieces bigint := cost_pieces(product, size);
  before_it bigint := pieces - COALESCE(received, 0);
  change bigint := pieces * COALESCE(new_cost, 0) - before_it * COALESCE(old_cost, 0) - COALESCE(received_value, 0);
  opening bigint := 0;
  since timestamp;
BEGIN
  IF why = 'receipt' AND change = 0 AND old_cost IS NOT DISTINCT FROM new_cost THEN RETURN; END IF;
  IF old_cost IS NULL AND new_cost IS NOT NULL AND before_it > 0 THEN
    SELECT max(c."createdAt") INTO since FROM "ProductCostChange" c WHERE c."productId" = product AND (c."variantId" IS NULL OR c."variantId" = size);
    SELECT COALESCE(sum(m."quantity"), 0) INTO opening FROM "InventoryMovement" m JOIN "InventoryItem" i ON i."id" = m."inventoryId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId"
      WHERE i."productId" = product AND CASE WHEN size IS NULL THEN i."variantId" IS NULL OR v."costPrice" IS NULL ELSE i."variantId" = size END
        AND m."unitCost" IS NULL AND m."referenceId" LIKE 'opening:%' AND (since IS NULL OR m."createdAt" >= since);
    opening := LEAST(GREATEST(opening, 0), before_it) * new_cost;
  END IF;
  INSERT INTO "ProductCostChange" ("id", "productId", "variantId", "oldCost", "newCost", "source", "reference", "quantityOnHand", "quantityReceived", "receivedUnitCost", "valueChange", "openingValue")
  VALUES (gen_random_uuid()::text, product, size, old_cost, new_cost, why, ref, before_it, received, CASE WHEN received > 0 THEN round(received_value::numeric / received) END, change, opening);
END $$;

-- A delivery (lib/costs.ts) writes its own lines, because it also knows what arrived. Any other change of a cost, from
-- any screen, file or script, is written by the database.
CREATE OR REPLACE FUNCTION product_cost_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.cost_source', true) = 'receipt' THEN RETURN NEW; END IF;
  PERFORM record_cost_change(NEW."id", NULL, CASE WHEN TG_OP = 'UPDATE' THEN OLD."costPrice" END, NEW."costPrice", 'edit', NULL, NULL, NULL);
  RETURN NEW;
END $$;
CREATE FUNCTION variant_cost_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  shared integer;
  old_cost integer;
BEGIN
  IF current_setting('app.cost_source', true) = 'receipt' THEN RETURN NEW; END IF;
  -- Whoever moves stock holds the product (lib/stock.ts), so nothing moves between counting the pieces and saving.
  SELECT "costPrice" INTO shared FROM "Product" WHERE "id" = NEW."productId" FOR NO KEY UPDATE;
  old_cost := COALESCE(CASE WHEN TG_OP = 'UPDATE' THEN OLD."costPrice" END, shared);
  IF old_cost IS DISTINCT FROM COALESCE(NEW."costPrice", shared) THEN
    PERFORM record_cost_change(NEW."productId", NEW."id", old_cost, COALESCE(NEW."costPrice", shared), 'edit', NULL, NULL, NULL);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ProductVariant_cost_history_insert" AFTER INSERT ON "ProductVariant" FOR EACH ROW WHEN (NEW."costPrice" IS NOT NULL) EXECUTE FUNCTION variant_cost_history();
CREATE TRIGGER "ProductVariant_cost_history_update" AFTER UPDATE OF "costPrice" ON "ProductVariant" FOR EACH ROW WHEN (OLD."costPrice" IS DISTINCT FROM NEW."costPrice") EXECUTE FUNCTION variant_cost_history();

-- Until today a delivery didn't fill in a missing cost. Those items start at what their deliveries cost on average; every
-- other cost stays as it is. The setting keeps the triggers quiet: the lines are written below.
SELECT set_config('app.cost_source', 'receipt', false);
CREATE TEMP TABLE start_cost AS
  SELECT i."productId" AS product, i."variantId" AS size, round(sum(m."quantity"::numeric * m."unitCost") / sum(m."quantity"))::int AS cost
  FROM "InventoryMovement" m JOIN "InventoryItem" i ON i."id" = m."inventoryId" JOIN "Product" p ON p."id" = i."productId" WHERE m."type" = 'RECEIPT' AND m."unitCost" IS NOT NULL AND p."costPrice" IS NULL GROUP BY 1, 2 HAVING sum(m."quantity") > 0;
UPDATE "ProductVariant" v SET "costPrice" = s.cost FROM start_cost s WHERE v."id" = s.size;
UPDATE "Product" p SET "costPrice" = s.cost FROM start_cost s WHERE p."id" = s.product AND s.size IS NULL;
SELECT set_config('app.cost_source', '', false);

-- A changed cost, or a delivery at another price, left the books' stock where it was. One line for each item brings it to
-- pieces x cost.
INSERT INTO "ProductCostChange" ("id", "productId", "variantId", "oldCost", "newCost", "source", "quantityOnHand", "valueChange", "openingValue")
SELECT gen_random_uuid()::text, x.product, x.size, CASE WHEN NOT x.filled THEN x.cost END, x.cost, 'start', x.pieces, x.pieces * COALESCE(x.cost, 0) - x.booked, x.opening * COALESCE(x.cost, 0)
FROM (
  SELECT i.product, i.size, COALESCE(v."costPrice", p."costPrice") AS cost, i.pieces, COALESCE(m.booked, 0) AS booked, LEAST(GREATEST(COALESCE(m.opening, 0), 0), GREATEST(i.pieces, 0)) AS opening,
    EXISTS (SELECT 1 FROM start_cost s WHERE s.product = i.product AND s.size IS NOT DISTINCT FROM i.size) AS filled
  FROM (SELECT y.product, y.size, sum(y.n)::bigint AS pieces FROM (
      SELECT "productId" AS product, "variantId" AS size, "quantity"::bigint AS n FROM "InventoryItem"
      UNION ALL SELECT i."productId", i."variantId", i."quantity" FROM "InventoryTransferItem" i JOIN "InventoryTransfer" t ON t."id" = i."transferId" WHERE t."status" = 'IN_TRANSIT') y GROUP BY 1, 2) i
    JOIN "Product" p ON p."id" = i.product LEFT JOIN "ProductVariant" v ON v."id" = i.size
    LEFT JOIN (
      SELECT i."productId" AS product, i."variantId" AS size, (COALESCE(sum(m."quantity"::bigint * m."unitCost") FILTER (WHERE m."type" IN ('ADJUSTMENT', 'DAMAGE', 'RECEIPT', 'RETURN')), 0) + COALESCE(sum(l.value), 0))::bigint AS booked,
        COALESCE(sum(m."quantity") FILTER (WHERE m."unitCost" IS NULL AND m."referenceId" LIKE 'opening:%' AND l.value IS NULL), 0)::bigint AS opening
      FROM "InventoryMovement" m JOIN "InventoryItem" i ON i."id" = m."inventoryId" LEFT JOIN (
        SELECT e."documentKey" AS key, sum(j."debit"::bigint - j."credit") AS value FROM "JournalEntry" e JOIN "JournalLine" j ON j."entryId" = e."id" JOIN "LedgerAccount" a ON a."id" = j."accountId" WHERE a."systemKey" = 'stock' AND e."documentKey" LIKE 'latecost:%' GROUP BY 1
      ) l ON l.key = 'latecost:' || m."id" GROUP BY 1, 2
    ) m ON m.product = i.product AND m.size IS NOT DISTINCT FROM i.size
) x WHERE x.filled OR x.pieces * COALESCE(x.cost, 0) <> x.booked;
DROP TABLE start_cost;
