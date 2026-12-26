-- The company's own details (Settings > Company). One row, always there. They used to come from the store's theme.
CREATE TABLE "CompanyProfile" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "name" TEXT NOT NULL,
  "nameAr" TEXT,
  "legalName" TEXT,
  "vatNumber" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "address" TEXT,
  "addressAr" TEXT,
  "logoFile" TEXT,
  "country" TEXT NOT NULL DEFAULT 'LB',
  "timeZone" TEXT NOT NULL DEFAULT 'Asia/Beirut',
  "language" TEXT NOT NULL DEFAULT 'en',
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompanyProfile_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CompanyProfile_one_row" CHECK ("id" = 1),
  CONSTRAINT "CompanyProfile_name" CHECK (length(btrim("name")) > 0),
  CONSTRAINT "CompanyProfile_country" CHECK ("country" ~ '^[A-Z]{2}$'),
  CONSTRAINT "CompanyProfile_language" CHECK ("language" IN ('en', 'ar')),
  -- The books are in dollars at launch (docs/PLAN.md, question 2); pounds are a payment currency.
  CONSTRAINT "CompanyProfile_currency" CHECK ("currency" = 'USD')
);
INSERT INTO "CompanyProfile" ("id", "name") VALUES (1, 'New company');

-- Custom roles used to be one block of settings, 30 at most. A role someone still has can't be deleted.
CREATE TABLE "StaffRole" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StaffRole_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffRole_name_key" ON "StaffRole"("name");
CREATE INDEX "User_staffRoleId_idx" ON "User"("staffRoleId");
ALTER TABLE "User" ADD CONSTRAINT "User_staffRoleId_fkey" FOREIGN KEY ("staffRoleId") REFERENCES "StaffRole"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
