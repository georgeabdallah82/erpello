-- VAT, customer invoices, credit notes, payments and what customers owe (docs/decisions/020-invoices.md).

-- The company's VAT: its rate in hundredths of a percent, and whether the prices it sets already have it inside.
ALTER TABLE "CompanyProfile" ADD COLUMN "vatBps" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "pricesWithVat" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN "invoiceNote" TEXT,
  ADD CONSTRAINT "CompanyProfile_vat" CHECK ("vatBps" BETWEEN 0 AND 5000);

-- An invoice for goods takes them out of one location. Each line says its own VAT, so goods without VAT can be beside goods with it.
ALTER TABLE "CustomerInvoice" ADD COLUMN "locationId" TEXT REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD COLUMN "vatIncluded" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CustomerInvoiceLine" DROP CONSTRAINT "CustomerInvoiceLine_amounts", ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "variantId" TEXT, ADD COLUMN "packName" TEXT, ADD COLUMN "packSize" INTEGER, ADD COLUMN "measure" TEXT NOT NULL DEFAULT 'PIECE',
  ADD COLUMN "discountBps" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "vatBps" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "vatAmount" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "CustomerInvoiceLine_amounts" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "total" >= 0 AND "vatAmount" >= 0 AND "discountBps" BETWEEN 0 AND 10000 AND "vatBps" BETWEEN 0 AND 5000 AND ("packSize" IS NULL) = ("packName" IS NULL) AND "quantity" % COALESCE("packSize", 1) = 0);
-- `locationId`: where goods that came back were put. Empty when none did.
ALTER TABLE "CreditNote" ADD COLUMN "locationId" TEXT REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CreditNoteLine" DROP CONSTRAINT "CreditNoteLine_amounts", ADD COLUMN "invoiceLineId" TEXT REFERENCES "CustomerInvoiceLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD COLUMN "productId" TEXT, ADD COLUMN "variantId" TEXT, ADD COLUMN "measure" TEXT NOT NULL DEFAULT 'PIECE', ADD COLUMN "vatAmount" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "CreditNoteLine_amounts" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "total" >= 0 AND "vatAmount" >= 0);
CREATE INDEX "CreditNoteLine_invoiceLineId_idx" ON "CreditNoteLine"("invoiceLineId");

-- Never more taken back than was invoiced, and nothing off a voided invoice, whatever the code does.
CREATE FUNCTION credit_note_fits() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE i record;
BEGIN
  SELECT "total", "vatAmount", "voidedAt", "userId" INTO i FROM "CustomerInvoice" WHERE "id" = NEW."invoiceId" FOR UPDATE;
  IF i."voidedAt" IS NOT NULL OR i."userId" <> NEW."userId" OR NEW."total" + COALESCE((SELECT sum("total") FROM "CreditNote" WHERE "invoiceId" = NEW."invoiceId"), 0) > i."total"
    OR NEW."vatAmount" + COALESCE((SELECT sum("vatAmount") FROM "CreditNote" WHERE "invoiceId" = NEW."invoiceId"), 0) > i."vatAmount" THEN
    RAISE EXCEPTION 'A credit note cannot take back more than its invoice' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CreditNote_fits" BEFORE INSERT ON "CreditNote" FOR EACH ROW EXECUTE FUNCTION credit_note_fits();
CREATE FUNCTION credit_note_line_fits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."invoiceLineId" IS NOT NULL AND NEW."quantity" + COALESCE((SELECT sum("quantity") FROM "CreditNoteLine" WHERE "invoiceLineId" = NEW."invoiceLineId"), 0) > (SELECT "quantity" FROM "CustomerInvoiceLine" WHERE "id" = NEW."invoiceLineId") THEN
    RAISE EXCEPTION 'More comes back than was invoiced' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CreditNoteLine_fits" BEFORE INSERT ON "CreditNoteLine" FOR EACH ROW EXECUTE FUNCTION credit_note_line_fits();
CREATE FUNCTION invoice_void_fits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "CreditNote" WHERE "invoiceId" = NEW."id") THEN RAISE EXCEPTION 'An invoice with a credit note cannot be voided' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CustomerInvoice_credited" BEFORE UPDATE OF "voidedAt" ON "CustomerInvoice" FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL) EXECUTE FUNCTION invoice_void_fits();

-- The customer's account. A payment has a number and its own day. A wrong entry is voided, like a supplier's payment: it stays,
-- crossed out, and counts for nothing.
ALTER TABLE "CustomerAccountEntry" ADD COLUMN "number" TEXT, ADD COLUMN "onDay" DATE NOT NULL DEFAULT CURRENT_DATE, ADD COLUMN "reference" TEXT, ADD COLUMN "voidedAt" TIMESTAMP(3), ADD COLUMN "voidedById" TEXT, ADD COLUMN "voidReason" TEXT,
  ADD CONSTRAINT "CustomerAccountEntry_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
