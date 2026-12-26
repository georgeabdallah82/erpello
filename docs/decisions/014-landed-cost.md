# Freight and customs in the cost

New in Erpello: the source had nothing like it.

- **It is a supplier's bill**, entered like any other, that says which deliveries it is for. So it is owed, paid, listed and voided like every bill, and nothing is typed twice. Customs is a supplier too.
- **One bill, one or many deliveries**, after they arrived. Each item gets its part by what the goods cost or by the number of pieces. The parts make up the bill to the cent; the database refuses anything else, and a part never changes.
- **VAT is not a cost**, import VAT included: it is reclaimed.
- **Only pieces still in stock carry it.** Freight bills come late, when some of the goods are gone. What came first is taken to leave first, so a delivery's pieces are what is there beyond everything received after it. The part of the pieces already gone is a cost of what was sold ("Cost of goods sold").
- **The books**: the whole bill goes to "Cost of goods sold", and the change of cost takes what is in stock back out of it. Both are dated like the bill. "Stock" stays pieces x cost, always (012-average-cost.md).
- **Costs are whole cents**, so a small bill over many cheap pieces can't be exact: $1 over 10,000 pieces adds nothing. The bill's page shows how much went into the stock and what is left.
- **Voiding** takes off what was added, from the pieces that carried it and are still there.
- **Nothing goes back from such a bill.** If it is wrong, void it and enter it again.

Products are held before the bill takes its number, as a delivery does; otherwise the two could block each other.

Not here yet: splitting by weight or volume, a part typed by hand, an expected freight before the bill comes, and what "What to reorder" suggests as a price stays the supplier's own.
