# Quotes, orders, deliveries and returns

- **New tables, not the source's orders.** The source's order is an online shop's: one delivery, and the money kept on the order itself. A wholesaler sends an order in parts, sets goods aside for it, and charges for what arrived. So `SalesOrder`, its lines, `SalesDelivery` and its lines are Erpello's own. The source's order tables stay for the till. What was taken over: a quote holds for 14 days, a customer's yes makes one order however often it is pressed, and a list of deliveries for each driver.
- **A quote and an order are one table with a `kind`**, one editor and one list. A yes copies the quote into a draft order and leaves the quote as it was sent.
- **Setting goods aside**: confirming an order raises `reserved` on the shelf by what there is, never more. Everything that takes stock already refused to go below `reserved`; until now nothing set it. What there wasn't enough of is shown as missing, is counted in What to reorder, and is set aside by a button when goods arrive. Nothing is set aside by itself when goods come in: who gets them first is a person's choice. Drafts set nothing aside.
- **An invoice is made by a delivery that arrived**, in the same save, by the same code as an invoice made by hand (`insertInvoice`). So stock, VAT, what is owed and the books have one path, and orders needed nothing new in the books. Goods on their way stay in stock, set aside, until they arrive. This is answer 10 of the plan.
- **Each delivery takes its share of a line**, to the cent, so the invoices of an order add up to the order. The VAT rate and whether prices include it are those of the order.
- **Voiding such an invoice undoes its delivery**: the goods go back, and the order waits again.
- **An open order can be changed** until all of it is delivered, not below what was delivered, and not while some of it is on its way. The change is in the activity log with the lines before and after. That is why there is no page for drafts or for order edits.
- **What a customer may owe** is asked about when an order is confirmed and again when its goods leave. Only someone who may record payments can go over it.
- **Who may do what**: orders and quotes (`orders`), sending out and drivers (`fulfillments`), the list of returns (`returns`). Someone who delivers makes the invoice by saying it arrived, without the right to make invoices or record money.
- **Returns** are made where they were: a credit note on the invoice, or a return at the till. The new page lists both.
- Quotes, orders and deliveries are never deleted. The database refuses it, and also a delivery of more than was ordered.

Not here yet: a private link for the customer to answer a quote and one for the driver (both come with private links), deposits tied to an order (record them on the customer's account), delivery areas and prices, sending by WhatsApp or email, and a stock transfer to fill an order from another location.
