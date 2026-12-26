# Suppliers and purchase orders: what differs from the source

Kept from the source: an order is received in parts; its VAT rate is added to each delivery; a lot can be recorded with what arrives; what runs low becomes draft orders at the last cost paid, one for each supplier; the supplier gets the order by WhatsApp.

- **Suppliers have a table of their own** (docs/PLAN.md, problem 10). The source kept up to 300 in one setting and matched them to products by the typed name. A product still holds the supplier's name (`Product.vendor`), but it is now a link to that table, kept by the database: typing a new name adds the supplier, "ACME" and "Acme" are one, and renaming a supplier renames it on its products. That works for imports too, without changing them.
- **Each delivery is a record** (`PurchaseReceipt`, GR-00001) that never changes. The source kept only how many had arrived so far, so nothing showed what came on which day.
- **Bills come later, from the deliveries.** The source made the supplier's bill in the same step. Here the bills module comes after the books engine, and will make a bill for every delivery that has none, including those received before it exists. Until then nothing says what is owed to a supplier.
- **A placed order can't change.** The database refuses it. Before anything arrives it can go back to a draft. The source let one be cancelled after part of it had arrived.
- **"The rest isn't coming" finishes an order** with what arrived. In the source, "received" added everything that was still missing to the stock.
- **A cost nobody knows is empty, not zero**, and an order can't be placed until it is filled in. Zero means free, and is never suggested as the last cost.
- **What is on order counts as there** in "What to reorder", drafts and transfers on their way too. The source kept offering the same items after they were ordered. Sales are read from the stock history, so tills, orders and invoices will all count once they exist; until then only the low level decides.
- **More than was ordered can't be received.** The extra pieces go on a new order.
- **The paper and the message are in the supplier's language.** The source had only an English message.
- **A finished month refuses deliveries dated in it.**

Not here yet: the product's average cost after a delivery (its own module, for each size; every delivery already keeps its cost), undoing a delivery recorded by mistake (supplier returns, with the bills; until then the stock is corrected by hand), and an approval for large orders (the database rule exists and is off; its screen comes with approvals).
