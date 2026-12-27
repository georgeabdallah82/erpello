# VAT, invoices, credit notes and what customers owe

Copied from the source's receivables and changed where said. Built as one piece, so a company can bill people.

- **VAT is worked out for each line on its own**, on the server, to the nearest cent; the invoice's VAT is the sum. A line can be without VAT, and a product says whether VAT applies to it. The source keeps one rate for a whole invoice. An accountant should confirm this rounding.
- The company's settings hold its rate and whether its prices already include VAT (they do unless changed). An invoice keeps the rate and the choice it was made with.
- **An invoice for goods takes them out of stock when it is saved.** In the source an invoice was only words and money. Stock that isn't there can't be invoiced. Goods sold through an order later leave with the delivery, not with the invoice.
- Prices are filled in from the customer's price list and can be changed. The page sends the total it showed; if the VAT or an item changed meanwhile, the person looks again.
- **The customer's account is the one place a balance comes from.** Money that names an invoice pays it first; the rest pays the oldest. More than is owed is a deposit, on purpose only.
- **Nothing is edited or deleted.** A wrong invoice is voided: its goods go back to the shelf they left, and what was paid pays the customer's other invoices. A wrong payment or write-off is voided too. A credit note stays, and an invoice with one can't be voided. The database refuses all of it by itself, and more credited than invoiced.
- **Credit notes** are for some of the goods (back in stock or not) or for an amount. The parts always add up to the invoice, to the cent. Money given back at once is never more than the customer has paid beyond what they owe.
- **Pounds**: cash in pounds is kept as handed over, with its rate, and counts in dollars. An invoice can show its total and VAT in pounds at a rate typed on it. The last rate used is offered. The day's rate is set under Till setup.
- **Days to pay and a limit** per customer. Going over the limit is asked about, not blocked.
- **The books**: an invoice is owed, sales without VAT, VAT collected, and the goods at cost. Voided, all of it is undone, at what the goods cost by then. A credit note goes to refunds, a write-off to bad debts, card payments to money on its way from the card company.
- Documents print in the customer's language, with the company's logo, address and VAT number.

Not here yet: a private link for the customer and paying online, quotes, invoices that repeat, sending by email and reminders, a VAT report, what customers owed before Erpello (opening balances), and salespeople. The till is in 021-till.md.
