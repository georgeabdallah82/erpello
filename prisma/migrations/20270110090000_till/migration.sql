-- The till: registers, shifts, sales with VAT, returns, and every dollar and pound in the drawer (docs/decisions/021-till.md).
-- No company has used any of these tables yet, so new columns can be required.

-- The company's own rules for the till. Money is in cents; `tillStep`: the smallest note in pounds.
ALTER TABLE "CompanyProfile" ADD COLUMN "tillDiscount" INTEGER NOT NULL DEFAULT 10, ADD COLUMN "tillReturn" INTEGER NOT NULL DEFAULT 2500, ADD COLUMN "tillDifference" INTEGER NOT NULL DEFAULT 100, ADD COLUMN "tillStep" INTEGER NOT NULL DEFAULT 1000, ADD COLUMN "receiptNote" TEXT,
  ADD CONSTRAINT "CompanyProfile_till" CHECK ("tillDiscount" BETWEEN 0 AND 100 AND "tillReturn" >= 0 AND "tillDifference" >= 0 AND "tillStep" BETWEEN 1 AND 1000000);

-- A register stands in one location, and sells from its stock.
ALTER TABLE "PosRegister" ADD COLUMN "locationId" TEXT NOT NULL REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- `difference`: what the drawer was over (+) or short (-) at closing, dollars and pounds together, in cents.
ALTER TABLE "PosShift" ALTER COLUMN "terminalId" DROP NOT NULL, ADD COLUMN "number" TEXT NOT NULL, ADD COLUMN "difference" INTEGER, ADD COLUMN "clientRef" TEXT,
  ADD CONSTRAINT "PosShift_amounts" CHECK ("openingUsd" >= 0 AND "openingLbp" >= 0 AND COALESCE("countedUsd", 0) >= 0 AND COALESCE("countedLbp", 0) >= 0),
  ADD CONSTRAINT "PosShift_state" CHECK ("status" IN ('OPEN', 'CLOSED') AND ("status" = 'OPEN') = ("registerOpenKey" IS NOT NULL) AND ("status" = 'OPEN') = ("cashierOpenKey" IS NOT NULL) AND ("status" = 'CLOSED') = ("closedAt" IS NOT NULL)),
  ADD CONSTRAINT "PosShift_closed" CHECK ("status" = 'OPEN' OR ("countedUsd" IS NOT NULL AND "countedLbp" IS NOT NULL AND "expectedUsd" IS NOT NULL AND "expectedLbp" IS NOT NULL AND "difference" IS NOT NULL));
CREATE UNIQUE INDEX "PosShift_number_key" ON "PosShift"("number");
CREATE UNIQUE INDEX "PosShift_clientRef_key" ON "PosShift"("clientRef");
-- `value`: what it is worth in cents, pounds at the day's rate.
ALTER TABLE "PosCashMovement" ADD COLUMN "value" INTEGER NOT NULL, ADD COLUMN "rate" INTEGER, ADD COLUMN "clientRef" TEXT,
  ADD CONSTRAINT "PosCashMovement_kind" CHECK ("type" IN ('CASH_IN', 'PETTY_CASH', 'DEPOSIT', 'WITHDRAWAL') AND "currency" IN ('USD', 'LBP') AND "amount" <> 0 AND ("amount" > 0) = ("type" = 'CASH_IN') AND ("currency" = 'LBP') = ("rate" IS NOT NULL) AND ("currency" = 'LBP' OR "value" = "amount"));
CREATE UNIQUE INDEX "PosCashMovement_clientRef_key" ON "PosCashMovement"("clientRef");
ALTER TABLE "PosExchangeRate" ADD CONSTRAINT "PosExchangeRate_range" CHECK ("lbpPerUsd" BETWEEN 1000 AND 10000000);

-- A sale is an order done on the spot, with the VAT of each line.
ALTER TABLE "Order" ALTER COLUMN "email" SET DEFAULT '', ALTER COLUMN "shippingAddressJson" SET DEFAULT '{}', ADD COLUMN "locationId" TEXT REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD COLUMN "vatBps" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "vatIncluded" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN "approvedById" TEXT,
  ADD CONSTRAINT "Order_posShiftId_fkey" FOREIGN KEY ("posShiftId") REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Order_till" CHECK ("channel" IS DISTINCT FROM 'pos' OR ("posShiftId" IS NOT NULL AND "cashierId" IS NOT NULL AND "locationId" IS NOT NULL AND "grandTotal" > 0 AND "taxTotal" >= 0 AND "discountTotal" >= 0));
