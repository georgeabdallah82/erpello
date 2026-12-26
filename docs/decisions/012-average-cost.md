# Average cost and stock value

The idea is the source's (`docs/erp-stock-value-2026-12.md` there): a delivery moves the cost to the weighted average, and the database keeps the history. These are the differences.

- **One rule: the books' "Stock" account is pieces x cost now**, for every item, always. Pieces are those on every shelf and those on their way between two. The source only promised they were close, and explained the difference on the page. Here every change of cost that touches stock is posted (`cost:` entries), and the tests check the rule after each case.
- **Each size has its own cost** (the owner's choice, question 7). A size with none uses the product's, like its price. A delivery always writes the size's own. `COST` in `lib/costs.ts` is how SQL reads it.
- **It can't be turned off.** In the source it could. Off, the books and the shelf drift apart with every delivery at a new price.
- **Free goods count**: ten at $10 and ten free cost $5 each. The source left them out. "No cost" (nobody said) stays different from "free": it counts as zero, and the page and the books say so.
- **The database works out what a change did to the value** (`record_cost_change`), so a cost changed from a page, a file or a script is all the same. A delivery writes its own line, because only it knows what arrived at which price; what rounding the average to a cent leaves over is in that line.
- **Opening stock that gets its cost later is the owner's**; any other change of cost is a gain or a loss.
- **Goods sent back leave at the average**, not at the bill's price. The supplier still credits the bill's price; the difference is a gain or a loss. Before this version they left at the bill's price; those entries stay.
- **A cost never moves under a movement.** Whoever moves stock shares the product, whoever changes it holds it, always products before shelves and in the same order (`holdProducts`, `lockShelves`). A delivery also marks the product as changed, so a page open since before can't save the old cost back.
- **Who sees it**: a permission of its own, "Stock value and costs". Stock staff see pieces, not costs.

A company that already had stock: the migration changes no cost. An item with none starts at the average of its deliveries. One line for each item then brings the books to pieces x cost ("Books matched to your costs").

Not here yet: the value on a past day; stock that hardly sells, and the profit on each item (with sales, because prices may include VAT); freight and customs in the cost (next); a correction after the delivery when the bill turns out higher.
