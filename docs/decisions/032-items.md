# 032: Items: numbers, barcodes, lists and categories

The owner showed how a clothing shop with 15,000 items works in another ERP. What we took is the way of working; the screens and words are our own.

- **Numbers and barcodes by themselves** (`lib/next-codes.ts`). An empty SKU gets the next number from 100001. Each item without a barcode gets an EAN-13 from the range for use inside one shop, which every scanner reads. Done in the save, under `lockCodes`, so two people never get the same. The page asks for it (`give`, `barcodes`); a spreadsheet and other callers still say every SKU themselves. On a product that exists, the tick is off until sizes are added, so changing a price never adds barcodes.
- **Lists of sizes and colours** (`OptionList`). A choice's code is part of the SKU: 100001-60-50. Without a code it is made of the name's Latin letters and digits; when nothing is left, the size is numbered. A list only helps to choose: changing or deleting it never changes a product.
- **Categories inside categories, three deep** (`Collection.parentId`). A product in one is also saved in those above it, so filters, promotions, bulk prices, the till and reports needed no change: choosing Suit finds everything in it. Moving a category moves its products along; they leave the old one above unless something else in there has them. Two categories may share a name when they aren't side by side, so lists show the path, and a file writes `Suit > Tuxedo`.
- A category made inside another has no button on the till until someone shows it (Screen order).
- **The product form is in four parts**, all kept on the page, so nothing typed is lost by looking at another part.

Not here: making sizes for many products at once; printed name, dimensions, season and gender as fixed fields (custom fields do it, without a list to choose from); selling, buying and cost accounts for each product (with the accounting).
