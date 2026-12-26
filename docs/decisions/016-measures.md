# Kilos, litres and metres

New in Erpello: the source counts everything by the piece.

- **A product says what it is counted in**: pieces, kilograms, litres or metres. All its sizes share it. Its price and its cost are for one of them (one kilo).
- **Quantities stay whole numbers.** Everything but pieces is kept in thousandths: 1.5 kg is 1500. Nothing is lost in fractions, and every rule about stock works as it did. Pages show and take "1.5" (`lib/measures.ts`, `QtyInput`) and send 1500.
- **What an item is worth is rounded once, for all there is of it** on every shelf and on its way (`stock_worth`, `item_pieces`). A movement is worth the difference between before and after, kept in `InventoryMovement.value`. So a thousand small sales take the value down to exactly nothing, and the books and the stock agree to the cent. For this, two changes to the same weighed product wait for each other. For pieces, nothing changed.
- **By location**, each place is rounded by itself, so the places can differ from the total by a cent or so. The total is the one the books have.
- **What it is counted in is fixed once the product was used** (bought, moved, counted, ordered). 5 pieces must never become 5 grams. The database refuses it too. Before that, its low levels and packs follow the change.
- **A page says what it counted in**, and is refused if that isn't what the product is counted in now.
- **Packs work the same**: a sack of 25 kg is bought by the sack.
- **Totals keep them apart**: "12 pieces, 3.5 kg". When freight is split by the number of pieces, a kilo counts as one.
- **At most 900,000 kg** of one item in one place, for one line. "What to reorder" suggests whole kilos.

Not here yet: selling by weight, and the barcodes a scale prints (with selling); grams or tonnes as a choice of their own; a bill typed by hand has whole numbers only (a bill from a delivery has the kilos).
