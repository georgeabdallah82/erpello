# Boxes and packs

New in Erpello: the source counts and buys everything by the piece.

- **Stock is always counted in pieces.** A pack (box of 12, carton of 48) is only another way to say how many. A product has up to 10, with names the client chooses, and they count for all its sizes.
- **A purchase order line is bought by the piece or by one pack**, at that pack's price. The order, the message to the supplier, the delivery and the bill all say it in packs, with the pieces next to them.
- **The price of a pack is exact.** A box of 12 at $10.00 can't be divided into whole cents, so the line keeps its total, and a delivery or a return is worth its part of that total (`share`, in lib/packs.ts and in the database). The parts always add up to the whole. The price of one piece is rounded, and only shown.
- **Loose pieces can arrive and go back.** A delivery takes packs and loose pieces.
- **A line keeps the pack as it was**: changing or removing it on the product later changes no order, delivery or bill.
- **Next time, the pack it was last bought in is chosen**, at its last price.

Goods counted in kilos came next: [016](016-measures.md). A barcode for each pack too: [017](017-barcodes.md). Not here yet: packs in "What to reorder" and as a choice in transfers (scanning a box adds its pieces); packs in the product spreadsheet, which leaves them as they are; and selling by the box, which comes with selling.
