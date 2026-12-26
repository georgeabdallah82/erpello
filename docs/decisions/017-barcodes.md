# Several barcodes for one item

New in Erpello: the source has one barcode for each product or size.

- **The main barcode stays where it was** and is the one on printed labels. Any others are rows of their own (`ProductBarcode`), up to 100 for a product.
- **Each is on the item itself or on one of its packs**, and on one size when there are sizes. Without saying which size, it isn't saved: a scan must never have to guess.
- **One code, one item**, across SKUs, main barcodes and all the others. The save checks it, one save at a time (`lockCodes`), and the numbers Erpello gives never repeat one already on a box.
- **Scanning a box**: a new order line is bought by that box, and a line of pieces gets what is in it; a transfer gets what is in it; a stock take asks how many boxes, and how many pieces are loose.
- **A count from a file refuses a box's barcode**: 3 could be three boxes or three pieces.
- **The spreadsheet** has a "More barcodes" column: `5281234567896 | Box: 15281234567893`. Empty keeps what is there. It never adds or changes a pack.
- A copy of a product has none, like its main barcode. Removing a size or a pack removes the barcodes on it.

Not here yet: printing a label for a box; barcodes a scale prints, and scanning at the till (with selling).
