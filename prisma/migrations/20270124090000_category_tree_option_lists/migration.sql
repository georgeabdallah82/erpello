-- Categories inside categories. A product in one is also in those above it: kept by lib/categories-server.ts and lib/products.ts.
ALTER TABLE "Collection" ADD COLUMN "parentId" TEXT REFERENCES "Collection"("id") ON DELETE SET NULL ON UPDATE CASCADE, ADD CONSTRAINT "Collection_parent" CHECK ("parentId" <> "id");
CREATE INDEX "Collection_parentId_idx" ON "Collection"("parentId");

-- The company's own lists of sizes, colours and so on, picked on a product instead of typed. `option`: what the list is of ("Size").
CREATE TABLE "OptionList" ("id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "option" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL);
CREATE UNIQUE INDEX "OptionList_name_key" ON "OptionList"(lower("name"));
-- `code`: its part of an item's SKU. Empty: made from the name.
CREATE TABLE "OptionListValue" (
  "id" TEXT NOT NULL PRIMARY KEY, "listId" TEXT NOT NULL REFERENCES "OptionList"("id") ON DELETE CASCADE ON UPDATE CASCADE, "name" TEXT NOT NULL, "code" TEXT, "position" INTEGER NOT NULL
);
CREATE UNIQUE INDEX "OptionListValue_name_key" ON "OptionListValue"("listId", lower("name"));
CREATE UNIQUE INDEX "OptionListValue_code_key" ON "OptionListValue"("listId", lower("code"));
CREATE INDEX "OptionListValue_listId_position_idx" ON "OptionListValue"("listId", "position");
