# 034: The faster counter

Five things for supermarkets, thrift shops and gift stores, each a feature that can be off.

## Barcodes from a scale
Scales print an EAN-13 that starts with 2 and holds the item's number and its weight or price. Makers differ, so the company says how its scale writes it (Point of sale setup): first digits, length of the number, an optional check digit after it, grams or dollar cents. A label can be tried there.
- A whole code always wins: only a code that means nothing in the company is read as the scale's. So our own barcodes (200…) and makers' never change meaning.
- The number is looked up among SKUs and barcodes, with and without its first zeros, for goods sold by the kilo.
- With a price inside, the weight is worked out from today's price of a kilo. One gram of something at $50 a kilo is 5 cents, so the total can differ from the label by a few cents. Labels with the weight are exact.
- Works without internet too. **Not tried with a real scale.**

## An unknown item
A barcode nobody knows can be added at the till with a name, a price and a count. Whoever may not add products needs a manager's PIN. It has no cost until someone writes it, so its profit is not right before that. Needs the internet.

## Exchange in one step
One save holds a normal return and a normal sale. The worth of what came back is a payment `EXCHANGE` on both sides, minus and plus, which moves no money; the database refuses one side without the other. The customer pays the rest, or gets the difference in cash.
- In the books both sides pass through what is owed for credit, and come to nothing.
- A sale paid on an account, with a gift card or with points is refused: make a return first, so each gets back its own.
- The company's limit for returns counts for exchanges too. Not without internet.

## Gift receipt
The same slip with names and counts, without prices, payments or the customer's name. The number on it is enough for an exchange.

## Shelf price labels
On the Labels page: name, large price, price by kilo where it is sold so, and the barcode.
