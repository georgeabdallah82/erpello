# 024: One page for every record

Orders, quotes, deliveries, invoices, credit notes, receipts, supplier bills, purchase orders, transfers, stock takes, till sales,
shifts, suppliers and customers are read on the same page (`components/record.tsx`), so a person who knows one knows them all:

- **On top, what can be done**, the next thing first and in orange, and **the steps** (`lib/steps.ts`): what is behind it, where it
  is, what is to come. A stop most records never make (partly paid, on its way) shows only while the record is there.
- **Its name, and shortcuts** to what belongs to it: an order's deliveries and invoices, a customer's orders and statement.
- **What happened** (`lib/history.ts`) at the side: who did what and when, read from the activity log. A page asks only for what its
  reader may open: someone who can't see invoices doesn't read about them in the history of an order. What Erpello's super admin did
  shows under their name.

The log is written just after the work, so the newest line can be missing for a moment until the page is opened again. Something
from before the log, or put in from a spreadsheet, says that nothing is recorded.

The product page stays a form (it is edited every day), with its history under it. Calculations, stock and books did not change.
