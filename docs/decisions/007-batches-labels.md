# Batches, expiry and labels: what differs from the source

Kept from the source: a batch only describes stock that is already there; stock leaves the soonest-expiring batch first; writing off is a loss at cost; labels in Code 128, in the same five sizes; and in-store barcodes starting with 200.

- **Each batch keeps how many are left.** The source worked it out from the stock on hand each time. Once new stock arrived without a lot, a sold-out (even expired) lot came back to life. Now the database lowers the batches whenever stock leaves a shelf, whatever took it, so sales code needs no change. New stock never fills an old lot.
- **What is in no batch leaves first**, then the soonest-expiring batch. Nobody scans the lot at the till, so this is an estimate. "Edit" corrects it.
- **The batches on a shelf can't hold more than the shelf.** The database refuses it. The source let a batch of 500 be recorded for 5 pieces.
- **A transfer carries the lot and its date.** In the source they were lost. When pieces are missing, the earliest dates are taken to have arrived, so a warning is never dropped by a guess.
- **A batch can be written off in part.** What is left stays in the batch.
- **"Today" is the day where the company is**, not in UTC. A batch is still good on its last day.
- **Labels:** items are picked, or added from a location's stock, instead of loading every product. Small labels have thinner side margins: with the source's, a 13-digit code came out under 0.25 mm a bar on 40 x 30 mm.
- **An unknown cost is kept as unknown** in the movement (`unitCost` empty), not as zero. The books engine must not skip such an ADJUSTMENT or DAMAGE in silence, as the source would.

Not here yet: recording the lot while receiving a purchase order (next module), and a warning at the till before something expired is sold (Phase 3).
