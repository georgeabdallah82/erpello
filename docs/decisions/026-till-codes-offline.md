# 026: Discount codes, gift cards, and the till without internet

## Discount codes (`lib/codes-server.ts`)
- A code takes a percentage or an amount off a whole sale at the till, from a smallest sale up, between two days, so many times in all, or once for each customer. Off until the company turns codes on.
- A sale takes a code **or** a discount given by hand, never both. A code needs no manager: whoever may make codes already decided. A price lowered by hand beside a code still counts against the cashier's limit.
- How often a code was used is counted from the sales with the code held, so its last use goes to one sale. There is no counter that could drift. A return doesn't give a use back.
- Codes don't choose products. Promotions, which do, come later. They work at the till only, not on invoices.

## Gift cards (`lib/gift-cards-server.ts`)
- Selling one is no sale. The money goes into the drawer and is owed (2200) until someone buys with the card; VAT is on what they buy. A card given for nothing is a discount. What is left on a card that is closed is income (4910, a new account). The accountant should confirm both.
- What is left is counted from `GiftCardEntry` and the till's payments, never stored. The database holds the card on every write and refuses going below nothing.
- The code is kept only as a fingerprint and shown once, when the card is made. Nobody can read codes from a list or a copy of the database; a lost card is closed and another one given. A shop with printed cards uses the cards' own codes, 10 signs or more.
- Asking about a card is limited to 120 times an hour for each cashier, so codes can't be tried.
- On a return, what a card paid goes back on that card, never out as cash.
- A payment with a card is a payment like any other in `TillPayment`; it is not in a drawer.

## Store credit
Nothing new. It is the money a customer is ahead on their account, used first when they pay "On their account".

## The old tables
`CoinTransaction`, and the old `Coupon` and `GiftCard`, came with the first migration and no screen wrote to them. The migration replaces them only while they are empty and stops otherwise. Loyalty points will be built new; account 6400 stays for them.

## Without internet
**What opens.** `public/till-sw.js` answers only for `/admin/till`, only when the network doesn't, and only from what the till put aside on that computer: its page, its files and the list of items (up to 5,000, refreshed every 15 minutes, with every barcode). The computer must have opened the till online once since the person signed in. Signing out, or the sign-in page, removes all of it. Nothing is cached by the server; "nothing about a company in a shared cache" still holds.

**What can be sold.** Cash in dollars or pounds, at the usual prices, with discounts up to the cashier's own limit. Not: cards, transfers, accounts, customers and their prices, codes, gift cards, returns, a manager's PIN, opening or closing a till. Each of these needs Erpello at that moment.

**What is kept.** Each sale stays in that browser until Erpello has it, and is sent by itself, oldest first, by the cashier who made it. Its `clientRef` was made before the first try, so a sale whose answer got lost is never recorded twice. Its receipt says `OFF-…`; the sale can be found by that number later.

**What Erpello does with it.** The customer has paid and left, so it is recorded as it happened, at the price, rate and VAT rule of that moment, dated when it was made. What no longer matches is written on the sale (`Order.toCheck`) for a manager instead of refused: another price, a discount over the limit, another rate or VAT rule, an item no longer sold, more than the stock had, a wrong clock, a shift closed meanwhile (the money then goes into the cashier's open one).
- **Stock never goes below what is free.** What was missing is not taken and not in the cost of the sale; the sale says how much, and the shelf has to be counted.
- A sale Erpello can't record (its item was deleted, the person may no longer sell…) stays on the till, in a list, until it is sent again or a manager's PIN removes it. The activity log keeps what it was.
- Kept sales are stored under their company and their cashier. In another company, or signed in as someone else, that browser never sends them; they wait.
- A till with sales waiting on that computer doesn't let its shift be counted there. Closing it from another computer is possible; the sales then land in the next shift, marked.

**What can still be lost.** Sales that wait live in one browser. Clearing its data, or a broken computer, before the internet is back loses them; the drawer will then hold more than expected.
