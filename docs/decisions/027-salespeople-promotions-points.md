# 027: Salespeople, promotions and loyalty points

## Salespeople
- A salesperson is a name, a commission in %, and, if they use Erpello, their sign-in. They need no sign-in: many only visit customers.
- Who made a till sale or an invoice is written beside it (`SalesCredit`), with the commission of that moment. The sale and the invoice themselves are final, so putting one under someone else changes nothing in them, and a new percentage changes nothing already sold.
- A customer has a usual salesperson. It is proposed on a quote, an order, an invoice and at the till; at the till, when the customer has none, the cashier's own name is. A delivery's invoice goes to the order's salesperson.
- What they sold is without VAT. What came back counts on the day it came back and takes its commission with it. A voided invoice counts for nothing.
- The commission is a figure to pay by. **It is not posted to the books**: paying it is payroll or an expense, and belongs there.
- "Move to someone else" is the salesman transfer: customers, open quotes and open orders, and, only if asked, what was sold from a day on, at the new person's commission.

## Promotions
- They happen by themselves at the till, for items, categories or everything, on the days, weekdays and hours chosen, by the company's clock: a percentage off, or "buy some, get some" where the cheapest ones have the percentage off. Not on quotes, orders or invoices, where prices are agreed.
- `lib/promotions.ts` works them out, the same code on the screen and on the server. The server counts again when it saves: a sale whose total is no longer right is refused and shown again with today's total.
- One line has one promotion, the one that takes the most off. A line whose price was lowered by hand has none. "Buy some, get some" counts single pieces, over all the lines it covers; packs and goods by weight or length don't count.
- A promotion is not the cashier's discount: it doesn't count toward what they may take off without a manager. A discount or a code comes after it, on what is left.
- What it took off, and its name then, stay on the line. A promotion is turned off, never deleted.
- Without internet the till goes by the promotions it last loaded. What it took off stands, as the customer has paid; if the promotions of that time say otherwise, the sale is marked for a manager to look at.

## Loyalty points
- **100 points are worth $1, always.** So what customers hold is an amount of money, and a change of the rules never changes what they already have. The company chooses the points for each dollar paid, and the fewest that can be used at once. Off until turned on.
- Points pay like money: the sale keeps its price and its whole VAT. Nothing is earned on the part paid with points. This is the simple reading of the VAT; **the accountant should confirm it**, together with the rounding.
- Points are counted from what happened (`PointEntry`, and `TillPayment` for those spent), never stored as a balance. The database holds the customer and refuses less than nothing, so two tills can't spend the same points.
- A return gives money back first, and the part that was paid with points as points, never as money. What the sale had earned is taken back, as far as the customer still has it.
- The books: points earned or given are a cost (6400) and owed to customers (2210) until they are used.
- They need the internet: without it the till can't know what a customer has. Points don't run out yet.