-- `listPrice`: what it should have cost; `discount`: this line's part of what was taken off the whole sale.
ALTER TABLE "OrderItem" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "packName" TEXT, ADD COLUMN "packSize" INTEGER, ADD COLUMN "measure" TEXT NOT NULL DEFAULT 'PIECE', ADD COLUMN "listPrice" INTEGER, ADD COLUMN "discount" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "vatBps" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "vatAmount" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "OrderItem_amounts" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "totalPrice" >= 0 AND "discount" >= 0 AND "vatAmount" >= 0 AND "vatBps" BETWEEN 0 AND 5000 AND ("packSize" IS NULL) = ("packName" IS NULL) AND "quantity" % COALESCE("packSize", 1) = 0);
CREATE INDEX "OrderItem_orderId_idx" ON "OrderItem"("orderId");
ALTER TABLE "ReturnRequest" ADD COLUMN "number" TEXT, ADD COLUMN "locationId" TEXT REFERENCES "StoreLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD COLUMN "vatAmount" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "ReturnRequest_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ReturnRequest_posShiftId_fkey" FOREIGN KEY ("posShiftId") REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "ReturnRequest_number_key" ON "ReturnRequest"("number");
ALTER TABLE "ReturnItem" ADD COLUMN "total" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "vatAmount" INTEGER NOT NULL DEFAULT 0, ADD CONSTRAINT "ReturnItem_amounts" CHECK ("quantity" > 0 AND "total" >= 0 AND "vatAmount" >= 0);
CREATE INDEX "ReturnItem_orderItemId_idx" ON "ReturnItem"("orderItemId");

-- How each sale was paid and each return given back, one row per kind of money. `amount`: cents, + in and - out (change, refunds).
-- `lbp`: the pounds themselves. ACCOUNT is on the customer's account: no money moved.
CREATE TABLE "TillPayment" (
  "id" TEXT NOT NULL PRIMARY KEY, "shiftId" TEXT NOT NULL REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "orderId" TEXT REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "returnId" TEXT REFERENCES "ReturnRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "method" TEXT NOT NULL, "amount" INTEGER NOT NULL, "lbp" INTEGER, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TillPayment_of" CHECK (("orderId" IS NULL) <> ("returnId" IS NULL)),
  CONSTRAINT "TillPayment_method" CHECK ("method" IN ('CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER', 'ACCOUNT') AND ("method" = 'CASH_LBP') = ("lbp" IS NOT NULL)),
  CONSTRAINT "TillPayment_amount" CHECK ("amount" <> 0 AND ("returnId" IS NULL OR "amount" < 0))
);
CREATE INDEX "TillPayment_shiftId_idx" ON "TillPayment"("shiftId");
CREATE INDEX "TillPayment_orderId_idx" ON "TillPayment"("orderId");
CREATE INDEX "TillPayment_returnId_idx" ON "TillPayment"("returnId");

-- What happened at the till is never changed or deleted: a wrong sale is returned.
CREATE FUNCTION till_final() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE till boolean := true;
BEGIN
  IF TG_TABLE_NAME = 'OrderItem' THEN till := EXISTS (SELECT 1 FROM "Order" WHERE "id" = OLD."orderId" AND "channel" = 'pos');
  ELSIF TG_TABLE_NAME = 'ReturnItem' THEN till := EXISTS (SELECT 1 FROM "ReturnRequest" WHERE "id" = OLD."returnRequestId" AND "posShiftId" IS NOT NULL);
  ELSIF TG_TABLE_NAME = 'Order' THEN till := OLD."channel" IS NOT DISTINCT FROM 'pos' AND (TG_OP = 'DELETE' OR to_jsonb(NEW) - '{status,paymentStatus,updatedAt}'::text[] <> to_jsonb(OLD) - '{status,paymentStatus,updatedAt}'::text[]);
  ELSIF TG_TABLE_NAME = 'ReturnRequest' THEN till := OLD."posShiftId" IS NOT NULL;
  ELSIF TG_TABLE_NAME = 'PosShift' THEN till := TG_OP = 'DELETE' OR OLD."status" = 'CLOSED' OR (NEW."openingUsd", NEW."openingLbp", NEW."registerId", NEW."openedAt", NEW."number") IS DISTINCT FROM (OLD."openingUsd", OLD."openingLbp", OLD."registerId", OLD."openedAt", OLD."number");
  END IF;
  IF till THEN RAISE EXCEPTION 'What was done at the till cannot be changed (%)', TG_TABLE_NAME USING ERRCODE = 'P0001'; END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "Order_till_final" BEFORE UPDATE OR DELETE ON "Order" FOR EACH ROW EXECUTE FUNCTION till_final();
CREATE TRIGGER "OrderItem_till_final" BEFORE UPDATE OR DELETE ON "OrderItem" FOR EACH ROW EXECUTE FUNCTION till_final();
CREATE TRIGGER "ReturnRequest_till_final" BEFORE UPDATE OR DELETE ON "ReturnRequest" FOR EACH ROW EXECUTE FUNCTION till_final();
CREATE TRIGGER "ReturnItem_till_final" BEFORE UPDATE OR DELETE ON "ReturnItem" FOR EACH ROW EXECUTE FUNCTION till_final();
CREATE TRIGGER "PosShift_till_final" BEFORE UPDATE OR DELETE ON "PosShift" FOR EACH ROW EXECUTE FUNCTION till_final();
CREATE TRIGGER "PosCashMovement_till_final" BEFORE UPDATE OR DELETE ON "PosCashMovement" FOR EACH ROW EXECUTE FUNCTION till_final();
CREATE TRIGGER "TillPayment_till_final" BEFORE UPDATE OR DELETE ON "TillPayment" FOR EACH ROW EXECUTE FUNCTION till_final();
CREATE TRIGGER "PosExchangeRate_till_final" BEFORE UPDATE OR DELETE ON "PosExchangeRate" FOR EACH ROW EXECUTE FUNCTION till_final();

