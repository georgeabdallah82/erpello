# Supplier bills, payments and returns

Moved from the source's payables and supplier returns, with these differences.

- **They belong to a supplier by id.** The source matched them by the name typed on each. Renaming a supplier now renames it everywhere.
- **Every delivery makes its bill**, in the same save, dated the day the goods came. In the source this could be turned off. Here it can't: the books say the goods are owed for, so there must be a bill to pay. Deliveries from before this version got theirs from the migration.
- **The delivery is what the books post, never its bill**, so nothing is posted twice. A bill entered by hand posts to "Other supplier costs".
- **A delivery's bill can't be voided**, in the database too: the goods are on the shelf. Sending them back is a return. A delivery received by mistake is corrected the same way.
- **What is paid is worked out in SQL** (`PAID` in `lib/payables-server.ts`), not from all bills loaded into memory, so lists can be filtered by it and stay quick. The rules and the cases tested are the source's: a payment that names a bill pays it first; the rest pays the oldest; what remains is money paid ahead.
- **A return takes the goods out of the lot they came in**, then from the rest. The source had no lots.
- **Days to pay are the supplier's**, set on the supplier. The source kept them in a setting.
- **One currency**, the company's. The source kept a balance for each currency; here the database allows only one. A payment made in pounds is entered at its value in dollars.
- Money paid by card, transfer or cheque leaves the bank account in the books. Money a supplier pays back to a card goes to the bank, not to "Card payments to receive", which is for sales.
- A save carries a `clientRef`, so sending it twice makes one record. The supplier is held for every write, always before the shelves.

Not here yet: bills that repeat every month; approval of large payments (the database rule is there, its screens come with approvals in Phase 4); post-dated cheques; the exchange rate on a payment in pounds; what was owed to suppliers before a company started with Erpello (with opening balances); freight and customs in the cost; a credit from a supplier without goods, except on a bill entered by hand.
