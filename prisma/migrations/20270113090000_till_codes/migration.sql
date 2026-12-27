-- Discount codes, gift cards, and sales made while the internet was down (docs/decisions/026-till-codes-offline.md).
-- The old tables for codes, cards and loyalty coins came with the first migration and no screen of Erpello ever wrote to them. They
-- are replaced only while they are empty; one with a row stops this migration and changes nothing.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "Coupon") OR EXISTS (SELECT 1 FROM "GiftCard") OR EXISTS (SELECT 1 FROM "CoinTransaction") THEN RAISE EXCEPTION 'The old codes, gift cards or coins are not empty'; END IF;
END $$;
DROP TABLE "CoinTransaction";
DROP TABLE "GiftCard";
DROP TABLE "Coupon";
DROP TYPE "GiftCardStatus";
DROP TYPE "DiscountScope";
DROP TYPE "DiscountType";

-- Both are off until the company turns them on.
ALTER TABLE "CompanyProfile" ADD COLUMN "tillCodes" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "tillGiftCards" BOOLEAN NOT NULL DEFAULT false;

-- A code takes a percentage (in hundredths) or an amount off a whole sale. How often it was used is counted from the sales.
CREATE TABLE "Coupon" (
  "id" TEXT NOT NULL PRIMARY KEY, "code" TEXT NOT NULL, "percentBps" INTEGER, "amount" INTEGER, "minTotal" INTEGER NOT NULL DEFAULT 0, "maxUses" INTEGER, "oncePerCustomer" BOOLEAN NOT NULL DEFAULT false,
  "startsOn" DATE, "endsOn" DATE, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Coupon_code" CHECK ("code" ~ '^[A-Z0-9-]{3,30}$'),
  CONSTRAINT "Coupon_off" CHECK (("percentBps" IS NULL) <> ("amount" IS NULL) AND COALESCE("percentBps", 1) BETWEEN 1 AND 10000 AND COALESCE("amount", 1) > 0),
  CONSTRAINT "Coupon_limits" CHECK ("minTotal" >= 0 AND COALESCE("maxUses", 1) > 0 AND ("startsOn" IS NULL OR "endsOn" IS NULL OR "startsOn" <= "endsOn"))
);
CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon"("code");

-- `sentAt`: when a sale made without internet reached Erpello; `toCheck`: what no longer matched by then.
ALTER TABLE "Order" ADD COLUMN "couponId" TEXT REFERENCES "Coupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD COLUMN "sentAt" TIMESTAMP(3), ADD COLUMN "toCheck" JSONB;
CREATE INDEX "Order_couponId_idx" ON "Order"("couponId");