-- Money only moves in an open drawer.
CREATE FUNCTION till_open() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."shiftId" IS NOT NULL AND (SELECT "status" FROM "PosShift" WHERE "id" = NEW."shiftId" FOR SHARE) IS DISTINCT FROM 'OPEN' THEN RAISE EXCEPTION 'This till is closed' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "TillPayment_open" BEFORE INSERT ON "TillPayment" FOR EACH ROW EXECUTE FUNCTION till_open();
CREATE TRIGGER "PosCashMovement_open" BEFORE INSERT ON "PosCashMovement" FOR EACH ROW EXECUTE FUNCTION till_open();
CREATE TRIGGER "CustomerAccountEntry_till_open" BEFORE INSERT ON "CustomerAccountEntry" FOR EACH ROW EXECUTE FUNCTION till_open();

-- Looked at when the save ends: the lines, the VAT and the money of a sale or a return agree to the cent.
CREATE FUNCTION till_adds_up() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o record; r record; ok boolean := true; own text := to_jsonb(NEW)->>'orderId'; back text := to_jsonb(NEW)->>'returnId';
BEGIN
  IF TG_TABLE_NAME = 'Order' THEN own := NEW."id"; ELSIF TG_TABLE_NAME = 'ReturnRequest' THEN own := NULL; back := NEW."id"; END IF;
  IF back IS NOT NULL THEN
    SELECT x.*, y."vatIncluded" INTO r FROM "ReturnRequest" x JOIN "Order" y ON y."id" = x."orderId" WHERE x."id" = back;
    IF r."posShiftId" IS NOT NULL THEN
      SELECT COALESCE(sum("total"), 0) + CASE WHEN r."vatIncluded" THEN 0 ELSE r."vatAmount" END = r."refundAmount" AND COALESCE(sum("vatAmount"), 0) = r."vatAmount" INTO ok FROM "ReturnItem" WHERE "returnRequestId" = back;
      ok := ok AND r."refundAmount" = COALESCE((SELECT -sum("amount") FROM "TillPayment" WHERE "returnId" = back), 0);
    END IF;
  ELSE
    SELECT * INTO o FROM "Order" WHERE "id" = own;
    IF o."channel" = 'pos' THEN
      SELECT COALESCE(sum("totalPrice"), 0) + CASE WHEN o."vatIncluded" THEN 0 ELSE o."taxTotal" END = o."grandTotal" AND COALESCE(sum("vatAmount"), 0) = o."taxTotal" AND COALESCE(sum("discount"), 0) = o."discountTotal" INTO ok FROM "OrderItem" WHERE "orderId" = own;
      ok := ok AND o."grandTotal" = COALESCE((SELECT sum("amount") FROM "TillPayment" WHERE "orderId" = own), 0);
    END IF;
  END IF;
  IF NOT ok THEN RAISE EXCEPTION 'A sale or return at the till does not add up' USING ERRCODE = 'P0001'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "Order_adds_up" AFTER INSERT ON "Order" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION till_adds_up();
CREATE CONSTRAINT TRIGGER "ReturnRequest_adds_up" AFTER INSERT ON "ReturnRequest" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION till_adds_up();
CREATE CONSTRAINT TRIGGER "TillPayment_adds_up" AFTER INSERT ON "TillPayment" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION till_adds_up();
CREATE CONSTRAINT TRIGGER "OrderItem_adds_up" AFTER INSERT ON "OrderItem" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION till_adds_up();

-- Never more back than was sold.
CREATE FUNCTION return_item_fits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "posShiftId" FROM "ReturnRequest" WHERE "id" = NEW."returnRequestId") IS NOT NULL AND (NOT EXISTS (SELECT 1 FROM "OrderItem" i JOIN "ReturnRequest" r ON r."orderId" = i."orderId" WHERE i."id" = NEW."orderItemId" AND r."id" = NEW."returnRequestId")
    OR NEW."quantity" + COALESCE((SELECT sum(x."quantity") FROM "ReturnItem" x JOIN "ReturnRequest" r ON r."id" = x."returnRequestId" WHERE x."orderItemId" = NEW."orderItemId" AND r."status" NOT IN ('REJECTED', 'CANCELLED')), 0) > (SELECT "quantity" FROM "OrderItem" WHERE "id" = NEW."orderItemId" FOR UPDATE)) THEN
    RAISE EXCEPTION 'More comes back than was sold' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ReturnItem_fits" BEFORE INSERT ON "ReturnItem" FOR EACH ROW EXECUTE FUNCTION return_item_fits();
