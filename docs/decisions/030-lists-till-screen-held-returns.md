# 030: taxes, fees, reasons, delivery types, the till's screen and returns on hold

## Four short lists (`/admin/settings/<list>`, `lib/lists.ts`)
- One page, one form and one API route for all four. A row is never deleted, only turned off: what already uses it keeps it.
- **Taxes.** `vat` and `exempt` are always there. The rate of `vat` and the company's own VAT setting are one figure, kept equal by a trigger, so the settings page still works as before. A product without a tax of its own has `vat`.
- `Product.taxable` stays and follows the tax, so the version of the app that is live while a new one is put in place still reads it right. It can go later.
- Documents keep the rate and the printed name of the tax on each line. A new name or rate changes nothing already given to a customer. With one tax a document looks as it did; with more, each has its row with the amount it is on.
- One product has one tax. Praxis can put several taxes in one group; no Lebanese shop we know of needs that, so it is left out until someone does.
- Purchases and bills keep the supplier's VAT as typed.
- **Fees.** An amount or a percent of the goods after the discount. At the till they are lines of the sale without a product (`OrderItem.feeId`), so tax, books, returns and reports take them as any line. On invoices and orders a fee is an ordinary line without an item, worked out when it is added.
- **Reasons.** Once there is one, the till asks for it when something is given by hand (a discount or a lower price), not for a code or a promotion. The database keeps what was given (`Order.givenByHand`).
- **Delivery types.** On the order, its paper and its deliveries. A type with a charge adds a line to the order, and choosing another takes that line off if it was not changed.

## Without internet
The till sends the VAT of each line and what it took for each fee. The customer's receipt stands; what no longer matches the lists is written on the sale for a manager to check (`vat`, `fee`). A missing reason is not asked for afterwards.

## The till's screen (`/admin/till/screen`, permission `pos.approve`)
The order of the categories and which have a button; products that come first; products without a tile. Everything else follows by what sells most, as before. A product without a tile is still sold by scan or search. One layout for the company, not one for each register.

## Returns on hold
What was filled in is kept (`HeldReturn`), one for each sale. No stock, money or entry moves until someone finishes it as a normal return, which checks everything again and ends it in the same transaction. Whoever may sell may hold, finish or drop one.
