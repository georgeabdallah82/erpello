# Supplier types and prices

New in Erpello: the source knows only the last cost paid.

- **A type is a word of the company's own** (importer, farm). The same word typed another way takes the spelling already there, and the supplier list can show one type.
- **A price is what a supplier asks for one item, by the piece (or kilo) or by one pack**, with their own code for it. There is one for each way to buy it (a unique index), at most 5,000 for a supplier. It can be for every size of a product; a size with its own price goes first.
- **It changes no cost and no order by itself.** Costs come from deliveries. A new line on an order starts with the price of the chosen supplier, before the last one paid; if a line's cost is another one, the page shows theirs and offers to use it.
- **"What to reorder" and its draft orders** use the price of the product's own supplier. The number to buy is in pieces, so a price known only by the box is divided, and rounded to a cent.
- **A price keeps the pack as it was**: a box of 12. If the product's box becomes 24, the price is shown as old and isn't used until it is saved anew.
- **Excel**: the download has the prices, and what this supplier sells and has no price yet. A row is found by SKU, else barcode, else the supplier's own code, so their own list can come in as it is once its columns are named. One wrong row stops the file. A row without a price changes nothing.
- The product's page compares suppliers, and marks the lowest for one piece or kilo.
- Every change is in the activity log, with the price before and after.

Not here: prices by quantity or for a period, prices in Lebanese pounds, and renaming a type everywhere at once.
