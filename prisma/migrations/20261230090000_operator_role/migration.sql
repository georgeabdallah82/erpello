-- Whoever runs Erpello, working inside this company (docs/decisions/009-super-admin.md). They have a row here so that what
-- they do carries a name in the activity log. No link or role choice of the company can make or change one.
ALTER TYPE "Role" ADD VALUE 'OPERATOR';
