# Products: what differs from the source

- **The product page never sets stock.** The source overwrote the quantity without a movement, so the history and the books missed it. Stock changes only through movements.
- **A product or size with any history is archived, never deleted.** Most tables name a product without a database link, so a delete left orders and bills pointing at nothing. `lib/product-usage.ts` lists those tables, and a test fails when a new one is missing.
- **One code, one item.** SKUs and barcodes are checked together, against every product and size, inside the save and under a lock per company. The source checked before the save, so two people could take the same code.
- **A product page opened before someone else's change can't save over it.**
- **Wrong prices are refused**, not turned into zero.
- **Many prices are saved in two statements**, not one by one: over the internet a large list took minutes.
- **Left out, as online-store features:** web addresses, search-engine texts, featured, sales channels, page templates, size guides, video, pre-order, refill reminders and importing from a link.
