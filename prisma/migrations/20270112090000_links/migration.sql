-- Private links (docs/decisions/025-links.md): turned off, and a version a new link moves on by one, so the old one stops working.
-- An invoice has had both since the first migration.
ALTER TABLE "SalesOrder" ADD COLUMN "linkOffAt" TIMESTAMP(3), ADD COLUMN "linkVersion" INTEGER NOT NULL DEFAULT 0,
  -- Who answered a quote from its link, as they wrote their name.
  ADD COLUMN "answeredBy" TEXT;
ALTER TABLE "Driver" ADD COLUMN "linkOffAt" TIMESTAMP(3), ADD COLUMN "linkVersion" INTEGER NOT NULL DEFAULT 0;
-- What a driver says they took in cash at the door. A note for whoever counts it: it is not a payment until staff receive it.
ALTER TABLE "SalesDelivery" ADD COLUMN "driverCash" INTEGER, ADD CONSTRAINT "SalesDelivery_driverCash" CHECK ("driverCash" > 0);

-- As before, but the link of a quote or an order that has ended can still be turned off or renewed.
CREATE OR REPLACE FUNCTION sales_order_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Quotes and orders are never deleted; cancel one instead' USING ERRCODE = 'P0001'; END IF;
  IF to_jsonb(NEW) - 'linkOffAt' - 'linkVersion' - 'updatedAt' = to_jsonb(OLD) - 'linkOffAt' - 'linkVersion' - 'updatedAt' THEN RETURN NEW; END IF;
  IF (NEW."id", NEW."kind", NEW."number", NEW."quoteId", NEW."currency", NEW."clientRef", NEW."createdAt") IS DISTINCT FROM (OLD."id", OLD."kind", OLD."number", OLD."quoteId", OLD."currency", OLD."clientRef", OLD."createdAt") THEN
    RAISE EXCEPTION 'An order''s number and origin cannot change' USING ERRCODE = 'P0001';
  END IF;
  -- Only a finished order opens again, when the invoice of a delivery is voided.
  IF (OLD."kind" = 'QUOTE' AND OLD."status" <> 'OPEN') OR OLD."status" IN ('CANCELLED', 'CLOSED') OR (OLD."status" = 'DONE' AND NEW."status" NOT IN ('DONE', 'OPEN')) OR (OLD."status" = 'OPEN' AND NEW."status" = 'DRAFT') THEN
    RAISE EXCEPTION 'This order is % and cannot change', lower(OLD."status") USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- The company's own account with the card gateway: one row. The password and the notification secret are encrypted (lib/seal.ts).
CREATE TABLE "PaymentGateway" (
  "id" INTEGER NOT NULL DEFAULT 1 PRIMARY KEY CHECK ("id" = 1),
  "merchantId" TEXT NOT NULL,
  "merchantName" TEXT NOT NULL,
  "password" TEXT NOT NULL,
  "secret" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Which account at the gateway an attempt was made with: only that one can say what became of it. 'test': taken by the gateway's
-- test account, so no money, and nothing on the customer's account.
ALTER TABLE "InvoicePayment" ADD COLUMN "merchantId" TEXT NOT NULL DEFAULT '', DROP CONSTRAINT "InvoicePayment_status_known",
  ADD CONSTRAINT "InvoicePayment_status_known" CHECK ("status" IN ('pending', 'paid', 'failed', 'review', 'test'));