UPDATE "CustomerAccountEntry" SET "onDay" = "createdAt"::date;
CREATE UNIQUE INDEX "CustomerAccountEntry_number_key" ON "CustomerAccountEntry"("number");
CREATE OR REPLACE FUNCTION account_entry_keep_money() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'An account entry is never deleted; void it instead' USING ERRCODE = 'P0001'; END IF;
  IF (NEW."userId", NEW."type", NEW."amount", NEW."currency", NEW."invoiceId", NEW."createdAt", NEW."onDay", NEW."number", NEW."method", NEW."lbp", NEW."rate")
     IS DISTINCT FROM (OLD."userId", OLD."type", OLD."amount", OLD."currency", OLD."invoiceId", OLD."createdAt", OLD."onDay", OLD."number", OLD."method", OLD."lbp", OLD."rate") THEN
    RAISE EXCEPTION 'An account entry''s amount cannot change; add a correction instead' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."voidedAt" IS NOT NULL AND (NEW."voidedAt", NEW."voidedById", NEW."voidReason") IS DISTINCT FROM (OLD."voidedAt", OLD."voidedById", OLD."voidReason") THEN
    RAISE EXCEPTION 'This entry was already voided' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER "CustomerAccountEntry_keep_money" ON "CustomerAccountEntry";
CREATE TRIGGER "CustomerAccountEntry_keep_money" BEFORE UPDATE OR DELETE ON "CustomerAccountEntry" FOR EACH ROW EXECUTE FUNCTION account_entry_keep_money();
CREATE OR REPLACE FUNCTION refuse_closed_month() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d date;
BEGIN
  -- One branch per table: PL/pgSQL resolves every NEW."column" in an expression, so a single CASE naming another
  -- table's column fails on every insert.
  IF TG_TABLE_NAME = 'JournalEntry' THEN
    d := NEW."date";
  ELSIF TG_TABLE_NAME = 'CustomerAccountEntry' THEN
    d := NEW."onDay";
  ELSIF TG_TABLE_NAME = 'SupplierBill' OR TG_TABLE_NAME = 'CustomerInvoice' OR TG_TABLE_NAME = 'CreditNote' OR TG_TABLE_NAME = 'SupplierReturn' THEN
    d := NEW."issuedOn"::date;
  ELSE
    d := NEW."paidOn"::date;
  END IF;
  IF EXISTS (SELECT 1 FROM "AccountingPeriodClose" WHERE "month" = to_char(d, 'YYYY-MM')) THEN
    RAISE EXCEPTION 'The books for % are closed', to_char(d, 'YYYY-MM') USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CustomerAccountEntry_open_month" BEFORE INSERT ON "CustomerAccountEntry" FOR EACH ROW EXECUTE FUNCTION refuse_closed_month();
CREATE INDEX "InventoryMovement_referenceId_idx" ON "InventoryMovement"("referenceId");

-- As before, and also once it is on an invoice.
CREATE OR REPLACE FUNCTION product_measure_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE up int := measure_scale(NEW."measure"); down int := measure_scale(OLD."measure");
BEGIN
  IF EXISTS (SELECT 1 FROM "InventoryItem" i WHERE i."productId" = NEW."id" AND (i."quantity" <> 0 OR i."reserved" <> 0 OR EXISTS (SELECT 1 FROM "InventoryMovement" m WHERE m."inventoryId" = i."id") OR EXISTS (SELECT 1 FROM "StockTakeLine" l WHERE l."inventoryId" = i."id")))
    OR EXISTS (SELECT 1 FROM "PurchaseOrderItem" x WHERE x."productId" = NEW."id") OR EXISTS (SELECT 1 FROM "InventoryTransferItem" x WHERE x."productId" = NEW."id")
    OR EXISTS (SELECT 1 FROM "SupplierBillLine" x WHERE x."productId" = NEW."id") OR EXISTS (SELECT 1 FROM "OrderItem" x WHERE x."productId" = NEW."id") OR EXISTS (SELECT 1 FROM "CustomerInvoiceLine" x WHERE x."productId" = NEW."id") THEN
    RAISE EXCEPTION 'What a product is counted in cannot change once it was used' USING ERRCODE = 'P0001';
  END IF;
  UPDATE "InventoryItem" SET "lowStockThreshold" = LEAST("lowStockThreshold"::bigint * up / down, 1000000000) WHERE "productId" = NEW."id";
  UPDATE "ProductPack" SET "size" = LEAST(GREATEST("size"::bigint * up / down, 2), 10000000) WHERE "productId" = NEW."id";
  RETURN NEW;
END $$;
