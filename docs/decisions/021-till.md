# The till

Copied from the source's point of sale and changed where said.

- **A till sale is an order done on the spot**, in the source's order tables. The server works out prices, VAT, discount and change; the page only says what it showed. When a price or the rate changed meanwhile, the cashier looks again.
- **VAT** is worked out for each line, printed and posted. The source charged none at the till.
- **A discount on the whole sale is shared over its lines**, so each line's VAT is right and a returned item is worth what was paid for it.
- **How a sale was paid is rows in a table** (`TillPayment`), one for each kind of money, with the change as its own row. The source kept it as text inside the order. As rows, the database itself checks that they add up to the sale, and the drawer and the books are sums of them.
- **Dollars and pounds**: pounds count at the day's rate, down to the cent. Change is whole dollars with the cents in pounds, all dollars, or all pounds, rounded down to the smallest note. Up to half a note short is let go. Every rate is kept, and invoices and payments now offer the day's rate first.
- **On their account**: what a customer paid ahead is used first. Owing after that is for customers with days to pay or a limit, within it; anything else needs a manager.
- **A register stands in one location** and sells from its stock. The source sold from any location. A person has one till open at a time, and a till one person. Tying a till to one computer was left out.
- **Closing**: the cashier counts before being told what there should be. The difference, dollars and pounds together, goes to the books. In the source a difference in pounds never did. Cash put in or taken out is posted too.
- **What needs a manager**: a discount or lowered price above the company's limit (or any, for someone not allowed to give discounts), cash out, a large return, a drawer far off, and owing beyond what was agreed. A manager types their own PIN on the cashier's screen; five wrong tries lock it for 15 minutes. Someone who may approve needs nobody else.
- **Returns** are made from the sale, for chosen quantities. Damaged goods don't go back on the shelf. Money goes back only as far as money came in; what was on an account goes back there. By card or transfer, no more than came in that way.
- **Nothing at the till is changed or deleted**, and the database refuses it. A wrong sale is returned.
- The sale in progress and those put aside are kept in that browser until the till is closed.
- It is a module of its own, which needs Stock and Selling.

Discount codes, gift cards and working without internet: 026. Promotions, loyalty points and who made a sale: 027.

Not here yet: scale barcodes, serial numbers, a list of items removed before paying, exchanging in one step (make a return, then a sale), exporting till reports, and opening the drawer or printing without the browser's print window.
