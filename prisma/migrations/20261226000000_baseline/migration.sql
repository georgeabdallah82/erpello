-- Erpello's starting database: every table, trigger, function, index and check of the source ERP, without the store.
-- Made from the source's 64 migrations minus the store tables, and proven identical with scripts/compare-databases.mjs
-- (docs/decisions/002-baseline.md). Triggers and checks live only in these SQL files: never use `prisma db push`.

-- Functions name tables made further down, so their bodies are checked when they run, not here.
SET check_function_bodies = off;


CREATE TYPE "AbandonedCheckoutStatus" AS ENUM (
    'OPEN',
    'RECOVERED',
    'EXPIRED'
);

CREATE TYPE "ApiCredentialStatus" AS ENUM (
    'ACTIVE',
    'REVOKED'
);

CREATE TYPE "DiscountScope" AS ENUM (
    'ALL_PRODUCTS',
    'SPECIFIC_PRODUCTS',
    'SPECIFIC_COLLECTIONS'
);

CREATE TYPE "DiscountType" AS ENUM (
    'PERCENTAGE',
    'FIXED',
    'FREE_SHIPPING',
    'BUY_X_GET_Y'
);

CREATE TYPE "DraftOrderStatus" AS ENUM (
    'DRAFT',
    'OPEN',
    'COMPLETED',
    'CANCELLED'
);

CREATE TYPE "FulfillmentStatus" AS ENUM (
    'UNFULFILLED',
    'PARTIAL',
    'FULFILLED'
);

CREATE TYPE "GiftCardStatus" AS ENUM (
    'ACTIVE',
    'DISABLED',
    'EXPIRED'
);

CREATE TYPE "InventoryMovementType" AS ENUM (
    'RECEIPT',
    'SALE_RESERVATION',
    'SALE_RELEASE',
    'SALE_FULFILLMENT',
    'ADJUSTMENT',
    'RETURN',
    'DAMAGE',
    'TRANSFER'
);

CREATE TYPE "InventoryTransferStatus" AS ENUM (
    'DRAFT',
    'PENDING',
    'IN_TRANSIT',
    'RECEIVED',
    'CANCELLED'
);

CREATE TYPE "LedgerAccountType" AS ENUM (
    'ASSET',
    'LIABILITY',
    'EQUITY',
    'INCOME',
    'EXPENSE'
);

CREATE TYPE "LocationStatus" AS ENUM (
    'ACTIVE',
    'INACTIVE'
);

CREATE TYPE "OrderEditStatus" AS ENUM (
    'OPEN',
    'COMMITTED',
    'DISCARDED'
);

CREATE TYPE "OrderStatus" AS ENUM (
    'PENDING',
    'CONFIRMED',
    'PROCESSING',
    'SHIPPED',
    'DELIVERED',
    'CANCELLED',
    'REFUNDED'
);

CREATE TYPE "PaymentMethod" AS ENUM (
    'COD',
    'CARD',
    'BANK_TRANSFER',
    'WALLET',
    'CASH'
);

CREATE TYPE "PaymentStatus" AS ENUM (
    'UNPAID',
    'PENDING',
    'PAID',
    'FAILED',
    'REFUNDED',
    'PARTIALLY_REFUNDED'
);

CREATE TYPE "ProductStatus" AS ENUM (
    'DRAFT',
    'ACTIVE',
    'ARCHIVED'
);

CREATE TYPE "PurchaseOrderStatus" AS ENUM (
    'DRAFT',
    'ORDERED',
    'PARTIALLY_RECEIVED',
    'RECEIVED',
    'CANCELLED'
);

CREATE TYPE "ReturnStatus" AS ENUM (
    'REQUESTED',
    'APPROVED',
    'RECEIVED',
    'REFUNDED',
    'REJECTED',
    'CANCELLED'
);

CREATE TYPE "Role" AS ENUM (
    'SUPER_ADMIN',
    'ADMIN',
    'MANAGER',
    'SUPPORT',
    'EDITOR',
    'CUSTOMER'
);

CREATE TYPE "SalesChannelStatus" AS ENUM (
    'ACTIVE',
    'INACTIVE'
);

CREATE TYPE "ShipmentStatus" AS ENUM (
    'PENDING',
    'PACKED',
    'SHIPPED',
    'DELIVERED',
    'CANCELLED'
);

CREATE TYPE "SupplierBillSource" AS ENUM (
    'PURCHASE_ORDER',
    'MANUAL'
);

CREATE TYPE "WebhookStatus" AS ENUM (
    'ACTIVE',
    'PAUSED',
    'DISABLED'
);

CREATE FUNCTION account_entry_keep_money() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (NEW."userId", NEW."type", NEW."amount", NEW."currency", NEW."invoiceId", NEW."createdAt")
     IS DISTINCT FROM (OLD."userId", OLD."type", OLD."amount", OLD."currency", OLD."invoiceId", OLD."createdAt") THEN
    RAISE EXCEPTION 'An account entry''s amount cannot change; add a correction instead' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION approval_request_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Approval requests are never deleted' USING ERRCODE = 'P0001'; END IF;
  IF (NEW."kind", NEW."entityId", NEW."amount", NEW."requestedById", NEW."createdAt") IS DISTINCT FROM (OLD."kind", OLD."entityId", OLD."amount", OLD."requestedById", OLD."createdAt") THEN
    RAISE EXCEPTION 'An approval request cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
    (OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED', 'CANCELLED')) OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('USED', 'CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'An approval request cannot go from % to %', OLD."status", NEW."status" USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION bank_line_open_period() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."date" <= "bank_reconciled_through"(NEW."accountKey") THEN
    RAISE EXCEPTION 'The bank is reconciled up to %; lines up to then cannot change', "bank_reconciled_through"(NEW."accountKey") USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION bank_line_rules() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "BankMatch" WHERE "statementLineId" = OLD."id") THEN
      RAISE EXCEPTION 'A statement line with matches cannot be deleted; unmatch it first' USING ERRCODE = 'P0001';
    END IF;
    IF OLD."date" <= "bank_reconciled_through"(OLD."accountKey") THEN
      RAISE EXCEPTION 'The bank is reconciled up to %; lines up to then cannot change', "bank_reconciled_through"(OLD."accountKey") USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW."accountKey", NEW."date", NEW."amount", NEW."currency", NEW."fingerprint") IS DISTINCT FROM (OLD."accountKey", OLD."date", OLD."amount", OLD."currency", OLD."fingerprint") THEN
    RAISE EXCEPTION 'A statement line''s date and amount cannot change; delete it and add it again' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION bank_match_rules() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE l "BankStatementLine"%ROWTYPE; moved int; total int;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A bank match cannot change; unmatch and match again' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    SELECT * INTO l FROM "BankStatementLine" WHERE "id" = OLD."statementLineId";
    IF l."date" <= "bank_reconciled_through"(l."accountKey") THEN
      RAISE EXCEPTION 'The bank is reconciled up to %; lines up to then cannot change', "bank_reconciled_through"(l."accountKey") USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  SELECT * INTO l FROM "BankStatementLine" WHERE "id" = NEW."statementLineId";
  IF l."date" <= "bank_reconciled_through"(l."accountKey") THEN
    RAISE EXCEPTION 'The bank is reconciled up to %; lines up to then cannot change', "bank_reconciled_through"(l."accountKey") USING ERRCODE = 'P0001';
  END IF;
  SELECT jl."debit" - jl."credit" INTO moved FROM "JournalLine" jl JOIN "LedgerAccount" a ON a."id" = jl."accountId"
    WHERE jl."id" = NEW."journalLineId" AND a."systemKey" = l."accountKey";
  IF moved IS NULL OR moved <> NEW."amount" THEN
    RAISE EXCEPTION 'That book line is not on this account, or not for that amount' USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(sum("amount"), 0) + NEW."amount" INTO total FROM "BankMatch" WHERE "statementLineId" = NEW."statementLineId";
  IF sign(total) <> sign(l."amount") OR abs(total) > abs(l."amount") THEN
    RAISE EXCEPTION 'The matched book lines would add up to more than the statement line' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION bank_reconciled_through(acct text) RETURNS date
    LANGUAGE sql STABLE
    AS $$
  SELECT max("throughDate") FROM "BankReconciliation" WHERE "accountKey" = acct
$$;

CREATE FUNCTION bank_reconciliation_rules() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A bank reconciliation cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."throughDate" < "bank_reconciled_through"(OLD."accountKey") THEN
      RAISE EXCEPTION 'Only the latest bank reconciliation can be taken back' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."throughDate" <= "bank_reconciled_through"(NEW."accountKey") THEN
    RAISE EXCEPTION 'The bank is already reconciled up to %', "bank_reconciled_through"(NEW."accountKey") USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION cost_history_keep() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Cost history is never changed or deleted' USING ERRCODE = 'P0001';
END $$;

CREATE FUNCTION credit_notes_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Credit notes are never changed or deleted' USING ERRCODE = 'P0001';
END $$;

CREATE FUNCTION fixed_asset_rules() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Fixed assets are never deleted; void one entered by mistake' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."voidedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This asset was voided and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" THEN
    RAISE EXCEPTION 'An asset''s number cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."disposedOn" IS NOT NULL AND NEW."voidedAt" IS NULL AND (NEW."cost", NEW."salvageValue", NEW."usefulLifeMonths", NEW."purchasedOn", NEW."paidFrom", NEW."disposedOn", NEW."disposalProceeds", NEW."disposalTo")
     IS DISTINCT FROM (OLD."cost", OLD."salvageValue", OLD."usefulLifeMonths", OLD."purchasedOn", OLD."paidFrom", OLD."disposedOn", OLD."disposalProceeds", OLD."disposalTo") THEN
    RAISE EXCEPTION 'A sold or scrapped asset''s money cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION gate_price_cut() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE rule record;
BEGIN
  IF NEW."basePrice" >= OLD."basePrice" OR OLD."basePrice" <= 0 THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'price_cut';
  IF rule."enabled" AND (OLD."basePrice" - NEW."basePrice")::bigint * 100 >= rule."threshold"::bigint * OLD."basePrice" THEN
    PERFORM "require_approval"('price_cut', NEW."id", NEW."basePrice", 'a price cut this large');
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION gate_purchase_order() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE rule record;
BEGIN
  IF NEW."status" IN ('DRAFT', 'CANCELLED') OR (TG_OP = 'UPDATE' AND OLD."status" <> 'DRAFT') THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'purchase_order';
  IF rule."enabled" AND NEW."totalCost" >= rule."threshold" THEN
    IF TG_OP = 'INSERT' THEN RAISE EXCEPTION 'Needs approval: save it as a draft, then confirm it once approved' USING ERRCODE = 'P0001'; END IF;
    PERFORM "require_approval"('purchase_order', NEW."id", NEW."totalCost", 'a purchase order this large');
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION gate_refund() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE rule record;
BEGIN
  IF NEW."status" NOT IN ('refunded', 'refund_pending') OR NEW."provider" IN ('pos', 'pos_account', 'pos_exchange') THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'refund';
  IF rule."enabled" AND NEW."amount" >= rule."threshold" THEN
    PERFORM "require_approval"('refund', NEW."orderId", NEW."amount", 'a refund this large');
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION gate_supplier_payment() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE rule record;
BEGIN
  IF NEW."method" = 'RETURN' THEN RETURN NEW; END IF;
  SELECT * INTO rule FROM "ApprovalRule" WHERE "kind" = 'supplier_payment';
  IF rule."enabled" AND NEW."amount" >= rule."threshold" THEN
    PERFORM "require_approval"('supplier_payment', NEW."supplierKey", NEW."amount", 'a supplier payment this large');
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION invoice_payment_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Invoice payments are never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."invoiceId", NEW."userId", NEW."gatewayRef", NEW."amount", NEW."currency") IS DISTINCT FROM (OLD."invoiceId", OLD."userId", OLD."gatewayRef", OLD."amount", OLD."currency") THEN
    RAISE EXCEPTION 'An invoice payment''s invoice and amount cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'paid' AND (NEW."status", NEW."entryId") IS DISTINCT FROM (OLD."status", OLD."entryId") THEN
    RAISE EXCEPTION 'A paid invoice payment stays paid' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION invoice_proof_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."status" <> 'waiting' THEN
    RAISE EXCEPTION 'A checked transfer receipt is never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" <> 'waiting' AND (NEW."status", NEW."amount", NEW."entryId") IS DISTINCT FROM (OLD."status", OLD."amount", OLD."entryId") THEN
    RAISE EXCEPTION 'This transfer receipt was already checked' USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE FUNCTION journal_entry_balanced() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE d bigint; c bigint; n integer;
BEGIN
  SELECT coalesce(sum("debit"), 0), coalesce(sum("credit"), 0), count(*) INTO d, c, n FROM "JournalLine" WHERE "entryId" = NEW."entryId";
  IF n < 2 OR d <> c THEN
    RAISE EXCEPTION 'A journal entry must balance: debits % and credits % over % lines', d, c, n USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION journal_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Journal entries are never changed or deleted; post a correcting entry' USING ERRCODE = 'P0001';
END $$;

CREATE FUNCTION payables_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Supplier bills and payments are never deleted; void them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'SupplierBillLine' THEN
    RAISE EXCEPTION 'A supplier bill line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."voidedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This was already voided and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'SupplierBill' THEN
    IF (NEW."number", NEW."supplierKey", NEW."currency", NEW."total", NEW."issuedOn", NEW."source", NEW."purchaseOrderId", NEW."vatAmount")
       IS DISTINCT FROM (OLD."number", OLD."supplierKey", OLD."currency", OLD."total", OLD."issuedOn", OLD."source", OLD."purchaseOrderId", OLD."vatAmount") THEN
      RAISE EXCEPTION 'A supplier bill''s amount, supplier and date cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF (NEW."number", NEW."supplierKey", NEW."currency", NEW."amount", NEW."paidOn", NEW."billId", NEW."method")
       IS DISTINCT FROM (OLD."number", OLD."supplierKey", OLD."currency", OLD."amount", OLD."paidOn", OLD."billId", OLD."method") THEN
      RAISE EXCEPTION 'A supplier payment''s amount, supplier and date cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION payroll_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE status text;
BEGIN
  IF TG_TABLE_NAME = 'PayrollRun' THEN
    IF OLD."status" = 'PAID' THEN RAISE EXCEPTION 'A paid payroll is never changed or deleted' USING ERRCODE = 'P0001'; END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  SELECT r."status" INTO status FROM "PayrollRun" r WHERE r."id" = CASE WHEN TG_OP = 'INSERT' THEN NEW."runId" ELSE OLD."runId" END;
  IF status = 'PAID' THEN RAISE EXCEPTION 'A paid payroll is never changed or deleted' USING ERRCODE = 'P0001'; END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE FUNCTION product_cost_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  old_cost integer := CASE WHEN TG_OP = 'UPDATE' THEN OLD."costPrice" ELSE NULL END;