-- A gift card is money owed to whoever holds it. Its code is kept only as a fingerprint. What is left on it is counted from what
-- was put on it and what the till took, never stored.
CREATE TABLE "GiftCard" (
  "id" TEXT NOT NULL PRIMARY KEY, "codeHash" TEXT NOT NULL, "last4" TEXT NOT NULL, "customerId" TEXT REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "endsOn" DATE, "note" TEXT, "closedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "GiftCard_codeHash_key" ON "GiftCard"("codeHash");
CREATE INDEX "GiftCard_last4_idx" ON "GiftCard"("last4");
CREATE INDEX "GiftCard_customerId_idx" ON "GiftCard"("customerId");
-- SOLD at a till, GIVEN for nothing, or CLOSED (what was left is the company's again). `amount`: cents, + onto the card.
CREATE TABLE "GiftCardEntry" (
  "id" TEXT NOT NULL PRIMARY KEY, "cardId" TEXT NOT NULL REFERENCES "GiftCard"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "type" TEXT NOT NULL, "amount" INTEGER NOT NULL,
  "shiftId" TEXT REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE, "method" TEXT, "lbp" INTEGER, "rate" INTEGER, "reason" TEXT, "actorId" TEXT NOT NULL, "clientRef" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GiftCardEntry_kind" CHECK (("type" IN ('SOLD', 'GIVEN') AND "amount" > 0) OR ("type" = 'CLOSED' AND "amount" <= 0)),
  CONSTRAINT "GiftCardEntry_paid" CHECK (("type" = 'SOLD') = ("shiftId" IS NOT NULL) AND ("type" = 'SOLD') = ("method" IS NOT NULL) AND COALESCE("method", 'CASH') IN ('CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER') AND (COALESCE("method", '') = 'CASH_LBP') = ("lbp" IS NOT NULL) AND ("lbp" IS NULL) = ("rate" IS NULL)),
  CONSTRAINT "GiftCardEntry_why" CHECK ("type" = 'SOLD' OR length("reason") >= 3)
);
CREATE UNIQUE INDEX "GiftCardEntry_clientRef_key" ON "GiftCardEntry"("clientRef");
CREATE INDEX "GiftCardEntry_cardId_idx" ON "GiftCardEntry"("cardId");
CREATE INDEX "GiftCardEntry_shiftId_idx" ON "GiftCardEntry"("shiftId");

ALTER TABLE "TillPayment" ADD COLUMN "giftCardId" TEXT REFERENCES "GiftCard"("id") ON DELETE RESTRICT ON UPDATE CASCADE, DROP CONSTRAINT "TillPayment_method",
  ADD CONSTRAINT "TillPayment_method" CHECK ("method" IN ('CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER', 'ACCOUNT', 'GIFT_CARD') AND ("method" = 'CASH_LBP') = ("lbp" IS NOT NULL) AND ("method" = 'GIFT_CARD') = ("giftCardId" IS NOT NULL));
CREATE INDEX "TillPayment_giftCardId_idx" ON "TillPayment"("giftCardId");

CREATE FUNCTION gift_card_left(card text) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT sum("amount") FROM "GiftCardEntry" WHERE "cardId" = card), 0) - COALESCE((SELECT sum("amount") FROM "TillPayment" WHERE "giftCardId" = card), 0)
$$;
-- Whatever is written, a card is held first, never goes below nothing, and takes nothing more once it is closed.
CREATE FUNCTION gift_card_holds() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE card text; ended timestamp; taken bigint;
BEGIN
  IF TG_TABLE_NAME = 'TillPayment' THEN card := NEW."giftCardId"; taken := NEW."amount"; ELSE card := NEW."cardId"; taken := -NEW."amount"; END IF;
  IF card IS NULL THEN RETURN NEW; END IF;
  SELECT "closedAt" INTO ended FROM "GiftCard" WHERE "id" = card FOR UPDATE;
  IF ended IS NOT NULL THEN RAISE EXCEPTION 'This gift card is closed' USING ERRCODE = 'P0001'; END IF;
  IF gift_card_left(card) < taken THEN RAISE EXCEPTION 'There is less than that on this gift card' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "TillPayment_gift_card" BEFORE INSERT ON "TillPayment" FOR EACH ROW EXECUTE FUNCTION gift_card_holds();
CREATE TRIGGER "GiftCardEntry_gift_card" BEFORE INSERT ON "GiftCardEntry" FOR EACH ROW EXECUTE FUNCTION gift_card_holds();
CREATE TRIGGER "GiftCardEntry_open" BEFORE INSERT ON "GiftCardEntry" FOR EACH ROW EXECUTE FUNCTION till_open();
CREATE TRIGGER "GiftCardEntry_till_final" BEFORE UPDATE OR DELETE ON "GiftCardEntry" FOR EACH ROW EXECUTE FUNCTION till_final();
-- A card is never deleted, its code never changes, and a closed one stays closed.
CREATE FUNCTION gift_card_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW."codeHash" <> OLD."codeHash" OR NEW."last4" <> OLD."last4" OR OLD."closedAt" IS NOT NULL OR (NEW."closedAt" IS NOT NULL AND gift_card_left(NEW."id") <> 0) THEN RAISE EXCEPTION 'A gift card cannot be changed like this' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "GiftCard_rules" BEFORE UPDATE OR DELETE ON "GiftCard" FOR EACH ROW EXECUTE FUNCTION gift_card_rules();

INSERT INTO "LedgerAccount" ("id", "code", "name", "type", "systemKey", "createdAt") VALUES ('acct_giftunused', '4910', 'Gift cards never used', 'INCOME', 'gift_unused', CURRENT_TIMESTAMP);
