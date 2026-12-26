-- The books engine (docs/decisions/010-books.md).

-- An entry whose own day is in a closed month is dated the day it is posted; this keeps the day it belongs to.
ALTER TABLE "JournalEntry" ADD COLUMN "lateFrom" DATE;

-- Balance was checked line by line, so an entry with no lines at all was never looked at.
CREATE FUNCTION journal_entry_has_lines() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM "JournalLine" WHERE "entryId" = NEW."id") < 2 THEN
    RAISE EXCEPTION 'Journal entry % has no lines', NEW."number" USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "JournalEntry_has_lines" AFTER INSERT ON "JournalEntry" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_has_lines();