BEGIN
  INSERT INTO "ProductCostChange" ("id", "productId", "oldCost", "newCost", "source", "reference", "quantityOnHand", "quantityReceived", "receivedUnitCost")
  VALUES (
    gen_random_uuid()::text, NEW."id", old_cost, NEW."costPrice",
    COALESCE(NULLIF(current_setting('app.cost_source', true), ''), 'edit'),
    NULLIF(current_setting('app.cost_reference', true), ''),
    NULLIF(current_setting('app.cost_on_hand', true), '')::integer,
    NULLIF(current_setting('app.cost_received', true), '')::integer,
    NULLIF(current_setting('app.cost_unit', true), '')::integer
  );
  RETURN NEW;
END $$;

CREATE FUNCTION quotes_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Quotes are never deleted; cancel them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'CustomerQuoteLine' THEN
    RAISE EXCEPTION 'A quote line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."number", NEW."userId", NEW."currency", NEW."total", NEW."issuedOn", NEW."validUntil", NEW."vatBps", NEW."vatAmount")
     IS DISTINCT FROM (OLD."number", OLD."userId", OLD."currency", OLD."total", OLD."issuedOn", OLD."validUntil", OLD."vatBps", OLD."vatAmount") THEN
    RAISE EXCEPTION 'A quote''s amount, customer and dates cannot change; cancel it and make a new one' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'OPEN' AND (NEW."status", NEW."invoiceId", NEW."respondedAt", NEW."declineReason")
     IS DISTINCT FROM (OLD."status", OLD."invoiceId", OLD."respondedAt", OLD."declineReason") THEN
    RAISE EXCEPTION 'This quote was already answered' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION receivables_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Customer invoices are never deleted; void them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'CustomerInvoiceLine' THEN
    RAISE EXCEPTION 'A customer invoice line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."voidedAt" IS NOT NULL AND (NEW."reference", NEW."notes", NEW."voidedAt", NEW."voidedById", NEW."voidReason", NEW."createdById", NEW."clientRef")
     IS DISTINCT FROM (OLD."reference", OLD."notes", OLD."voidedAt", OLD."voidedById", OLD."voidReason", OLD."createdById", OLD."clientRef") THEN
    RAISE EXCEPTION 'This invoice was already voided and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."number", NEW."userId", NEW."currency", NEW."total", NEW."issuedOn", NEW."dueOn", NEW."vatBps", NEW."vatAmount")
     IS DISTINCT FROM (OLD."number", OLD."userId", OLD."currency", OLD."total", OLD."issuedOn", OLD."dueOn", OLD."vatBps", OLD."vatAmount") THEN
    RAISE EXCEPTION 'A customer invoice''s amount, customer and dates cannot change; void it and enter a new one' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION refuse_closed_month() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE d date;
BEGIN
  -- One branch per table: PL/pgSQL resolves every NEW."column" in an expression, so a single CASE naming another
  -- table's column fails on every insert.
  IF TG_TABLE_NAME = 'JournalEntry' THEN
    d := NEW."date";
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

CREATE FUNCTION repeat_invoices_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Repeat invoices are never deleted; end them instead' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'RepeatInvoiceLine' THEN
    RAISE EXCEPTION 'A repeat invoice line cannot be changed once saved' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."userId", NEW."currency", NEW."total", NEW."everyMonths", NEW."dayOfMonth", NEW."vatBps", NEW."vatAmount") IS DISTINCT FROM (OLD."userId", OLD."currency", OLD."total", OLD."everyMonths", OLD."dayOfMonth", OLD."vatBps", OLD."vatAmount") THEN
    RAISE EXCEPTION 'A repeat invoice''s customer, amount and schedule cannot change; end it and set up a new one' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'ended' AND NEW."status" <> 'ended' THEN
    RAISE EXCEPTION 'An ended repeat invoice stays ended' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION require_approval(k text, entity text, amt integer, what text) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE req_id text := NULLIF(current_setting('app.approval_id', true), '');
DECLARE found_id text;
BEGIN
  SELECT r."id" INTO found_id FROM "ApprovalRequest" r
   WHERE r."id" = req_id AND r."kind" = k AND r."entityId" = entity AND r."status" = 'APPROVED'
     AND r."decidedAt" > now() - interval '7 days'
     AND (CASE WHEN k = 'price_cut' THEN r."amount" = amt ELSE r."amount" >= amt END)
   FOR UPDATE;
  IF found_id IS NULL THEN
    RAISE EXCEPTION 'Needs approval: %', what USING ERRCODE = 'P0001';
  END IF;
  UPDATE "ApprovalRequest" SET "status" = 'USED', "usedAt" = now() WHERE "id" = found_id;
  PERFORM set_config('app.approval_id', '', true);
END $$;

CREATE FUNCTION staff_advance_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Staff advances are never deleted; void one instead' USING ERRCODE = 'P0001'; END IF;
  IF OLD."voidedAt" IS NOT NULL THEN RAISE EXCEPTION 'This advance was already voided' USING ERRCODE = 'P0001'; END IF;
  IF NEW."amount" <> OLD."amount" OR NEW."userId" <> OLD."userId" OR NEW."paidOn" <> OLD."paidOn" OR NEW."method" <> OLD."method" THEN
    RAISE EXCEPTION 'A staff advance cannot change; void it and record it again' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION stock_batch_rules() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."closedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'This batch is closed and cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF (NEW."inventoryId", NEW."productId", NEW."variantId", NEW."locationId", NEW."receivedQty", NEW."receivedOn")
     IS DISTINCT FROM (OLD."inventoryId", OLD."productId", OLD."variantId", OLD."locationId", OLD."receivedQty", OLD."receivedOn") THEN
    RAISE EXCEPTION 'A batch''s product and quantity cannot change; delete it and record it again' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION stock_take_line_rules() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE st text;
BEGIN
  SELECT "status" INTO st FROM "StockTake" WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."takeId" ELSE NEW."takeId" END;
  IF st IS DISTINCT FROM 'OPEN' THEN
    RAISE EXCEPTION 'This stock take is % and cannot change', lower(coalesce(st, 'missing')) USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION stock_take_rules() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stock takes are never deleted; cancel one instead' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'This stock take is % and cannot change', lower(OLD."status") USING ERRCODE = 'P0001';
  END IF;
  IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."locationId" IS DISTINCT FROM OLD."locationId" THEN
    RAISE EXCEPTION 'A stock take''s number and location cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION supplier_bill_has_returns() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."voidedAt" IS NOT NULL AND OLD."voidedAt" IS NULL AND EXISTS (SELECT 1 FROM "SupplierReturn" WHERE "billId" = NEW."id") THEN
    RAISE EXCEPTION 'Goods were returned from this bill, so it cannot be voided' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION supplier_return_credit_final() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'A return''s credit is never voided' USING ERRCODE = 'P0001';
END $$;

CREATE FUNCTION supplier_return_line_fits() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE billed int; done int; ok boolean;
BEGIN
  SELECT l."quantity", l."billId" = r."billId" INTO billed, ok FROM "SupplierBillLine" l, "SupplierReturn" r WHERE l."id" = NEW."billLineId" AND r."id" = NEW."returnId";
  IF billed IS NULL OR NOT ok THEN RAISE EXCEPTION 'A returned line must come from the return''s own bill' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM "SupplierBillLine" WHERE "id" = NEW."billLineId" FOR UPDATE;
  SELECT COALESCE(SUM("quantity"), 0) INTO done FROM "SupplierReturnLine" WHERE "billLineId" = NEW."billLineId";
  IF done + NEW."quantity" > billed THEN RAISE EXCEPTION 'More than was billed cannot be returned' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION supplier_returns_keep_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Supplier returns are never changed or deleted' USING ERRCODE = 'P0001';
END $$;

CREATE TABLE "AccountingPeriodClose" (
    month text NOT NULL,
    "closedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "closedById" text,
    CONSTRAINT "AccountingPeriodClose_month" CHECK ((month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text))
);

