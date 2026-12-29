# 029. Reports

**One source.** Every report about sales reads `LINES` (`lib/reports/lines.ts`): till sales, till returns, invoices and credit notes, one row for
each item of each document, on its own day in the company's time zone. Amounts are without VAT and less what came back. What the goods
cost is what the books took off the stock for that document, not today's cost. A test checks that the totals equal the sales, VAT and cost
of goods in the books. A voided invoice counts for nothing in any period; the books keep it on its day and reverse it on the day it was
voided, so a period between the two can differ by that invoice.

**One report, one definition.** A report is a list of columns and rows (`lib/report.ts`). The page (`components/report.tsx`) and the Excel file are
made from the same one. To add a way of looking at sales, add a line to `WAYS` in `lib/reports/sales.ts`.

**Choices**
- A product in two categories counts in both; the total counts it once. The page says so.
- Sales by price list go by the list the customer is on now. Which list a sale used is not recorded.
- By town: the town of the customer's main address now.
- A debit note is money with no quantity. Goods that came back but not to the shelf stay a cost.
- When a sold item had no known cost, the report says how many such lines there are instead of showing a wrong profit in silence.
- "The period before" of a month so far is the same days of the month before; of a whole month, the whole month before.
- Days left is the stock now, divided by the pace of the chosen days. It doesn't know seasons.
- In the price report, profit is worked out without the VAT in the price.

**Prices history.** `ProductPriceChange` is written by the database when a normal price changes, so an import or a bulk change can't miss it.
It begins on the day of this migration. Prices on price lists are not in it; the activity log has those.

**Who sees what.** `reports.view` (part of Selling) opens the reports. Cost and profit need `stockValue.view` too, money owed `receivables.view`. Every
download is in the activity log.
