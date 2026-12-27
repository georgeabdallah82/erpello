# 028: Serial numbers, debit notes and printed documents

## Serial numbers
- A product can have a number for each piece. Only goods counted in pieces and kept in stock can.
- **Stock counts pieces; numbers say which ones.** A shelf can hold pieces with no number yet (turned on later, or received without writing them down), but never more numbers than pieces. The database checks that when a save ends.
- Whatever sends a piece out says which: an invoice, a delivery, a till sale, a transfer, goods sent back to a supplier. One number for each piece, or it isn't saved. A number that was never written down is accepted when sold: it is written down then.
- Numbers are optional on receiving, so goods can come in before anyone has time to scan them.
- A return says which came back only when more were sold than come back. What came back broken is off, not in stock.
- A delivery keeps its numbers from being sold until it arrives or comes back.
- A till sale made without internet has already happened. If its number can't be right, the sale is kept and marked for a manager, never refused.
- A number typed by mistake can be deleted only while nothing else happened to it. Otherwise it is taken off, with a reason, and its story stays.

## Debit notes
- **To a customer**: more to pay, with no goods. It is an invoice with a name and numbers of its own (`kind`), so paying, voiding, statements, VAT and the books treat it alike. It can name the invoice it is about.
- **To a supplier**: an amount off a bill, with no goods sent back. It stands with the returns of goods, takes its part of the bill's VAT, and a bill never gives back more than it was. Several can be made; the last takes the last cent of VAT.
- Its amount lowers supplier costs, **not the average cost of goods in stock**, because those goods may be sold already. The accountant should confirm this, and the VAT on both notes.

## Printed documents
- One paper size, one colour and the logo, for all. A colour too light to read on white is refused.
- Each kind of document has its own start of the number, next number, title, foot text and room for signatures, in English and Arabic.
- A number is never given twice: the next one can go up, never down, and two kinds can't start alike. Changing the start doesn't start the count again.
- Titles and texts are read when a document is opened, so a change shows on earlier ones too. Their numbers and amounts never change.
- Till slips and the numbers of till sales are not part of this.