CREATE TABLE "Address" (
    id text NOT NULL,
    "userId" text NOT NULL,
    label text,
    "firstName" text NOT NULL,
    "lastName" text NOT NULL,
    line1 text NOT NULL,
    line2 text,
    city text NOT NULL,
    region text,
    "postalCode" text,
    country text NOT NULL,
    phone text,
    "isDefault" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "ApiCredential" (
    id text NOT NULL,
    name text NOT NULL,
    "keyPrefix" text NOT NULL,
    "keyHash" text NOT NULL,
    "scopesJson" text NOT NULL,
    status "ApiCredentialStatus" DEFAULT 'ACTIVE'::"ApiCredentialStatus" NOT NULL,
    "lastUsedAt" timestamp(3) without time zone,
    "expiresAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "ApprovalRequest" (
    id text NOT NULL,
    kind text NOT NULL,
    "entityId" text NOT NULL,
    amount integer NOT NULL,
    summary text NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    "requestedById" text NOT NULL,
    "decidedById" text,
    "decidedAt" timestamp(3) without time zone,
    "decisionNote" text,
    "usedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "ApprovalRequest_amount" CHECK ((amount >= 0)),
    CONSTRAINT "ApprovalRequest_not_own" CHECK ((("decidedById" IS NULL) OR ("decidedById" <> "requestedById"))),
    CONSTRAINT "ApprovalRequest_status" CHECK ((status = ANY (ARRAY['PENDING'::text, 'APPROVED'::text, 'REJECTED'::text, 'CANCELLED'::text, 'USED'::text])))
);

CREATE TABLE "ApprovalRule" (
    kind text NOT NULL,
    threshold integer NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "ApprovalRule_kind" CHECK ((kind = ANY (ARRAY['refund'::text, 'supplier_payment'::text, 'purchase_order'::text, 'price_cut'::text]))),
    CONSTRAINT "ApprovalRule_threshold" CHECK ((threshold >= 0))
);

CREATE TABLE "AuditLog" (
    id text NOT NULL,
    "actorId" text,
    action text NOT NULL,
    entity text NOT NULL,
    "entityId" text,
    "metadataJson" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "BankMatch" (
    id text NOT NULL,
    "statementLineId" text NOT NULL,
    "journalLineId" text NOT NULL,
    amount integer NOT NULL,
    explained boolean DEFAULT false NOT NULL,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "BankMatch_amount_nonzero" CHECK ((amount <> 0))
);

CREATE TABLE "BankReconciliation" (
    id text NOT NULL,
    "accountKey" text NOT NULL,
    "throughDate" date NOT NULL,
    "statementBalance" integer NOT NULL,
    "bookBalance" integer NOT NULL,
    outstanding integer NOT NULL,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "BankReconciliation_account" CHECK (("accountKey" = 'bank'::text))
);

CREATE TABLE "BankStatementImport" (
    id text NOT NULL,
    "accountKey" text NOT NULL,
    "fileName" text NOT NULL,
    rows integer NOT NULL,
    added integer NOT NULL,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "BankStatementLine" (
    id text NOT NULL,
    "accountKey" text NOT NULL,
    date date NOT NULL,
    description text NOT NULL,
    reference text,
    amount integer NOT NULL,
    currency text NOT NULL,
    "importId" text,
    fingerprint text NOT NULL,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "BankStatementLine_account" CHECK (("accountKey" = 'bank'::text)),
    CONSTRAINT "BankStatementLine_amount_nonzero" CHECK ((amount <> 0))
);

CREATE TABLE "BudgetLine" (
    id text NOT NULL,
    year integer NOT NULL,
    month integer NOT NULL,
    "accountId" text NOT NULL,
    amount integer NOT NULL,
    "updatedById" text,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "BudgetLine_values" CHECK ("year" BETWEEN 2000 AND 2100 AND "month" BETWEEN 1 AND 12 AND "amount" >= 0 AND "amount" <= 1000000000)
);

CREATE TABLE "CoinTransaction" (
    id text NOT NULL,
    "userId" text NOT NULL,
    amount integer NOT NULL,
    type text NOT NULL,
    reason text,
    "referenceId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "Collection" (
    id text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    description text,
    "imageUrl" text,
    "isActive" boolean DEFAULT true NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "seoDescription" text,
    "seoTitle" text
);

CREATE TABLE "CollectionProduct" (
    "collectionId" text NOT NULL,
    "productId" text NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "Counter" (
    name text NOT NULL,
    value integer NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "Coupon" (
    id text NOT NULL,
    code text NOT NULL,
    "isAutomatic" boolean DEFAULT false NOT NULL,
    type "DiscountType" NOT NULL,
    value integer NOT NULL,
    "minSubtotal" integer,
    "maxUses" integer,
    "usedCount" integer DEFAULT 0 NOT NULL,
    "startsAt" timestamp(3) without time zone,
    "expiresAt" timestamp(3) without time zone,
    "isActive" boolean DEFAULT true NOT NULL,
    "appliesTo" "DiscountScope" DEFAULT 'ALL_PRODUCTS'::"DiscountScope" NOT NULL,
    "productIds" text[] DEFAULT ARRAY[]::text[],
    "collectionIds" text[] DEFAULT ARRAY[]::text[],
    "buyQuantity" integer,
    "getQuantity" integer,
    "getDiscountPercent" integer,
    "getAppliesTo" "DiscountScope",
    "getProductIds" text[] DEFAULT ARRAY[]::text[],
    "getCollectionIds" text[] DEFAULT ARRAY[]::text[],
    "firstOrderOnly" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "flashSale" boolean DEFAULT false NOT NULL,
    "oncePerCustomer" boolean DEFAULT false NOT NULL
);

CREATE TABLE "CreditNote" (
    id text NOT NULL,
    number text NOT NULL,
    "invoiceId" text NOT NULL,
    "userId" text NOT NULL,
    currency text NOT NULL,
    total integer NOT NULL,
    "vatBps" integer DEFAULT 0 NOT NULL,
    "vatAmount" integer DEFAULT 0 NOT NULL,
    reason text NOT NULL,
    "issuedOn" timestamp(3) without time zone NOT NULL,
    "payoutMethod" text,
    "payoutAmount" integer DEFAULT 0 NOT NULL,
    "createdById" text,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "CreditNote_amounts" CHECK (((total > 0) AND ("vatAmount" >= 0) AND ("vatAmount" < total) AND (("vatBps" >= 0) AND ("vatBps" <= 5000)) AND ("payoutAmount" >= 0) AND ("payoutAmount" <= total))),
    CONSTRAINT "CreditNote_has_reason" CHECK ((length(btrim(reason)) >= 3)),
    CONSTRAINT "CreditNote_payout_method" CHECK (((("payoutAmount" = 0) AND ("payoutMethod" IS NULL)) OR (("payoutAmount" > 0) AND ("payoutMethod" = ANY (ARRAY['CASH'::text, 'BANK_TRANSFER'::text, 'CARD'::text])))))
);

CREATE TABLE "CreditNoteLine" (
    id text NOT NULL,
    "creditNoteId" text NOT NULL,
    description text NOT NULL,
    quantity integer NOT NULL,
    "unitPrice" integer NOT NULL,
    total integer NOT NULL,
    CONSTRAINT "CreditNoteLine_amounts" CHECK (((quantity > 0) AND ("unitPrice" >= 0) AND (total = (quantity * "unitPrice"))))
);

CREATE TABLE "CustomerAccount" (
    "userId" text NOT NULL,
    "creditLimit" integer DEFAULT 0 NOT NULL,
    note text,
    "updatedById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "termsDays" integer DEFAULT 30 NOT NULL,
    "remindersOff" boolean DEFAULT false NOT NULL,
    "statementsOff" boolean DEFAULT false NOT NULL,
    CONSTRAINT "CustomerAccount_terms_range" CHECK ((("termsDays" >= 0) AND ("termsDays" <= 365)))
);

CREATE TABLE "CustomerAccountEntry" (
    id text NOT NULL,
    "userId" text NOT NULL,
    type text NOT NULL,
    amount integer NOT NULL,
    currency text NOT NULL,
    "orderId" text,
    "returnId" text,
    method text,
    lbp integer,
    rate integer,
    "shiftId" text,
    "actorId" text,
    "approvedById" text,
    note text,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "invoiceId" text
);

CREATE TABLE "CustomerInvoice" (
    id text NOT NULL,
    number text NOT NULL,
    "userId" text NOT NULL,
    currency text NOT NULL,
    total integer NOT NULL,
    "issuedOn" timestamp(3) without time zone NOT NULL,
    "dueOn" timestamp(3) without time zone NOT NULL,
    reference text,
    notes text,
    "createdById" text,
    "voidedAt" timestamp(3) without time zone,
    "voidedById" text,
    "voidReason" text,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "linkExpiresOn" timestamp(3) without time zone,
    "linkOffAt" timestamp(3) without time zone,
    "linkVersion" integer DEFAULT 0 NOT NULL,
    "vatAmount" integer DEFAULT 0 NOT NULL,
    "vatBps" integer DEFAULT 0 NOT NULL,
    "lbpRate" integer,
    CONSTRAINT "CustomerInvoice_due_after_issue" CHECK (("dueOn" >= "issuedOn")),
    CONSTRAINT "CustomerInvoice_lbp_rate" CHECK ((("lbpRate" IS NULL) OR (("lbpRate" >= 1000) AND ("lbpRate" <= 10000000)))),
    CONSTRAINT "CustomerInvoice_link_version" CHECK (("linkVersion" >= 0)),
    CONSTRAINT "CustomerInvoice_total_positive" CHECK ((total > 0)),
    CONSTRAINT "CustomerInvoice_vat_range" CHECK ((("vatAmount" >= 0) AND ("vatAmount" < total) AND (("vatBps" >= 0) AND ("vatBps" <= 5000)))),
    CONSTRAINT "CustomerInvoice_void_has_reason" CHECK ((("voidedAt" IS NULL) = ("voidReason" IS NULL)))
);

CREATE TABLE "CustomerInvoiceLine" (
    id text NOT NULL,
    "invoiceId" text NOT NULL,
    description text NOT NULL,
    "productId" text,
    quantity integer NOT NULL,
    "unitPrice" integer NOT NULL,
    total integer NOT NULL,
    CONSTRAINT "CustomerInvoiceLine_amounts" CHECK (((quantity > 0) AND ("unitPrice" >= 0) AND (total = (quantity * "unitPrice"))))
);

CREATE TABLE "CustomerQuote" (
    id text NOT NULL,
    number text NOT NULL,
    "userId" text NOT NULL,
    currency text NOT NULL,
    total integer NOT NULL,
    "issuedOn" timestamp(3) without time zone NOT NULL,
    "validUntil" timestamp(3) without time zone NOT NULL,
    reference text,
    notes text,
    status text DEFAULT 'OPEN'::text NOT NULL,
    "createdById" text,
    "respondedAt" timestamp(3) without time zone,
    "respondedById" text,
    "declineReason" text,
    "invoiceId" text,
    "linkVersion" integer DEFAULT 0 NOT NULL,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "vatAmount" integer DEFAULT 0 NOT NULL,
    "vatBps" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "CustomerQuote_accepted_has_invoice" CHECK (((status = 'ACCEPTED'::text) = ("invoiceId" IS NOT NULL))),
    CONSTRAINT "CustomerQuote_link_version" CHECK (("linkVersion" >= 0)),
    CONSTRAINT "CustomerQuote_status_known" CHECK ((status = ANY (ARRAY['OPEN'::text, 'ACCEPTED'::text, 'DECLINED'::text, 'CANCELLED'::text]))),
    CONSTRAINT "CustomerQuote_total_positive" CHECK ((total > 0)),
    CONSTRAINT "CustomerQuote_valid_after_issue" CHECK (("validUntil" >= "issuedOn")),
    CONSTRAINT "CustomerQuote_vat_range" CHECK ((("vatAmount" >= 0) AND ("vatAmount" < total) AND (("vatBps" >= 0) AND ("vatBps" <= 5000))))
);

CREATE TABLE "CustomerQuoteLine" (
    id text NOT NULL,
    "quoteId" text NOT NULL,
    description text NOT NULL,
    "productId" text,
    quantity integer NOT NULL,
    "unitPrice" integer NOT NULL,
    total integer NOT NULL,
    CONSTRAINT "CustomerQuoteLine_amounts" CHECK (((quantity > 0) AND ("unitPrice" >= 0) AND (total = (quantity * "unitPrice"))))
);

CREATE TABLE "CustomerSegment" (
    id text NOT NULL,
    name text NOT NULL,
    description text,
    "ruleJson" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "CustomerSegmentMember" (
    "segmentId" text NOT NULL,
    "customerId" text NOT NULL,
    "addedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "CustomerTag" (
    id text NOT NULL,
    value text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "CustomerTagMember" (
    "tagId" text NOT NULL,
    "customerId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "DeliveryTracking" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    "trackingToken" text NOT NULL,
    latitude double precision,
    longitude double precision,
    "etaMinutes" integer,
    "lastLocationUpdatedAt" timestamp(3) without time zone,
    active boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "DraftOrder" (
    id text NOT NULL,
    "orderNumber" text NOT NULL,
    "customerId" text,
    email text NOT NULL,
    phone text,
    subtotal integer DEFAULT 0 NOT NULL,
    "discountTotal" integer DEFAULT 0 NOT NULL,
    "shippingTotal" integer DEFAULT 0 NOT NULL,
    "taxTotal" integer DEFAULT 0 NOT NULL,
    "grandTotal" integer DEFAULT 0 NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    status "DraftOrderStatus" DEFAULT 'DRAFT'::"DraftOrderStatus" NOT NULL,
    "shippingAddressJson" text,
    "billingAddressJson" text,
    notes text,
    "invoiceSentAt" timestamp(3) without time zone,
    "completedOrderId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "DraftOrderItem" (
    id text NOT NULL,
    "draftOrderId" text NOT NULL,
    "productId" text NOT NULL,
    "variantId" text,
    name text NOT NULL,
    sku text NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    "unitPrice" integer NOT NULL,
    "totalPrice" integer NOT NULL
);

CREATE TABLE "Driver" (
    id text NOT NULL,
    name text NOT NULL,
    phone text,
    token text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "tokenExpiresAt" timestamp(3) without time zone
);

CREATE TABLE "EmailLog" (
    id text NOT NULL,
    "to" text NOT NULL,
    subject text NOT NULL,
    status text NOT NULL,
    "providerId" text,
    error text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "EmailOptOut" (
    id text NOT NULL,
    email text NOT NULL,
    source text DEFAULT 'cart_reminder'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "Expense" (
    id text NOT NULL,
    name text NOT NULL,
    amount integer NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    monthly boolean DEFAULT true NOT NULL,
    "startsOn" date NOT NULL,
    "endsOn" date,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "FixedAsset" (
    id text NOT NULL,
    number text NOT NULL,
    name text NOT NULL,
    category text,
    "purchasedOn" date NOT NULL,
    cost integer NOT NULL,
    "salvageValue" integer DEFAULT 0 NOT NULL,
    "usefulLifeMonths" integer NOT NULL,
    "paidFrom" text NOT NULL,
    notes text,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "disposedOn" date,
    "disposalProceeds" integer,
    "disposalTo" text,
    "voidedAt" timestamp(3) without time zone,
    "voidReason" text,
    CONSTRAINT "FixedAsset_disposal" CHECK (((("disposedOn" IS NULL) = ("disposalProceeds" IS NULL)) AND (("disposedOn" IS NULL) = ("disposalTo" IS NULL)) AND (("disposalProceeds" IS NULL) OR ("disposalProceeds" >= 0)) AND (("disposalTo" IS NULL) OR ("disposalTo" = ANY (ARRAY['bank'::text, 'cash'::text]))) AND (("disposedOn" IS NULL) OR ("disposedOn" >= "purchasedOn")))),
    CONSTRAINT "FixedAsset_money" CHECK (((cost > 0) AND (cost <= 1000000000) AND ("salvageValue" >= 0) AND ("salvageValue" < cost) AND (("usefulLifeMonths" >= 1) AND ("usefulLifeMonths" <= 600)))),
    CONSTRAINT "FixedAsset_paid_from" CHECK (("paidFrom" = ANY (ARRAY['bank'::text, 'cash'::text, 'payable'::text, 'equity'::text, 'supplier_costs'::text]))),
    CONSTRAINT "FixedAsset_void_has_reason" CHECK ((("voidedAt" IS NULL) = ("voidReason" IS NULL)))
);

CREATE TABLE "Fulfillment" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    status "ShipmentStatus" DEFAULT 'PENDING'::"ShipmentStatus" NOT NULL,
    "trackingNumber" text,
    "trackingCompany" text,
    "trackingUrl" text,
    "locationId" text,
    "shippedAt" timestamp(3) without time zone,
    "deliveredAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "FulfillmentLine" (
    id text NOT NULL,
    "fulfillmentId" text NOT NULL,
    "orderItemId" text NOT NULL,
    "productId" text NOT NULL,
    "variantId" text,
    quantity integer DEFAULT 1 NOT NULL
);

CREATE TABLE "GiftCard" (
    id text NOT NULL,
    code text NOT NULL,
    last4 text NOT NULL,
    "customerId" text,
    "initialAmount" integer NOT NULL,
    balance integer NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    status "GiftCardStatus" DEFAULT 'ACTIVE'::"GiftCardStatus" NOT NULL,
    "expiresAt" timestamp(3) without time zone,
    note text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "InventoryItem" (
    id text NOT NULL,
    "productId" text NOT NULL,
    "variantId" text,
    quantity integer DEFAULT 0 NOT NULL,
    reserved integer DEFAULT 0 NOT NULL,
    "lowStockThreshold" integer DEFAULT 5 NOT NULL,
    "locationId" text
);

CREATE TABLE "InventoryMovement" (
    id text NOT NULL,
    "inventoryId" text NOT NULL,
    type "InventoryMovementType" NOT NULL,
    quantity integer NOT NULL,
    reason text,
    "referenceId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "unitCost" integer,
    CONSTRAINT "InventoryMovement_unitCost_nonnegative" CHECK ((("unitCost" IS NULL) OR ("unitCost" >= 0)))
);

CREATE TABLE "InventoryTransfer" (
    id text NOT NULL,
    reference text NOT NULL,
    "fromLocationId" text,
    "toLocationId" text,
    status "InventoryTransferStatus" DEFAULT 'DRAFT'::"InventoryTransferStatus" NOT NULL,
    notes text,
    "shippedAt" timestamp(3) without time zone,
    "receivedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "InventoryTransferItem" (
    id text NOT NULL,
    "transferId" text NOT NULL,
    "inventoryId" text,
    "productId" text NOT NULL,
    "variantId" text,
    quantity integer DEFAULT 0 NOT NULL,
    received integer DEFAULT 0 NOT NULL
);

CREATE TABLE "InvoicePayment" (
    id text NOT NULL,
    "invoiceId" text,
    "userId" text NOT NULL,
    "gatewayRef" text NOT NULL,
    provider text NOT NULL,
    amount integer NOT NULL,
    currency text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "sessionId" text,
    "successIndicator" text,
    "entryId" text,
    "reviewReason" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "paidAt" timestamp(3) without time zone,
    CONSTRAINT "InvoicePayment_amount_positive" CHECK ((amount > 0)),
    CONSTRAINT "InvoicePayment_paid_has_entry" CHECK (((status = 'paid'::text) = ("entryId" IS NOT NULL))),
    CONSTRAINT "InvoicePayment_status_known" CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'failed'::text, 'review'::text])))
);

CREATE TABLE "InvoicePaymentProof" (
    id text NOT NULL,
    "invoiceId" text,
    "userId" text NOT NULL,
    key text NOT NULL,
    "contentType" text NOT NULL,
    "sizeBytes" integer NOT NULL,
    "statedAmount" integer,
    note text,
    status text DEFAULT 'waiting'::text NOT NULL,
    amount integer,
    "entryId" text,
    "reviewedById" text,
    "reviewedAt" timestamp(3) without time zone,
    "rejectReason" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "InvoicePaymentProof_approved_has_entry" CHECK (((status = 'approved'::text) = (("entryId" IS NOT NULL) AND (amount IS NOT NULL) AND (amount > 0)))),
    CONSTRAINT "InvoicePaymentProof_stated_positive" CHECK ((("statedAmount" IS NULL) OR ("statedAmount" > 0))),
    CONSTRAINT "InvoicePaymentProof_status_known" CHECK ((status = ANY (ARRAY['waiting'::text, 'approved'::text, 'rejected'::text])))
);

CREATE TABLE "JournalEntry" (
    id text NOT NULL,
    number text NOT NULL,
    date date NOT NULL,
    memo text NOT NULL,
    source text NOT NULL,
    "documentKey" text NOT NULL,
    currency text NOT NULL,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "JournalLine" (
    id text NOT NULL,
    "entryId" text NOT NULL,
    "accountId" text NOT NULL,
    debit integer DEFAULT 0 NOT NULL,
    credit integer DEFAULT 0 NOT NULL,
    CONSTRAINT "JournalLine_one_side" CHECK ((((debit > 0) AND (credit = 0)) OR ((credit > 0) AND (debit = 0))))
);

CREATE TABLE "LedgerAccount" (
    id text NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    type "LedgerAccountType" NOT NULL,
    "systemKey" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "MediaAsset" (
    id text NOT NULL,
    url text NOT NULL,
    name text NOT NULL,
    alt text,
    "mimeType" text,
    width integer,
    height integer,
    "sizeBytes" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "MetafieldDefinition" (
    id text NOT NULL,
    namespace text NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    description text,
    type text DEFAULT 'single_line_text_field'::text NOT NULL,
    "ownerType" text DEFAULT 'PRODUCT'::text NOT NULL,
    "isList" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "MetafieldValue" (
    id text NOT NULL,
    "definitionId" text NOT NULL,
    "ownerType" text NOT NULL,
    "ownerId" text NOT NULL,
    value text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "Notification" (
    id text NOT NULL,
    "userId" text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    type text NOT NULL,
    "readAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "Order" (
    id text NOT NULL,
    "orderNumber" text NOT NULL,
    "userId" text,
    email text NOT NULL,
    phone text,
    subtotal integer NOT NULL,
    "discountTotal" integer DEFAULT 0 NOT NULL,
    "shippingTotal" integer DEFAULT 0 NOT NULL,
    "taxTotal" integer DEFAULT 0 NOT NULL,
    "grandTotal" integer NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    status "OrderStatus" DEFAULT 'PENDING'::"OrderStatus" NOT NULL,
    "paymentStatus" "PaymentStatus" DEFAULT 'UNPAID'::"PaymentStatus" NOT NULL,
    "fulfillmentStatus" "FulfillmentStatus" DEFAULT 'UNFULFILLED'::"FulfillmentStatus" NOT NULL,
    "paymentMethod" "PaymentMethod" DEFAULT 'COD'::"PaymentMethod" NOT NULL,
    "couponCode" text,
    "shippingAddressJson" text NOT NULL,
    "billingAddressJson" text,
    notes text,
    "trackingNumber" text,
    "shippingMethod" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "giftMessage" text,
    "isGift" boolean DEFAULT false NOT NULL,
    "cashCollected" integer,
    "cashSettledAt" timestamp(3) without time zone,
    "driverId" text,
    "adConsent" text,
    "whatsappUpdates" boolean DEFAULT false NOT NULL,
    lang text,
    channel text,
    "cashierId" text,
    "tendersJson" text,
    "clientRef" text,
    "terminalId" text,
    "lbpRate" integer,
    "posShiftId" text
);

CREATE TABLE "OrderEdit" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    status "OrderEditStatus" DEFAULT 'OPEN'::"OrderEditStatus" NOT NULL,
    "subtotalBefore" integer NOT NULL,
    "subtotalAfter" integer NOT NULL,
    "deltaTotal" integer NOT NULL,
    reason text,
    "createdBy" text,
    "committedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "OrderEditItem" (
    id text NOT NULL,
    "orderEditId" text NOT NULL,
    "orderItemId" text,
    "productId" text NOT NULL,
    "variantId" text,
    quantity integer NOT NULL,
    "unitPrice" integer NOT NULL,
    "totalPrice" integer NOT NULL
);

CREATE TABLE "OrderEvent" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    status text NOT NULL,
    message text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "OrderItem" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    "productId" text NOT NULL,
    "variantId" text,
    name text NOT NULL,
    sku text NOT NULL,
    quantity integer NOT NULL,
    "unitPrice" integer NOT NULL,
    "totalPrice" integer NOT NULL,
    "unitCost" integer
);

CREATE TABLE "OrderNote" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    "userId" text NOT NULL,
    body text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "OutboxMessage" (
    id text NOT NULL,
    kind text NOT NULL,
    "payloadJson" text NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    "nextAttemptAt" timestamp(3) without time zone NOT NULL,
    "lastError" text,
    status text DEFAULT 'pending'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "PaymentProof" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    key text NOT NULL,
    "contentType" text NOT NULL,
    "sizeBytes" integer NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PaymentTransaction" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    provider text NOT NULL,
    "externalId" text,
    status text NOT NULL,
    amount integer NOT NULL,
    currency text NOT NULL,
    "rawJson" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PayrollLine" (
    id text NOT NULL,
    "runId" text NOT NULL,
    "userId" text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    base integer NOT NULL,
    minutes integer DEFAULT 0 NOT NULL,
    rate integer DEFAULT 0 NOT NULL,
    commission integer DEFAULT 0 NOT NULL,
    bonus integer DEFAULT 0 NOT NULL,
    deductions integer DEFAULT 0 NOT NULL,
    advance integer DEFAULT 0 NOT NULL,
    net integer NOT NULL,
    note text,
    CONSTRAINT "PayrollLine_values" CHECK (((base >= 0) AND (commission >= 0) AND (bonus >= 0) AND (deductions >= 0) AND (advance >= 0) AND (net >= 0) AND (net = ((((base + commission) + bonus) - deductions) - advance))))
);

CREATE TABLE "PayrollRun" (
    id text NOT NULL,
    month text NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    total integer DEFAULT 0 NOT NULL,
    method text,
    "paidOn" timestamp(3) without time zone,
    "paidById" text,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "PayrollRun_values" CHECK (((month ~ '^\d{4}-(0[1-9]|1[0-2])$'::text) AND (status = ANY (ARRAY['DRAFT'::text, 'PAID'::text])) AND ((status = 'PAID'::text) = (("paidOn" IS NOT NULL) AND (method = ANY (ARRAY['CASH'::text, 'BANK_TRANSFER'::text]))))))
);

CREATE TABLE "PosCashMovement" (
    id text NOT NULL,
    "shiftId" text NOT NULL,
    type text NOT NULL,
    currency text NOT NULL,
    amount integer NOT NULL,
    reason text NOT NULL,
    "cashierId" text NOT NULL,
    "approvedById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PosExchangeRate" (
    id text NOT NULL,
    "lbpPerUsd" integer NOT NULL,
    "effectiveAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "setById" text NOT NULL,
    note text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PosManagerPin" (
    "userId" text NOT NULL,
    "pinHash" text NOT NULL,
    "failedCount" integer DEFAULT 0 NOT NULL,
    "lockedUntil" timestamp(3) without time zone,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "PosRegister" (
    id text NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "PosShift" (
    id text NOT NULL,
    "registerId" text NOT NULL,
    "cashierId" text NOT NULL,
    "terminalId" text NOT NULL,
    status text DEFAULT 'OPEN'::text NOT NULL,
    "registerOpenKey" text,
    "cashierOpenKey" text,
    "openedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "closedAt" timestamp(3) without time zone,
    "openingUsd" integer NOT NULL,
    "openingLbp" integer NOT NULL,
    "openRate" integer,
    "expectedUsd" integer,
    "expectedLbp" integer,
    "countedUsd" integer,
    "countedLbp" integer,
    "closeRate" integer,
    "closeNote" text,
    "closedById" text,
    "closeApprovedById" text,
    "lastActivityAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PosVoid" (
    id text NOT NULL,
    "cashierId" text NOT NULL,
    "shiftId" text,
    "terminalId" text,
    kind text NOT NULL,
    "productId" text,
    "variantId" text,
    name text NOT NULL,
    sku text,
    quantity integer NOT NULL,
    "unitPrice" integer NOT NULL,
    value integer NOT NULL,
    currency text NOT NULL,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PriceList" (
    id text NOT NULL,
    name text NOT NULL,
    "discountBps" integer DEFAULT 0 NOT NULL,
    "customerTagId" text,
    active boolean DEFAULT true NOT NULL,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "PriceList_discount_range" CHECK ((("discountBps" >= 0) AND ("discountBps" <= 9000))),
    CONSTRAINT "PriceList_has_name" CHECK ((length(btrim(name)) >= 2))
);

CREATE TABLE "PriceListCustomer" (
    "userId" text NOT NULL,
    "priceListId" text NOT NULL,
    "assignedById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "PriceListItem" (
    id text NOT NULL,
    "priceListId" text NOT NULL,
    "productId" text NOT NULL,
    "variantKey" text DEFAULT ''::text NOT NULL,
    price integer NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "PriceListItem_price_range" CHECK (((price >= 0) AND (price <= 1000000000)))
);

CREATE TABLE "Product" (
    id text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    description text,
    "shortDescription" text,
    brand text,
    vendor text,
    "productType" text,
    "basePrice" integer NOT NULL,
    "compareAtPrice" integer,
    "costPrice" integer,
    sku text NOT NULL,
    barcode text,
    status "ProductStatus" DEFAULT 'DRAFT'::"ProductStatus" NOT NULL,
    featured boolean DEFAULT false NOT NULL,
    "seoTitle" text,
    "seoDescription" text,
    "seoImageUrl" text,
    weight double precision,
    "weightUnit" text,
    "requiresShipping" boolean DEFAULT true NOT NULL,
    taxable boolean DEFAULT true NOT NULL,
    "trackInventory" boolean DEFAULT true NOT NULL,
    "continueSellingWhenOutOfStock" boolean DEFAULT false NOT NULL,
    "giftCard" boolean DEFAULT false NOT NULL,
    "salesChannelsJson" text,
    "productTemplate" text DEFAULT 'product'::text,
    "publishedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    preorder boolean DEFAULT false NOT NULL,
    "preorderNote" text,
    "videoUrl" text,
    "sizeGuide" text,
    "refillDays" integer
);

CREATE TABLE "ProductCostChange" (
    id text NOT NULL,
    "productId" text NOT NULL,
    "oldCost" integer,
    "newCost" integer,
    source text NOT NULL,
    reference text,
    "quantityOnHand" integer,
    "quantityReceived" integer,
    "receivedUnitCost" integer,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "ProductImage" (
    id text NOT NULL,
    "productId" text NOT NULL,
    url text NOT NULL,
    alt text,
    "sortOrder" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "ProductTag" (
    id text NOT NULL,
    "productId" text NOT NULL,
    value text NOT NULL
);

CREATE TABLE "ProductVariant" (
    id text NOT NULL,
    "productId" text NOT NULL,
    name text NOT NULL,
    sku text NOT NULL,
    barcode text,
    "optionJson" text NOT NULL,
    price integer,
    "compareAtPrice" integer,
    weight double precision,
    "weightUnit" text
);

CREATE TABLE "PurchaseOrder" (
    id text NOT NULL,
    number text NOT NULL,
    "supplierName" text,
    "locationId" text,
    status "PurchaseOrderStatus" DEFAULT 'DRAFT'::"PurchaseOrderStatus" NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    "totalCost" integer DEFAULT 0 NOT NULL,
    "orderedAt" timestamp(3) without time zone,
    "receivedAt" timestamp(3) without time zone,
    notes text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "vatBps" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "PurchaseOrder_vat_range" CHECK ((("vatBps" >= 0) AND ("vatBps" <= 5000)))
);

CREATE TABLE "PurchaseOrderItem" (
    id text NOT NULL,
    "purchaseOrderId" text NOT NULL,
    "productId" text NOT NULL,
    "variantId" text,
    "quantityOrdered" integer DEFAULT 0 NOT NULL,
    "quantityReceived" integer DEFAULT 0 NOT NULL,
    "unitCost" integer DEFAULT 0 NOT NULL,
    "totalCost" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "PushSubscription" (
    id text NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    "userId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "RateLimitBucket" (
    id text NOT NULL,
    key text NOT NULL,
    count integer DEFAULT 0 NOT NULL,
    "resetAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "RepeatBill" (
    id text NOT NULL,
    "supplierName" text NOT NULL,
    "supplierKey" text NOT NULL,
    description text NOT NULL,
    currency text NOT NULL,
    total integer NOT NULL,
    "vatAmount" integer DEFAULT 0 NOT NULL,
    "everyMonths" integer NOT NULL,
    "dayOfMonth" integer NOT NULL,
    "nextOn" timestamp(3) without time zone NOT NULL,
    "endOn" timestamp(3) without time zone,
    status text DEFAULT 'active'::text NOT NULL,
    reference text,
    notes text,
    "issuedCount" integer DEFAULT 0 NOT NULL,
    "lastBillId" text,
    "lastError" text,
    "createdById" text,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "RepeatBill_day_in_every_month" CHECK ((("dayOfMonth" >= 1) AND ("dayOfMonth" <= 28))),
    CONSTRAINT "RepeatBill_every_known" CHECK (("everyMonths" = ANY (ARRAY[1, 3, 6, 12]))),
    CONSTRAINT "RepeatBill_status_known" CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'ended'::text]))),
    CONSTRAINT "RepeatBill_total_positive" CHECK ((total > 0)),
    CONSTRAINT "RepeatBill_vat_within_total" CHECK ((("vatAmount" >= 0) AND ("vatAmount" < total)))
);

CREATE TABLE "RepeatInvoice" (
    id text NOT NULL,
    "userId" text NOT NULL,
    currency text NOT NULL,
    total integer NOT NULL,
    "everyMonths" integer NOT NULL,
    "dayOfMonth" integer NOT NULL,
    "nextOn" timestamp(3) without time zone NOT NULL,
    "endOn" timestamp(3) without time zone,
    status text DEFAULT 'active'::text NOT NULL,
    "sendEmail" boolean DEFAULT true NOT NULL,
    reference text,
    notes text,
    "issuedCount" integer DEFAULT 0 NOT NULL,
    "lastInvoiceId" text,
    "lastError" text,
    "createdById" text,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "vatAmount" integer DEFAULT 0 NOT NULL,
    "vatBps" integer DEFAULT 0 NOT NULL,
    "inLbp" boolean DEFAULT false NOT NULL,
    CONSTRAINT "RepeatInvoice_day" CHECK ((("dayOfMonth" >= 1) AND ("dayOfMonth" <= 28))),
    CONSTRAINT "RepeatInvoice_every" CHECK (("everyMonths" = ANY (ARRAY[1, 3, 6, 12]))),
    CONSTRAINT "RepeatInvoice_status_known" CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'ended'::text]))),
    CONSTRAINT "RepeatInvoice_total_positive" CHECK ((total > 0)),
    CONSTRAINT "RepeatInvoice_vat_range" CHECK ((("vatAmount" >= 0) AND ("vatAmount" < total) AND (("vatBps" >= 0) AND ("vatBps" <= 5000))))
);

CREATE TABLE "RepeatInvoiceLine" (
    id text NOT NULL,
    "repeatId" text NOT NULL,
    description text NOT NULL,
    "productId" text,
    quantity integer NOT NULL,
    "unitPrice" integer NOT NULL,
    total integer NOT NULL,
    CONSTRAINT "RepeatInvoiceLine_amounts" CHECK (((quantity > 0) AND ("unitPrice" >= 0) AND (total = (quantity * "unitPrice"))))
);

CREATE TABLE "ReturnItem" (
    id text NOT NULL,
    "returnRequestId" text NOT NULL,
    "orderItemId" text NOT NULL,
    "productId" text NOT NULL,
    "variantId" text,
    quantity integer DEFAULT 1 NOT NULL,
    condition text
);

CREATE TABLE "ReturnRequest" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    "customerId" text,
    status "ReturnStatus" DEFAULT 'REQUESTED'::"ReturnStatus" NOT NULL,
    reason text NOT NULL,
    notes text,
    "refundAmount" integer DEFAULT 0 NOT NULL,
    restock boolean DEFAULT true NOT NULL,
    "receivedAt" timestamp(3) without time zone,
    "refundedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "approvedById" text,
    "cashierId" text,
    "clientRef" text,
    "exchangeOrderId" text,
    "posShiftId" text,
    "refundJson" text
);

CREATE TABLE "Setting" (
    id text NOT NULL,
    key text NOT NULL,
    value text NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "ShippingRate" (
    id text NOT NULL,
    "zoneId" text NOT NULL,
    name text NOT NULL,
    price integer NOT NULL,
    "freeAbove" integer,
    "estimatedDays" integer,
    "isActive" boolean DEFAULT true NOT NULL
);

CREATE TABLE "ShippingZone" (
    id text NOT NULL,
    name text NOT NULL,
    countries text NOT NULL,
    regions text,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "StaffAdvance" (
    id text NOT NULL,
    "userId" text NOT NULL,
    amount integer NOT NULL,
    method text NOT NULL,
    "paidOn" timestamp(3) without time zone NOT NULL,
    note text,
    "createdById" text,
    "voidedAt" timestamp(3) without time zone,
    "voidedById" text,
    "voidReason" text,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "StaffAdvance_values" CHECK (((amount > 0) AND (amount <= 100000000) AND (method = ANY (ARRAY['CASH'::text, 'BANK_TRANSFER'::text])))),
    CONSTRAINT "StaffAdvance_void_has_reason" CHECK ((("voidedAt" IS NULL) = ("voidReason" IS NULL)))
);

CREATE TABLE "StaffChannel" (
    id text NOT NULL,
    key text NOT NULL,
    kind text DEFAULT 'team'::text NOT NULL,
    "lastMessageAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "StaffChannelMember" (
    "channelId" text NOT NULL,
    "userId" text NOT NULL,
    "lastReadAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    muted boolean DEFAULT false NOT NULL
);

CREATE TABLE "StaffMessage" (
    id text NOT NULL,
    "channelId" text NOT NULL,
    "authorId" text NOT NULL,
    "authorName" text NOT NULL,
    text text NOT NULL,
    "deletedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "StaffPay" (
    "userId" text NOT NULL,
    kind text NOT NULL,
    amount integer NOT NULL,
    "includeCommission" boolean DEFAULT true NOT NULL,
    "updatedById" text,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    CONSTRAINT "StaffPay_values" CHECK (((kind = ANY (ARRAY['MONTHLY'::text, 'HOURLY'::text])) AND (amount > 0) AND (amount <= 100000000)))
);

CREATE TABLE "StockBatch" (
    id text NOT NULL,
    "inventoryId" text NOT NULL,
    "productId" text NOT NULL,
    "variantId" text,
    "locationId" text,
    lot text NOT NULL,
    "expiresOn" date,
    "receivedQty" integer NOT NULL,
    "receivedOn" date NOT NULL,
    note text,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "closedAt" timestamp(3) without time zone,
    "closedReason" text,
    "writtenOff" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "StockBatch_closed_has_reason" CHECK ((("closedAt" IS NULL) = ("closedReason" IS NULL))),
    CONSTRAINT "StockBatch_quantities" CHECK ((("receivedQty" > 0) AND ("writtenOff" >= 0) AND ("writtenOff" <= "receivedQty")))
);

CREATE TABLE "StockTake" (
    id text NOT NULL,
    number text NOT NULL,
    "locationId" text,
    status text DEFAULT 'OPEN'::text NOT NULL,
    note text,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "postedAt" timestamp(3) without time zone,
    "postedById" text,
    "valueGain" integer,
    "valueLoss" integer,
    "cancelledAt" timestamp(3) without time zone,
    CONSTRAINT "StockTake_status" CHECK ((status = ANY (ARRAY['OPEN'::text, 'POSTED'::text, 'CANCELLED'::text])))
);

CREATE TABLE "StockTakeLine" (
    id text NOT NULL,
    "takeId" text NOT NULL,
    "inventoryId" text NOT NULL,
    expected integer NOT NULL,
    counted integer NOT NULL,
    "unitCost" integer,
    "countedById" text,
    "countedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "StockTakeLine_counts" CHECK (((counted >= 0) AND (counted <= 10000000)))
);

CREATE TABLE "StoreLocation" (
    id text NOT NULL,
    name text NOT NULL,
    handle text NOT NULL,
    "addressJson" text,
    phone text,
    status "LocationStatus" DEFAULT 'ACTIVE'::"LocationStatus" NOT NULL,
    "isDefault" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "SupplierBill" (
    id text NOT NULL,
    number text NOT NULL,
    "supplierName" text NOT NULL,
    "supplierKey" text NOT NULL,
    source "SupplierBillSource" DEFAULT 'MANUAL'::"SupplierBillSource" NOT NULL,
    "purchaseOrderId" text,
    reference text,
    currency text NOT NULL,
    total integer NOT NULL,
    "issuedOn" timestamp(3) without time zone NOT NULL,
    "dueOn" timestamp(3) without time zone NOT NULL,
    notes text,
    "createdById" text,
    "voidedAt" timestamp(3) without time zone,
    "voidedById" text,
    "voidReason" text,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "vatAmount" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "SupplierBill_due_after_issue" CHECK (("dueOn" >= "issuedOn")),
    CONSTRAINT "SupplierBill_total_positive" CHECK ((total > 0)),
    CONSTRAINT "SupplierBill_vat_range" CHECK ((("vatAmount" >= 0) AND ("vatAmount" < total))),
    CONSTRAINT "SupplierBill_void_has_reason" CHECK ((("voidedAt" IS NULL) = ("voidReason" IS NULL)))
);

CREATE TABLE "SupplierBillLine" (
    id text NOT NULL,
    "billId" text NOT NULL,
    description text NOT NULL,
    "productId" text,
    "variantId" text,
    quantity integer NOT NULL,
    "unitCost" integer NOT NULL,
    total integer NOT NULL,
    CONSTRAINT "SupplierBillLine_amounts" CHECK (((quantity > 0) AND ("unitCost" >= 0) AND (total = (quantity * "unitCost"))))
);

CREATE TABLE "SupplierPayment" (
    id text NOT NULL,
    number text NOT NULL,
    "supplierName" text NOT NULL,
    "supplierKey" text NOT NULL,
    "billId" text,
    amount integer NOT NULL,
    currency text NOT NULL,
    method text NOT NULL,
    "paidOn" timestamp(3) without time zone NOT NULL,
    reference text,
    notes text,
    "createdById" text,
    "voidedAt" timestamp(3) without time zone,
    "voidedById" text,
    "voidReason" text,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "SupplierPayment_amount_positive" CHECK ((amount > 0)),
    CONSTRAINT "SupplierPayment_void_has_reason" CHECK ((("voidedAt" IS NULL) = ("voidReason" IS NULL)))
);

CREATE TABLE "SupplierReturn" (
    id text NOT NULL,
    number text NOT NULL,
    "billId" text NOT NULL,
    "supplierName" text NOT NULL,
    "supplierKey" text NOT NULL,
    currency text NOT NULL,
    total integer NOT NULL,
    "vatAmount" integer DEFAULT 0 NOT NULL,
    reason text NOT NULL,
    "issuedOn" timestamp(3) without time zone NOT NULL,
    "locationId" text,
    "refundMethod" text,
    "refundAmount" integer DEFAULT 0 NOT NULL,
    "paymentId" text,
    "createdById" text,
    "clientRef" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "SupplierReturn_amounts" CHECK (((total > 0) AND ("vatAmount" >= 0) AND ("vatAmount" < total) AND ("refundAmount" >= 0) AND ("refundAmount" <= total))),
    CONSTRAINT "SupplierReturn_credit_row" CHECK ((("paymentId" IS NULL) = ("refundAmount" = total))),
    CONSTRAINT "SupplierReturn_has_reason" CHECK ((length(btrim(reason)) >= 3)),
    CONSTRAINT "SupplierReturn_refund_method" CHECK (((("refundAmount" = 0) AND ("refundMethod" IS NULL)) OR (("refundAmount" > 0) AND ("refundMethod" = ANY (ARRAY['CASH'::text, 'BANK_TRANSFER'::text, 'CARD'::text])))))
);

CREATE TABLE "SupplierReturnLine" (
    id text NOT NULL,
    "returnId" text NOT NULL,
    "billLineId" text NOT NULL,
    description text NOT NULL,
    "productId" text,
    "variantId" text,
    quantity integer NOT NULL,
    "unitCost" integer NOT NULL,
    total integer NOT NULL,
    CONSTRAINT "SupplierReturnLine_amounts" CHECK (((quantity > 0) AND ("unitCost" >= 0) AND (total = (quantity * "unitCost"))))
);

CREATE TABLE "TaxRate" (
    id text NOT NULL,
    name text NOT NULL,
    countries text NOT NULL,
    rate double precision NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "TimeEntry" (
    id text NOT NULL,
    "userId" text NOT NULL,
    "clockIn" timestamp(3) without time zone NOT NULL,
    "clockOut" timestamp(3) without time zone,
    note text,
    "editedById" text,
    "editedAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "TimeEntry_order" CHECK ((("clockOut" IS NULL) OR ("clockOut" > "clockIn")))
);

CREATE TABLE "User" (
    id text NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    phone text,
    role "Role" DEFAULT 'CUSTOMER'::"Role" NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "sessionsRevokedAt" timestamp(3) without time zone,
    "staffRoleId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "avatarUrl" text
);

CREATE TABLE "WalletTransaction" (
    id text NOT NULL,
    "userId" text NOT NULL,
    amount integer NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    type text NOT NULL,
    reason text,
    "referenceId" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "WebhookEndpoint" (
    id text NOT NULL,
    topic text NOT NULL,
    "endpointUrl" text NOT NULL,
    secret text NOT NULL,
    status "WebhookStatus" DEFAULT 'ACTIVE'::"WebhookStatus" NOT NULL,
    "lastStatus" integer,
    "lastError" text,
    "lastSentAt" timestamp(3) without time zone,
    "lastPayload" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);

CREATE TABLE "WholesaleInquiry" (
    id text NOT NULL,
    "businessName" text NOT NULL,
    "contactName" text NOT NULL,
    email text NOT NULL,
    phone text NOT NULL,
    city text,
    interest text,
    message text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    status text DEFAULT 'NEW'::text NOT NULL,
    "handledAt" timestamp(3) without time zone
);

ALTER TABLE ONLY "AccountingPeriodClose"
    ADD CONSTRAINT "AccountingPeriodClose_pkey" PRIMARY KEY (month);

ALTER TABLE ONLY "Address"
    ADD CONSTRAINT "Address_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ApiCredential"
    ADD CONSTRAINT "ApiCredential_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ApprovalRequest"
    ADD CONSTRAINT "ApprovalRequest_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ApprovalRule"
    ADD CONSTRAINT "ApprovalRule_pkey" PRIMARY KEY (kind);

ALTER TABLE ONLY "AuditLog"
    ADD CONSTRAINT "AuditLog_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "BankMatch"
    ADD CONSTRAINT "BankMatch_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "BankReconciliation"
    ADD CONSTRAINT "BankReconciliation_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "BankStatementImport"
    ADD CONSTRAINT "BankStatementImport_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "BankStatementLine"
    ADD CONSTRAINT "BankStatementLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "BudgetLine"
    ADD CONSTRAINT "BudgetLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CoinTransaction"
    ADD CONSTRAINT "CoinTransaction_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CollectionProduct"
    ADD CONSTRAINT "CollectionProduct_pkey" PRIMARY KEY ("collectionId", "productId");

ALTER TABLE ONLY "Collection"
    ADD CONSTRAINT "Collection_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Counter"
    ADD CONSTRAINT "Counter_pkey" PRIMARY KEY (name);

ALTER TABLE ONLY "Coupon"
    ADD CONSTRAINT "Coupon_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CreditNoteLine"
    ADD CONSTRAINT "CreditNoteLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CreditNote"
    ADD CONSTRAINT "CreditNote_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CustomerAccountEntry"
    ADD CONSTRAINT "CustomerAccountEntry_pkey" PRIMARY KEY (id);

ALTER TABLE "CustomerAccountEntry"
    ADD CONSTRAINT "CustomerAccountEntry_writeoff_negative" CHECK (((type <> 'WRITE_OFF'::text) OR (amount < 0))) NOT VALID;

ALTER TABLE ONLY "CustomerAccount"
    ADD CONSTRAINT "CustomerAccount_pkey" PRIMARY KEY ("userId");

ALTER TABLE ONLY "CustomerInvoiceLine"
    ADD CONSTRAINT "CustomerInvoiceLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CustomerInvoice"
    ADD CONSTRAINT "CustomerInvoice_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CustomerQuoteLine"
    ADD CONSTRAINT "CustomerQuoteLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CustomerQuote"
    ADD CONSTRAINT "CustomerQuote_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CustomerSegmentMember"
    ADD CONSTRAINT "CustomerSegmentMember_pkey" PRIMARY KEY ("segmentId", "customerId");

ALTER TABLE ONLY "CustomerSegment"
    ADD CONSTRAINT "CustomerSegment_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "CustomerTagMember"
    ADD CONSTRAINT "CustomerTagMember_pkey" PRIMARY KEY ("tagId", "customerId");

ALTER TABLE ONLY "CustomerTag"
    ADD CONSTRAINT "CustomerTag_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "DeliveryTracking"
    ADD CONSTRAINT "DeliveryTracking_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "DraftOrderItem"
    ADD CONSTRAINT "DraftOrderItem_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "DraftOrder"
    ADD CONSTRAINT "DraftOrder_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Driver"
    ADD CONSTRAINT "Driver_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "EmailLog"
    ADD CONSTRAINT "EmailLog_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "EmailOptOut"
    ADD CONSTRAINT "EmailOptOut_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Expense"
    ADD CONSTRAINT "Expense_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "FixedAsset"
    ADD CONSTRAINT "FixedAsset_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "FulfillmentLine"
    ADD CONSTRAINT "FulfillmentLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Fulfillment"
    ADD CONSTRAINT "Fulfillment_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "GiftCard"
    ADD CONSTRAINT "GiftCard_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "InventoryItem"
    ADD CONSTRAINT "InventoryItem_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "InventoryMovement"
    ADD CONSTRAINT "InventoryMovement_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "InventoryTransferItem"
    ADD CONSTRAINT "InventoryTransferItem_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "InventoryTransfer"
    ADD CONSTRAINT "InventoryTransfer_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "InvoicePaymentProof"
    ADD CONSTRAINT "InvoicePaymentProof_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "InvoicePayment"
    ADD CONSTRAINT "InvoicePayment_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "JournalEntry"
    ADD CONSTRAINT "JournalEntry_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "JournalLine"
    ADD CONSTRAINT "JournalLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "LedgerAccount"
    ADD CONSTRAINT "LedgerAccount_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "MediaAsset"
    ADD CONSTRAINT "MediaAsset_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "MetafieldDefinition"
    ADD CONSTRAINT "MetafieldDefinition_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "MetafieldValue"
    ADD CONSTRAINT "MetafieldValue_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Notification"
    ADD CONSTRAINT "Notification_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "OrderEditItem"
    ADD CONSTRAINT "OrderEditItem_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "OrderEdit"
    ADD CONSTRAINT "OrderEdit_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "OrderEvent"
    ADD CONSTRAINT "OrderEvent_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "OrderItem"
    ADD CONSTRAINT "OrderItem_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "OrderNote"
    ADD CONSTRAINT "OrderNote_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Order"
    ADD CONSTRAINT "Order_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "OutboxMessage"
    ADD CONSTRAINT "OutboxMessage_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PaymentProof"
    ADD CONSTRAINT "PaymentProof_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PaymentTransaction"
    ADD CONSTRAINT "PaymentTransaction_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PayrollLine"
    ADD CONSTRAINT "PayrollLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PayrollRun"
    ADD CONSTRAINT "PayrollRun_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PosCashMovement"
    ADD CONSTRAINT "PosCashMovement_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PosExchangeRate"
    ADD CONSTRAINT "PosExchangeRate_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PosManagerPin"
    ADD CONSTRAINT "PosManagerPin_pkey" PRIMARY KEY ("userId");

ALTER TABLE ONLY "PosRegister"
    ADD CONSTRAINT "PosRegister_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PosShift"
    ADD CONSTRAINT "PosShift_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PosVoid"
    ADD CONSTRAINT "PosVoid_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PriceListCustomer"
    ADD CONSTRAINT "PriceListCustomer_pkey" PRIMARY KEY ("userId");

ALTER TABLE ONLY "PriceListItem"
    ADD CONSTRAINT "PriceListItem_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PriceList"
    ADD CONSTRAINT "PriceList_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ProductCostChange"
    ADD CONSTRAINT "ProductCostChange_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ProductImage"
    ADD CONSTRAINT "ProductImage_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ProductTag"
    ADD CONSTRAINT "ProductTag_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ProductVariant"
    ADD CONSTRAINT "ProductVariant_pkey" PRIMARY KEY (id);

ALTER TABLE "Product"
    ADD CONSTRAINT "Product_costPrice_not_negative" CHECK ((("costPrice" IS NULL) OR ("costPrice" >= 0))) NOT VALID;

ALTER TABLE ONLY "Product"
    ADD CONSTRAINT "Product_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PurchaseOrderItem"
    ADD CONSTRAINT "PurchaseOrderItem_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "PushSubscription"
    ADD CONSTRAINT "PushSubscription_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "RateLimitBucket"
    ADD CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "RepeatBill"
    ADD CONSTRAINT "RepeatBill_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "RepeatInvoiceLine"
    ADD CONSTRAINT "RepeatInvoiceLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "RepeatInvoice"
    ADD CONSTRAINT "RepeatInvoice_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ReturnItem"
    ADD CONSTRAINT "ReturnItem_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ReturnRequest"
    ADD CONSTRAINT "ReturnRequest_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "Setting"
    ADD CONSTRAINT "Setting_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ShippingRate"
    ADD CONSTRAINT "ShippingRate_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "ShippingZone"
    ADD CONSTRAINT "ShippingZone_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "StaffAdvance"
    ADD CONSTRAINT "StaffAdvance_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "StaffChannelMember"
    ADD CONSTRAINT "StaffChannelMember_pkey" PRIMARY KEY ("channelId", "userId");

ALTER TABLE ONLY "StaffChannel"
    ADD CONSTRAINT "StaffChannel_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "StaffMessage"
    ADD CONSTRAINT "StaffMessage_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "StaffPay"
    ADD CONSTRAINT "StaffPay_pkey" PRIMARY KEY ("userId");

ALTER TABLE ONLY "StockBatch"
    ADD CONSTRAINT "StockBatch_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "StockTakeLine"
    ADD CONSTRAINT "StockTakeLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "StockTake"
    ADD CONSTRAINT "StockTake_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "StoreLocation"
    ADD CONSTRAINT "StoreLocation_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "SupplierBillLine"
    ADD CONSTRAINT "SupplierBillLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "SupplierBill"
    ADD CONSTRAINT "SupplierBill_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "SupplierPayment"
    ADD CONSTRAINT "SupplierPayment_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "SupplierReturnLine"
    ADD CONSTRAINT "SupplierReturnLine_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "SupplierReturn"
    ADD CONSTRAINT "SupplierReturn_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "TaxRate"
    ADD CONSTRAINT "TaxRate_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "TimeEntry"
    ADD CONSTRAINT "TimeEntry_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "User"
    ADD CONSTRAINT "User_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "WalletTransaction"
    ADD CONSTRAINT "WalletTransaction_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "WebhookEndpoint"
    ADD CONSTRAINT "WebhookEndpoint_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY "WholesaleInquiry"
    ADD CONSTRAINT "WholesaleInquiry_pkey" PRIMARY KEY (id);

CREATE UNIQUE INDEX "ApiCredential_keyHash_key" ON "ApiCredential" USING btree ("keyHash");

CREATE UNIQUE INDEX "ApiCredential_keyPrefix_key" ON "ApiCredential" USING btree ("keyPrefix");

CREATE INDEX "ApprovalRequest_kind_entityId_status_idx" ON "ApprovalRequest" USING btree (kind, "entityId", status);

CREATE INDEX "ApprovalRequest_status_createdAt_idx" ON "ApprovalRequest" USING btree (status, "createdAt");

CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog" USING btree ("createdAt");

CREATE INDEX "AuditLog_entity_entityId_idx" ON "AuditLog" USING btree (entity, "entityId");

CREATE UNIQUE INDEX "BankMatch_journalLineId_key" ON "BankMatch" USING btree ("journalLineId");

CREATE INDEX "BankMatch_statementLineId_idx" ON "BankMatch" USING btree ("statementLineId");

CREATE UNIQUE INDEX "BankReconciliation_accountKey_throughDate_key" ON "BankReconciliation" USING btree ("accountKey", "throughDate");

CREATE INDEX "BankStatementLine_accountKey_date_idx" ON "BankStatementLine" USING btree ("accountKey", date);

CREATE UNIQUE INDEX "BankStatementLine_fingerprint_key" ON "BankStatementLine" USING btree (fingerprint);

CREATE UNIQUE INDEX "BudgetLine_year_accountId_month_key" ON "BudgetLine" USING btree (year, "accountId", month);

CREATE INDEX "BudgetLine_year_idx" ON "BudgetLine" USING btree (year);

CREATE INDEX "CoinTransaction_userId_createdAt_idx" ON "CoinTransaction" USING btree ("userId", "createdAt");

CREATE UNIQUE INDEX "CoinTransaction_userId_referenceId_type_key" ON "CoinTransaction" USING btree ("userId", "referenceId", type);

CREATE UNIQUE INDEX "Collection_slug_key" ON "Collection" USING btree (slug);

CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon" USING btree (code);

CREATE INDEX "CreditNoteLine_creditNoteId_idx" ON "CreditNoteLine" USING btree ("creditNoteId");

CREATE UNIQUE INDEX "CreditNote_clientRef_key" ON "CreditNote" USING btree ("clientRef");

CREATE INDEX "CreditNote_invoiceId_idx" ON "CreditNote" USING btree ("invoiceId");

CREATE UNIQUE INDEX "CreditNote_number_key" ON "CreditNote" USING btree (number);

CREATE INDEX "CreditNote_userId_issuedOn_idx" ON "CreditNote" USING btree ("userId", "issuedOn");

CREATE UNIQUE INDEX "CustomerAccountEntry_clientRef_key" ON "CustomerAccountEntry" USING btree ("clientRef");

CREATE INDEX "CustomerAccountEntry_createdAt_idx" ON "CustomerAccountEntry" USING btree ("createdAt");

CREATE INDEX "CustomerAccountEntry_invoiceId_idx" ON "CustomerAccountEntry" USING btree ("invoiceId");

CREATE INDEX "CustomerAccountEntry_shiftId_idx" ON "CustomerAccountEntry" USING btree ("shiftId");

CREATE INDEX "CustomerAccountEntry_userId_createdAt_idx" ON "CustomerAccountEntry" USING btree ("userId", "createdAt");

CREATE INDEX "CustomerInvoiceLine_invoiceId_idx" ON "CustomerInvoiceLine" USING btree ("invoiceId");

CREATE UNIQUE INDEX "CustomerInvoice_clientRef_key" ON "CustomerInvoice" USING btree ("clientRef");

CREATE INDEX "CustomerInvoice_dueOn_idx" ON "CustomerInvoice" USING btree ("dueOn");

CREATE UNIQUE INDEX "CustomerInvoice_number_key" ON "CustomerInvoice" USING btree (number);

CREATE INDEX "CustomerInvoice_userId_issuedOn_idx" ON "CustomerInvoice" USING btree ("userId", "issuedOn");

CREATE INDEX "CustomerQuoteLine_quoteId_idx" ON "CustomerQuoteLine" USING btree ("quoteId");

CREATE UNIQUE INDEX "CustomerQuote_clientRef_key" ON "CustomerQuote" USING btree ("clientRef");

CREATE UNIQUE INDEX "CustomerQuote_invoiceId_key" ON "CustomerQuote" USING btree ("invoiceId");

CREATE UNIQUE INDEX "CustomerQuote_number_key" ON "CustomerQuote" USING btree (number);

CREATE INDEX "CustomerQuote_status_validUntil_idx" ON "CustomerQuote" USING btree (status, "validUntil");

CREATE INDEX "CustomerQuote_userId_issuedOn_idx" ON "CustomerQuote" USING btree ("userId", "issuedOn");

CREATE INDEX "CustomerSegmentMember_customerId_idx" ON "CustomerSegmentMember" USING btree ("customerId");

CREATE INDEX "CustomerTagMember_customerId_idx" ON "CustomerTagMember" USING btree ("customerId");

CREATE UNIQUE INDEX "CustomerTag_value_key" ON "CustomerTag" USING btree (value);

CREATE INDEX "DeliveryTracking_active_idx" ON "DeliveryTracking" USING btree (active);

CREATE INDEX "DeliveryTracking_lastLocationUpdatedAt_idx" ON "DeliveryTracking" USING btree ("lastLocationUpdatedAt");

CREATE UNIQUE INDEX "DeliveryTracking_orderId_key" ON "DeliveryTracking" USING btree ("orderId");

CREATE UNIQUE INDEX "DeliveryTracking_trackingToken_key" ON "DeliveryTracking" USING btree ("trackingToken");

CREATE INDEX "DraftOrderItem_draftOrderId_idx" ON "DraftOrderItem" USING btree ("draftOrderId");

CREATE INDEX "DraftOrder_createdAt_idx" ON "DraftOrder" USING btree ("createdAt");

CREATE INDEX "DraftOrder_customerId_idx" ON "DraftOrder" USING btree ("customerId");

CREATE UNIQUE INDEX "DraftOrder_orderNumber_key" ON "DraftOrder" USING btree ("orderNumber");

CREATE INDEX "DraftOrder_status_idx" ON "DraftOrder" USING btree (status);

CREATE UNIQUE INDEX "Driver_token_key" ON "Driver" USING btree (token);

CREATE INDEX "EmailLog_createdAt_idx" ON "EmailLog" USING btree ("createdAt");

CREATE UNIQUE INDEX "EmailOptOut_email_key" ON "EmailOptOut" USING btree (email);

CREATE INDEX "Expense_startsOn_idx" ON "Expense" USING btree ("startsOn");

CREATE UNIQUE INDEX "FixedAsset_number_key" ON "FixedAsset" USING btree (number);

CREATE INDEX "FulfillmentLine_fulfillmentId_idx" ON "FulfillmentLine" USING btree ("fulfillmentId");

CREATE INDEX "FulfillmentLine_orderItemId_idx" ON "FulfillmentLine" USING btree ("orderItemId");

CREATE INDEX "Fulfillment_orderId_idx" ON "Fulfillment" USING btree ("orderId");

CREATE INDEX "Fulfillment_status_idx" ON "Fulfillment" USING btree (status);

CREATE UNIQUE INDEX "GiftCard_code_key" ON "GiftCard" USING btree (code);

CREATE INDEX "GiftCard_customerId_idx" ON "GiftCard" USING btree ("customerId");

CREATE INDEX "GiftCard_status_idx" ON "GiftCard" USING btree (status);

CREATE INDEX "InventoryItem_productId_variantId_idx" ON "InventoryItem" USING btree ("productId", "variantId");

CREATE UNIQUE INDEX "InventoryItem_productId_variantId_locationId_key" ON "InventoryItem" USING btree ("productId", "variantId", "locationId");

CREATE INDEX "InventoryTransferItem_productId_variantId_idx" ON "InventoryTransferItem" USING btree ("productId", "variantId");

CREATE INDEX "InventoryTransferItem_transferId_idx" ON "InventoryTransferItem" USING btree ("transferId");

CREATE INDEX "InventoryTransfer_createdAt_idx" ON "InventoryTransfer" USING btree ("createdAt");

CREATE UNIQUE INDEX "InventoryTransfer_reference_key" ON "InventoryTransfer" USING btree (reference);

CREATE INDEX "InventoryTransfer_status_idx" ON "InventoryTransfer" USING btree (status);

CREATE UNIQUE INDEX "InvoicePaymentProof_entryId_key" ON "InvoicePaymentProof" USING btree ("entryId");

CREATE INDEX "InvoicePaymentProof_invoiceId_createdAt_idx" ON "InvoicePaymentProof" USING btree ("invoiceId", "createdAt");

CREATE UNIQUE INDEX "InvoicePaymentProof_key_key" ON "InvoicePaymentProof" USING btree (key);

CREATE INDEX "InvoicePaymentProof_status_createdAt_idx" ON "InvoicePaymentProof" USING btree (status, "createdAt");

CREATE INDEX "InvoicePaymentProof_userId_createdAt_idx" ON "InvoicePaymentProof" USING btree ("userId", "createdAt");

CREATE UNIQUE INDEX "InvoicePayment_entryId_key" ON "InvoicePayment" USING btree ("entryId");

CREATE UNIQUE INDEX "InvoicePayment_gatewayRef_key" ON "InvoicePayment" USING btree ("gatewayRef");

CREATE INDEX "InvoicePayment_invoiceId_createdAt_idx" ON "InvoicePayment" USING btree ("invoiceId", "createdAt");

CREATE INDEX "InvoicePayment_status_createdAt_idx" ON "InvoicePayment" USING btree (status, "createdAt");

CREATE INDEX "InvoicePayment_userId_createdAt_idx" ON "InvoicePayment" USING btree ("userId", "createdAt");

CREATE INDEX "JournalEntry_date_idx" ON "JournalEntry" USING btree (date);

CREATE INDEX "JournalEntry_documentKey_idx" ON "JournalEntry" USING btree ("documentKey");

CREATE UNIQUE INDEX "JournalEntry_number_key" ON "JournalEntry" USING btree (number);

CREATE INDEX "JournalEntry_source_date_idx" ON "JournalEntry" USING btree (source, date);

CREATE INDEX "JournalLine_accountId_idx" ON "JournalLine" USING btree ("accountId");

CREATE INDEX "JournalLine_entryId_idx" ON "JournalLine" USING btree ("entryId");

CREATE UNIQUE INDEX "LedgerAccount_code_key" ON "LedgerAccount" USING btree (code);

CREATE UNIQUE INDEX "LedgerAccount_systemKey_key" ON "LedgerAccount" USING btree ("systemKey");

CREATE UNIQUE INDEX "MetafieldDefinition_namespace_key_ownerType_key" ON "MetafieldDefinition" USING btree (namespace, key, "ownerType");

CREATE UNIQUE INDEX "MetafieldValue_definitionId_ownerId_key" ON "MetafieldValue" USING btree ("definitionId", "ownerId");

CREATE INDEX "MetafieldValue_ownerType_ownerId_idx" ON "MetafieldValue" USING btree ("ownerType", "ownerId");

CREATE INDEX "Notification_userId_readAt_idx" ON "Notification" USING btree ("userId", "readAt");

CREATE INDEX "OrderEditItem_orderEditId_idx" ON "OrderEditItem" USING btree ("orderEditId");

CREATE INDEX "OrderEdit_orderId_idx" ON "OrderEdit" USING btree ("orderId");

CREATE INDEX "OrderEdit_status_idx" ON "OrderEdit" USING btree (status);

CREATE INDEX "Order_channel_createdAt_idx" ON "Order" USING btree (channel, "createdAt");

CREATE UNIQUE INDEX "Order_clientRef_key" ON "Order" USING btree ("clientRef");

CREATE INDEX "Order_createdAt_idx" ON "Order" USING btree ("createdAt");

CREATE INDEX "Order_driverId_idx" ON "Order" USING btree ("driverId");

CREATE UNIQUE INDEX "Order_orderNumber_key" ON "Order" USING btree ("orderNumber");

CREATE INDEX "Order_posShiftId_idx" ON "Order" USING btree ("posShiftId");

CREATE INDEX "Order_status_idx" ON "Order" USING btree (status);

CREATE INDEX "Order_userId_idx" ON "Order" USING btree ("userId");

CREATE INDEX "OutboxMessage_status_nextAttemptAt_idx" ON "OutboxMessage" USING btree (status, "nextAttemptAt");

CREATE UNIQUE INDEX "PaymentProof_key_key" ON "PaymentProof" USING btree (key);

CREATE INDEX "PaymentProof_orderId_idx" ON "PaymentProof" USING btree ("orderId");

CREATE UNIQUE INDEX "PayrollLine_runId_userId_key" ON "PayrollLine" USING btree ("runId", "userId");

CREATE UNIQUE INDEX "PayrollRun_month_key" ON "PayrollRun" USING btree (month);

CREATE INDEX "PosCashMovement_shiftId_idx" ON "PosCashMovement" USING btree ("shiftId");

CREATE INDEX "PosExchangeRate_effectiveAt_idx" ON "PosExchangeRate" USING btree ("effectiveAt");

CREATE UNIQUE INDEX "PosRegister_name_key" ON "PosRegister" USING btree (name);

CREATE INDEX "PosShift_cashierId_openedAt_idx" ON "PosShift" USING btree ("cashierId", "openedAt");

CREATE UNIQUE INDEX "PosShift_cashierOpenKey_key" ON "PosShift" USING btree ("cashierOpenKey");

CREATE INDEX "PosShift_openedAt_idx" ON "PosShift" USING btree ("openedAt");

CREATE INDEX "PosShift_registerId_openedAt_idx" ON "PosShift" USING btree ("registerId", "openedAt");

CREATE UNIQUE INDEX "PosShift_registerOpenKey_key" ON "PosShift" USING btree ("registerOpenKey");

CREATE INDEX "PosVoid_cashierId_createdAt_idx" ON "PosVoid" USING btree ("cashierId", "createdAt");

CREATE UNIQUE INDEX "PosVoid_clientRef_key" ON "PosVoid" USING btree ("clientRef");

CREATE INDEX "PosVoid_createdAt_idx" ON "PosVoid" USING btree ("createdAt");

CREATE INDEX "PosVoid_shiftId_idx" ON "PosVoid" USING btree ("shiftId");

CREATE INDEX "PriceListCustomer_priceListId_idx" ON "PriceListCustomer" USING btree ("priceListId");

CREATE UNIQUE INDEX "PriceListItem_priceListId_productId_variantKey_key" ON "PriceListItem" USING btree ("priceListId", "productId", "variantKey");

CREATE INDEX "PriceListItem_productId_idx" ON "PriceListItem" USING btree ("productId");

CREATE UNIQUE INDEX "PriceList_name_key" ON "PriceList" USING btree (name);

CREATE INDEX "ProductCostChange_createdAt_idx" ON "ProductCostChange" USING btree ("createdAt");

CREATE INDEX "ProductCostChange_productId_createdAt_idx" ON "ProductCostChange" USING btree ("productId", "createdAt");

CREATE UNIQUE INDEX "ProductTag_productId_value_key" ON "ProductTag" USING btree ("productId", value);

CREATE UNIQUE INDEX "ProductVariant_barcode_key" ON "ProductVariant" USING btree (barcode);

CREATE UNIQUE INDEX "ProductVariant_sku_key" ON "ProductVariant" USING btree (sku);

CREATE UNIQUE INDEX "Product_barcode_key" ON "Product" USING btree (barcode);

CREATE INDEX "Product_featured_idx" ON "Product" USING btree (featured);

CREATE UNIQUE INDEX "Product_sku_key" ON "Product" USING btree (sku);

CREATE UNIQUE INDEX "Product_slug_key" ON "Product" USING btree (slug);

CREATE INDEX "Product_status_idx" ON "Product" USING btree (status);

CREATE INDEX "PurchaseOrderItem_purchaseOrderId_idx" ON "PurchaseOrderItem" USING btree ("purchaseOrderId");

CREATE UNIQUE INDEX "PurchaseOrder_number_key" ON "PurchaseOrder" USING btree (number);

CREATE INDEX "PurchaseOrder_status_idx" ON "PurchaseOrder" USING btree (status);

CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription" USING btree (endpoint);

CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription" USING btree ("userId");

CREATE UNIQUE INDEX "RateLimitBucket_key_key" ON "RateLimitBucket" USING btree (key);

CREATE INDEX "RateLimitBucket_resetAt_idx" ON "RateLimitBucket" USING btree ("resetAt");

CREATE UNIQUE INDEX "RepeatBill_clientRef_key" ON "RepeatBill" USING btree ("clientRef");

CREATE INDEX "RepeatBill_status_nextOn_idx" ON "RepeatBill" USING btree (status, "nextOn");

CREATE INDEX "RepeatBill_supplierKey_idx" ON "RepeatBill" USING btree ("supplierKey");

CREATE INDEX "RepeatInvoiceLine_repeatId_idx" ON "RepeatInvoiceLine" USING btree ("repeatId");

CREATE UNIQUE INDEX "RepeatInvoice_clientRef_key" ON "RepeatInvoice" USING btree ("clientRef");

CREATE INDEX "RepeatInvoice_status_nextOn_idx" ON "RepeatInvoice" USING btree (status, "nextOn");

CREATE INDEX "RepeatInvoice_userId_idx" ON "RepeatInvoice" USING btree ("userId");

CREATE INDEX "ReturnItem_returnRequestId_idx" ON "ReturnItem" USING btree ("returnRequestId");

CREATE UNIQUE INDEX "ReturnRequest_clientRef_key" ON "ReturnRequest" USING btree ("clientRef");

CREATE INDEX "ReturnRequest_orderId_idx" ON "ReturnRequest" USING btree ("orderId");

CREATE INDEX "ReturnRequest_posShiftId_idx" ON "ReturnRequest" USING btree ("posShiftId");

CREATE INDEX "ReturnRequest_status_idx" ON "ReturnRequest" USING btree (status);

CREATE UNIQUE INDEX "Setting_key_key" ON "Setting" USING btree (key);

CREATE UNIQUE INDEX "StaffAdvance_clientRef_key" ON "StaffAdvance" USING btree ("clientRef");

CREATE INDEX "StaffAdvance_userId_paidOn_idx" ON "StaffAdvance" USING btree ("userId", "paidOn");

CREATE INDEX "StaffChannelMember_userId_idx" ON "StaffChannelMember" USING btree ("userId");

CREATE UNIQUE INDEX "StaffChannel_key_key" ON "StaffChannel" USING btree (key);

CREATE INDEX "StaffMessage_channelId_createdAt_idx" ON "StaffMessage" USING btree ("channelId", "createdAt");

CREATE INDEX "StaffMessage_createdAt_idx" ON "StaffMessage" USING btree ("createdAt");

CREATE INDEX "StockBatch_expiresOn_idx" ON "StockBatch" USING btree ("expiresOn");

CREATE INDEX "StockBatch_inventoryId_idx" ON "StockBatch" USING btree ("inventoryId");

CREATE UNIQUE INDEX "StockTakeLine_takeId_inventoryId_key" ON "StockTakeLine" USING btree ("takeId", "inventoryId");

CREATE UNIQUE INDEX "StockTake_number_key" ON "StockTake" USING btree (number);

CREATE INDEX "StockTake_status_idx" ON "StockTake" USING btree (status);

CREATE UNIQUE INDEX "StoreLocation_handle_key" ON "StoreLocation" USING btree (handle);

CREATE INDEX "StoreLocation_status_idx" ON "StoreLocation" USING btree (status);

CREATE INDEX "SupplierBillLine_billId_idx" ON "SupplierBillLine" USING btree ("billId");

CREATE UNIQUE INDEX "SupplierBill_clientRef_key" ON "SupplierBill" USING btree ("clientRef");

CREATE INDEX "SupplierBill_dueOn_idx" ON "SupplierBill" USING btree ("dueOn");

CREATE UNIQUE INDEX "SupplierBill_number_key" ON "SupplierBill" USING btree (number);

CREATE INDEX "SupplierBill_purchaseOrderId_idx" ON "SupplierBill" USING btree ("purchaseOrderId");

CREATE INDEX "SupplierBill_supplierKey_issuedOn_idx" ON "SupplierBill" USING btree ("supplierKey", "issuedOn");

CREATE INDEX "SupplierPayment_billId_idx" ON "SupplierPayment" USING btree ("billId");

CREATE UNIQUE INDEX "SupplierPayment_clientRef_key" ON "SupplierPayment" USING btree ("clientRef");

CREATE UNIQUE INDEX "SupplierPayment_number_key" ON "SupplierPayment" USING btree (number);

CREATE INDEX "SupplierPayment_supplierKey_paidOn_idx" ON "SupplierPayment" USING btree ("supplierKey", "paidOn");

CREATE INDEX "SupplierReturnLine_billLineId_idx" ON "SupplierReturnLine" USING btree ("billLineId");

CREATE INDEX "SupplierReturnLine_returnId_idx" ON "SupplierReturnLine" USING btree ("returnId");

CREATE INDEX "SupplierReturn_billId_idx" ON "SupplierReturn" USING btree ("billId");

CREATE UNIQUE INDEX "SupplierReturn_clientRef_key" ON "SupplierReturn" USING btree ("clientRef");

CREATE UNIQUE INDEX "SupplierReturn_number_key" ON "SupplierReturn" USING btree (number);

CREATE UNIQUE INDEX "SupplierReturn_paymentId_key" ON "SupplierReturn" USING btree ("paymentId");

CREATE INDEX "SupplierReturn_supplierKey_issuedOn_idx" ON "SupplierReturn" USING btree ("supplierKey", "issuedOn");

CREATE UNIQUE INDEX "TimeEntry_one_open" ON "TimeEntry" USING btree ("userId") WHERE ("clockOut" IS NULL);

CREATE INDEX "TimeEntry_userId_clockIn_idx" ON "TimeEntry" USING btree ("userId", "clockIn");

CREATE UNIQUE INDEX "User_email_key" ON "User" USING btree (email);

CREATE INDEX "WalletTransaction_userId_createdAt_idx" ON "WalletTransaction" USING btree ("userId", "createdAt");

CREATE INDEX "WalletTransaction_userId_currency_idx" ON "WalletTransaction" USING btree ("userId", currency);

CREATE UNIQUE INDEX "WalletTransaction_userId_referenceId_type_key" ON "WalletTransaction" USING btree ("userId", "referenceId", type);

CREATE INDEX "WebhookEndpoint_topic_status_idx" ON "WebhookEndpoint" USING btree (topic, status);

CREATE INDEX "WholesaleInquiry_createdAt_idx" ON "WholesaleInquiry" USING btree ("createdAt");

CREATE TRIGGER "ApprovalRequest_history" BEFORE DELETE OR UPDATE ON "ApprovalRequest" FOR EACH ROW EXECUTE FUNCTION approval_request_history();

CREATE TRIGGER "BankMatch_rules" BEFORE INSERT OR DELETE OR UPDATE ON "BankMatch" FOR EACH ROW EXECUTE FUNCTION bank_match_rules();

CREATE TRIGGER "BankReconciliation_rules" BEFORE INSERT OR DELETE OR UPDATE ON "BankReconciliation" FOR EACH ROW EXECUTE FUNCTION bank_reconciliation_rules();

CREATE TRIGGER "BankStatementLine_open_period" BEFORE INSERT ON "BankStatementLine" FOR EACH ROW EXECUTE FUNCTION bank_line_open_period();

CREATE TRIGGER "BankStatementLine_rules" BEFORE DELETE OR UPDATE ON "BankStatementLine" FOR EACH ROW EXECUTE FUNCTION bank_line_rules();

CREATE TRIGGER "CreditNoteLine_keep_history" BEFORE DELETE OR UPDATE ON "CreditNoteLine" FOR EACH ROW EXECUTE FUNCTION credit_notes_keep_history();

CREATE TRIGGER "CreditNote_keep_history" BEFORE DELETE OR UPDATE ON "CreditNote" FOR EACH ROW EXECUTE FUNCTION credit_notes_keep_history();

CREATE TRIGGER "CreditNote_open_month" BEFORE INSERT ON "CreditNote" FOR EACH ROW EXECUTE FUNCTION refuse_closed_month();

CREATE TRIGGER "CustomerAccountEntry_keep_money" BEFORE UPDATE ON "CustomerAccountEntry" FOR EACH ROW EXECUTE FUNCTION account_entry_keep_money();

CREATE TRIGGER "CustomerInvoiceLine_keep_history" BEFORE DELETE OR UPDATE ON "CustomerInvoiceLine" FOR EACH ROW EXECUTE FUNCTION receivables_keep_history();

CREATE TRIGGER "CustomerInvoice_keep_history" BEFORE DELETE OR UPDATE ON "CustomerInvoice" FOR EACH ROW EXECUTE FUNCTION receivables_keep_history();

CREATE TRIGGER "CustomerInvoice_open_month" BEFORE INSERT ON "CustomerInvoice" FOR EACH ROW EXECUTE FUNCTION refuse_closed_month();

CREATE TRIGGER "CustomerQuoteLine_keep_history" BEFORE DELETE OR UPDATE ON "CustomerQuoteLine" FOR EACH ROW EXECUTE FUNCTION quotes_keep_history();

CREATE TRIGGER "CustomerQuote_keep_history" BEFORE DELETE OR UPDATE ON "CustomerQuote" FOR EACH ROW EXECUTE FUNCTION quotes_keep_history();

CREATE TRIGGER "FixedAsset_rules" BEFORE DELETE OR UPDATE ON "FixedAsset" FOR EACH ROW EXECUTE FUNCTION fixed_asset_rules();

CREATE TRIGGER "InvoicePaymentProof_keep_history" BEFORE DELETE OR UPDATE ON "InvoicePaymentProof" FOR EACH ROW EXECUTE FUNCTION invoice_proof_keep_history();

CREATE TRIGGER "InvoicePayment_keep_history" BEFORE DELETE OR UPDATE ON "InvoicePayment" FOR EACH ROW EXECUTE FUNCTION invoice_payment_keep_history();

CREATE TRIGGER "JournalEntry_keep_history" BEFORE DELETE OR UPDATE ON "JournalEntry" FOR EACH ROW EXECUTE FUNCTION journal_keep_history();

CREATE TRIGGER "JournalEntry_open_month" BEFORE INSERT ON "JournalEntry" FOR EACH ROW EXECUTE FUNCTION refuse_closed_month();

CREATE CONSTRAINT TRIGGER "JournalLine_balanced" AFTER INSERT ON "JournalLine" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_balanced();

CREATE TRIGGER "JournalLine_keep_history" BEFORE DELETE OR UPDATE ON "JournalLine" FOR EACH ROW EXECUTE FUNCTION journal_keep_history();

CREATE TRIGGER "PaymentTransaction_refund_approval" BEFORE INSERT ON "PaymentTransaction" FOR EACH ROW EXECUTE FUNCTION gate_refund();

CREATE TRIGGER "PayrollLine_keep_history" BEFORE INSERT OR DELETE OR UPDATE ON "PayrollLine" FOR EACH ROW EXECUTE FUNCTION payroll_keep_history();

CREATE TRIGGER "PayrollRun_keep_history" BEFORE DELETE OR UPDATE ON "PayrollRun" FOR EACH ROW EXECUTE FUNCTION payroll_keep_history();

CREATE TRIGGER "PayrollRun_open_month" BEFORE UPDATE OF status ON "PayrollRun" FOR EACH ROW WHEN ((new.status = 'PAID'::text)) EXECUTE FUNCTION refuse_closed_month();

CREATE TRIGGER "ProductCostChange_keep_history" BEFORE DELETE OR UPDATE ON "ProductCostChange" FOR EACH ROW EXECUTE FUNCTION cost_history_keep();

CREATE TRIGGER "Product_cost_history_insert" AFTER INSERT ON "Product" FOR EACH ROW WHEN ((new."costPrice" IS NOT NULL)) EXECUTE FUNCTION product_cost_history();

CREATE TRIGGER "Product_cost_history_update" AFTER UPDATE OF "costPrice" ON "Product" FOR EACH ROW WHEN ((old."costPrice" IS DISTINCT FROM new."costPrice")) EXECUTE FUNCTION product_cost_history();

CREATE TRIGGER "Product_price_cut_approval" BEFORE UPDATE OF "basePrice" ON "Product" FOR EACH ROW EXECUTE FUNCTION gate_price_cut();

CREATE TRIGGER "PurchaseOrder_approval" BEFORE INSERT OR UPDATE OF status ON "PurchaseOrder" FOR EACH ROW EXECUTE FUNCTION gate_purchase_order();

CREATE TRIGGER "RepeatInvoiceLine_keep_history" BEFORE DELETE OR UPDATE ON "RepeatInvoiceLine" FOR EACH ROW EXECUTE FUNCTION repeat_invoices_keep_history();

CREATE TRIGGER "RepeatInvoice_keep_history" BEFORE DELETE OR UPDATE ON "RepeatInvoice" FOR EACH ROW EXECUTE FUNCTION repeat_invoices_keep_history();

CREATE TRIGGER "StaffAdvance_keep_history" BEFORE DELETE OR UPDATE ON "StaffAdvance" FOR EACH ROW EXECUTE FUNCTION staff_advance_keep_history();

CREATE TRIGGER "StaffAdvance_open_month" BEFORE INSERT ON "StaffAdvance" FOR EACH ROW EXECUTE FUNCTION refuse_closed_month();

CREATE TRIGGER "StockBatch_rules" BEFORE DELETE OR UPDATE ON "StockBatch" FOR EACH ROW EXECUTE FUNCTION stock_batch_rules();

CREATE TRIGGER "StockTakeLine_rules" BEFORE INSERT OR DELETE OR UPDATE ON "StockTakeLine" FOR EACH ROW EXECUTE FUNCTION stock_take_line_rules();

CREATE TRIGGER "StockTake_rules" BEFORE DELETE OR UPDATE ON "StockTake" FOR EACH ROW EXECUTE FUNCTION stock_take_rules();

CREATE TRIGGER "SupplierBillLine_keep_history" BEFORE DELETE OR UPDATE ON "SupplierBillLine" FOR EACH ROW EXECUTE FUNCTION payables_keep_history();

CREATE TRIGGER "SupplierBill_keep_history" BEFORE DELETE OR UPDATE ON "SupplierBill" FOR EACH ROW EXECUTE FUNCTION payables_keep_history();

CREATE TRIGGER "SupplierBill_open_month" BEFORE INSERT ON "SupplierBill" FOR EACH ROW EXECUTE FUNCTION refuse_closed_month();

CREATE TRIGGER "SupplierBill_returns_block_void" BEFORE UPDATE OF "voidedAt" ON "SupplierBill" FOR EACH ROW EXECUTE FUNCTION supplier_bill_has_returns();

CREATE TRIGGER "SupplierPayment_approval" BEFORE INSERT ON "SupplierPayment" FOR EACH ROW EXECUTE FUNCTION gate_supplier_payment();

CREATE TRIGGER "SupplierPayment_keep_history" BEFORE DELETE OR UPDATE ON "SupplierPayment" FOR EACH ROW EXECUTE FUNCTION payables_keep_history();

CREATE TRIGGER "SupplierPayment_open_month" BEFORE INSERT ON "SupplierPayment" FOR EACH ROW EXECUTE FUNCTION refuse_closed_month();

CREATE TRIGGER "SupplierPayment_return_final" BEFORE UPDATE ON "SupplierPayment" FOR EACH ROW WHEN ((old.method = 'RETURN'::text)) EXECUTE FUNCTION supplier_return_credit_final();

CREATE TRIGGER "SupplierReturnLine_fits" BEFORE INSERT ON "SupplierReturnLine" FOR EACH ROW EXECUTE FUNCTION supplier_return_line_fits();

CREATE TRIGGER "SupplierReturnLine_keep_history" BEFORE DELETE OR UPDATE ON "SupplierReturnLine" FOR EACH ROW EXECUTE FUNCTION supplier_returns_keep_history();

CREATE TRIGGER "SupplierReturn_keep_history" BEFORE DELETE OR UPDATE ON "SupplierReturn" FOR EACH ROW EXECUTE FUNCTION supplier_returns_keep_history();

CREATE TRIGGER "SupplierReturn_open_month" BEFORE INSERT ON "SupplierReturn" FOR EACH ROW EXECUTE FUNCTION refuse_closed_month();

ALTER TABLE ONLY "Address"
    ADD CONSTRAINT "Address_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "AuditLog"
    ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "BankMatch"
    ADD CONSTRAINT "BankMatch_journalLineId_fkey" FOREIGN KEY ("journalLineId") REFERENCES "JournalLine"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "BankMatch"
    ADD CONSTRAINT "BankMatch_statementLineId_fkey" FOREIGN KEY ("statementLineId") REFERENCES "BankStatementLine"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CoinTransaction"
    ADD CONSTRAINT "CoinTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CollectionProduct"
    ADD CONSTRAINT "CollectionProduct_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CollectionProduct"
    ADD CONSTRAINT "CollectionProduct_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CreditNoteLine"
    ADD CONSTRAINT "CreditNoteLine_creditNoteId_fkey" FOREIGN KEY ("creditNoteId") REFERENCES "CreditNote"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CreditNote"
    ADD CONSTRAINT "CreditNote_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CustomerInvoiceLine"
    ADD CONSTRAINT "CustomerInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CustomerQuoteLine"
    ADD CONSTRAINT "CustomerQuoteLine_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "CustomerQuote"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "CustomerSegmentMember"
    ADD CONSTRAINT "CustomerSegmentMember_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "CustomerSegment"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "CustomerTagMember"
    ADD CONSTRAINT "CustomerTagMember_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "CustomerTag"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "DraftOrderItem"
    ADD CONSTRAINT "DraftOrderItem_draftOrderId_fkey" FOREIGN KEY ("draftOrderId") REFERENCES "DraftOrder"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "FulfillmentLine"
    ADD CONSTRAINT "FulfillmentLine_fulfillmentId_fkey" FOREIGN KEY ("fulfillmentId") REFERENCES "Fulfillment"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "InventoryItem"
    ADD CONSTRAINT "InventoryItem_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "StoreLocation"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "InventoryItem"
    ADD CONSTRAINT "InventoryItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "InventoryItem"
    ADD CONSTRAINT "InventoryItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "InventoryMovement"
    ADD CONSTRAINT "InventoryMovement_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "InventoryItem"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "InventoryTransferItem"
    ADD CONSTRAINT "InventoryTransferItem_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "InventoryTransfer"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "InventoryTransfer"
    ADD CONSTRAINT "InventoryTransfer_fromLocationId_fkey" FOREIGN KEY ("fromLocationId") REFERENCES "StoreLocation"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "InventoryTransfer"
    ADD CONSTRAINT "InventoryTransfer_toLocationId_fkey" FOREIGN KEY ("toLocationId") REFERENCES "StoreLocation"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "InvoicePaymentProof"
    ADD CONSTRAINT "InvoicePaymentProof_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "InvoicePayment"
    ADD CONSTRAINT "InvoicePayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "CustomerInvoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "JournalLine"
    ADD CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "LedgerAccount"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "JournalLine"
    ADD CONSTRAINT "JournalLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "JournalEntry"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "MetafieldValue"
    ADD CONSTRAINT "MetafieldValue_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "MetafieldDefinition"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "MetafieldValue"
    ADD CONSTRAINT "MetafieldValue_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Product"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "Notification"
    ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "OrderEditItem"
    ADD CONSTRAINT "OrderEditItem_orderEditId_fkey" FOREIGN KEY ("orderEditId") REFERENCES "OrderEdit"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "OrderEvent"
    ADD CONSTRAINT "OrderEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "OrderItem"
    ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "OrderItem"
    ADD CONSTRAINT "OrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "OrderItem"
    ADD CONSTRAINT "OrderItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "OrderNote"
    ADD CONSTRAINT "OrderNote_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "OrderNote"
    ADD CONSTRAINT "OrderNote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "Order"
    ADD CONSTRAINT "Order_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "Order"
    ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "PaymentProof"
    ADD CONSTRAINT "PaymentProof_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PaymentTransaction"
    ADD CONSTRAINT "PaymentTransaction_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PayrollLine"
    ADD CONSTRAINT "PayrollLine_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PosCashMovement"
    ADD CONSTRAINT "PosCashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "PosShift"
    ADD CONSTRAINT "PosShift_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "PosRegister"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "PriceListCustomer"
    ADD CONSTRAINT "PriceListCustomer_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PriceListItem"
    ADD CONSTRAINT "PriceListItem_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "ProductImage"
    ADD CONSTRAINT "ProductImage_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "ProductTag"
    ADD CONSTRAINT "ProductTag_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "ProductVariant"
    ADD CONSTRAINT "ProductVariant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PurchaseOrderItem"
    ADD CONSTRAINT "PurchaseOrderItem_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "StoreLocation"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY "RepeatInvoiceLine"
    ADD CONSTRAINT "RepeatInvoiceLine_repeatId_fkey" FOREIGN KEY ("repeatId") REFERENCES "RepeatInvoice"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "ReturnItem"
    ADD CONSTRAINT "ReturnItem_returnRequestId_fkey" FOREIGN KEY ("returnRequestId") REFERENCES "ReturnRequest"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "ShippingRate"
    ADD CONSTRAINT "ShippingRate_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "ShippingZone"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "StaffChannelMember"
    ADD CONSTRAINT "StaffChannelMember_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "StaffChannel"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "StaffMessage"
    ADD CONSTRAINT "StaffMessage_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "StaffChannel"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY "StockTakeLine"
    ADD CONSTRAINT "StockTakeLine_takeId_fkey" FOREIGN KEY ("takeId") REFERENCES "StockTake"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "SupplierBillLine"
    ADD CONSTRAINT "SupplierBillLine_billId_fkey" FOREIGN KEY ("billId") REFERENCES "SupplierBill"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "SupplierPayment"
    ADD CONSTRAINT "SupplierPayment_billId_fkey" FOREIGN KEY ("billId") REFERENCES "SupplierBill"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "SupplierReturnLine"
    ADD CONSTRAINT "SupplierReturnLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "SupplierReturn"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "SupplierReturn"
    ADD CONSTRAINT "SupplierReturn_billId_fkey" FOREIGN KEY ("billId") REFERENCES "SupplierBill"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "SupplierReturn"
    ADD CONSTRAINT "SupplierReturn_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "SupplierPayment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY "WalletTransaction"
    ADD CONSTRAINT "WalletTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;

-- The rows every company starts with.
INSERT INTO "ApprovalRule" (kind, threshold, enabled, "updatedAt") VALUES ('refund', 0, false, CURRENT_TIMESTAMP);
INSERT INTO "ApprovalRule" (kind, threshold, enabled, "updatedAt") VALUES ('supplier_payment', 0, false, CURRENT_TIMESTAMP);
INSERT INTO "ApprovalRule" (kind, threshold, enabled, "updatedAt") VALUES ('purchase_order', 0, false, CURRENT_TIMESTAMP);
INSERT INTO "ApprovalRule" (kind, threshold, enabled, "updatedAt") VALUES ('price_cut', 0, false, CURRENT_TIMESTAMP);
INSERT INTO "Counter" (name, value, "updatedAt") VALUES ('order', 1000, CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_cash', '1000', 'Cash', 'ASSET', 'cash', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_bank', '1010', 'Bank', 'ASSET', 'bank', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_card', '1020', 'Card payments to receive', 'ASSET', 'card', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_receivable', '1100', 'Customers who owe', 'ASSET', 'receivable', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_stock', '1200', 'Stock', 'ASSET', 'stock', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_payable', '2000', 'Suppliers to pay', 'LIABILITY', 'payable', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_prepaid', '2100', 'Customer prepayments', 'LIABILITY', 'prepaid', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_credit', '2200', 'Gift cards and store credit', 'LIABILITY', 'credit', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_tax', '2300', 'Tax collected', 'LIABILITY', 'tax', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_equity', '3000', 'Owner''s equity', 'EQUITY', 'equity', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_drawings', '3100', 'Owner drawings', 'EQUITY', 'drawings', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_sales', '4000', 'Sales', 'INCOME', 'sales', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_delivery', '4010', 'Delivery charged', 'INCOME', 'delivery', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_discounts', '4100', 'Discounts given', 'INCOME', 'discounts', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_refunds', '4200', 'Refunds', 'INCOME', 'refunds', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_cogs', '5000', 'Cost of goods sold', 'EXPENSE', 'cogs', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_stockadj', '5100', 'Stock adjustments', 'EXPENSE', 'stock_adjustments', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_running', '6000', 'Running costs', 'EXPENSE', 'running_costs', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_purchases', '6100', 'Other supplier costs', 'EXPENSE', 'supplier_costs', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_petty', '6200', 'Petty cash spending', 'EXPENSE', 'petty_cash', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_overshort', '6300', 'Cash over and short', 'EXPENSE', 'over_short', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_loyalty', '6400', 'Loyalty coins used', 'EXPENSE', 'loyalty', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_rounding', '6900', 'Rounding and differences', 'EXPENSE', 'rounding', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_baddebts', '6500', 'Bad debts', 'EXPENSE', 'bad_debts', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_bankfees', '6600', 'Bank charges', 'EXPENSE', 'bank_charges', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_fixedassets', '1500', 'Equipment and fixtures', 'ASSET', 'fixed_assets', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_accumdep', '1510', 'Accumulated depreciation', 'ASSET', 'accumulated_depreciation', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_assetsales', '4900', 'Gain or loss on assets sold', 'INCOME', 'asset_disposal', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_depreciation', '6800', 'Depreciation', 'EXPENSE', 'depreciation', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_vatinput', '1150', 'VAT to reclaim', 'ASSET', 'vat_input', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_wages', '6050', 'Wages and salaries', 'EXPENSE', 'wages', CURRENT_TIMESTAMP);
INSERT INTO "LedgerAccount" (id, code, name, type, "systemKey", "createdAt") VALUES ('acct_advances', '1160', 'Advances to staff', 'ASSET', 'staff_advances', CURRENT_TIMESTAMP);
RESET check_function_bodies;
