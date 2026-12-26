# Locations, stock, transfers and stock takes: what differs from the source

Kept from the source: a stock take corrects only the difference found, so selling can go on while counting; and stock never goes below what is reserved for customers.

- **One function changes a quantity** (`moveStock` in `lib/stock.ts`). It locks the shelves in one fixed order, refuses to go below what is reserved, and writes the history in the same transaction. New modules must use it.
- **Stock is always in a location.** The source allowed stock with none, and two rows for the same product without a size. The database now refuses both.
- **The history can't be changed or deleted**, and says who did it.
- **A correction by hand compares with what the person saw.** If the stock moved meanwhile, it is refused and the new number is shown.
- **A transfer on its way can be sent back.** Fewer pieces may arrive than were sent: the rest is recorded as a loss, at cost. More can't arrive. The status "pending" is shown as a draft; nothing makes it any more.
- **Opening stock is a kind of stock take**, only for a location where nothing ever moved.
- **Counting from a sheet.** One wrong row saves nothing. A posted take keeps the cost of its day.
- **A location with a history is turned off, not deleted**, and only when it is empty and has no unfinished work.

For the books engine, from `InventoryMovement.referenceId`:
- `opening:<id>` goes to opening balances, never to profit.
- `stocktake:<id>`, and an ADJUSTMENT or DAMAGE with a cost, are gains and losses. `transfer:<id>` with type ADJUSTMENT is a loss; with type TRANSFER it has no cost, because nothing was gained or lost.
- An item without a cost has a null `unitCost`. It must be shown to someone, not posted as zero in silence.

Not moved yet: warnings when stock runs low (only the list shows it), outgoing webhooks, and batches (next module).
