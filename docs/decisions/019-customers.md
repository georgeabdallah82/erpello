# Customers and price lists

The first part of selling. Copied from the source and changed where said.

- **Customers have a table of their own.** The source keeps them among the people who sign in, with an email each. Here a customer never signs in and often has no email, and must never be able to become one of the company's own people. Someone who works for the company can also be its customer.
- Orders, invoices, quotes, account entries and store credit now point at a customer in the database, which refuses to delete one with any history. They can be turned off. The column there is still called `userId`, from the source.
- **Every customer has a number** (C-00001), or one the company types, such as from an older system. It is what an uploaded file is matched by.
- **A phone is found by its digits**, however it is typed. The same phone or email on another customer is asked about, not refused: two branches can share one.
- **Several addresses**, one of them the usual one. One name for who receives there, instead of a first and a last name.
- **Groups** are the source's customer tags. A customer can be in several.
- **A price list** is a percentage off everything, prices of its own for some items, or both. It is chosen for a customer, or goes to a whole group. The customer's own list goes first; among several groups' lists, the first by name. A list that is off prices nothing.
- **What an item costs them**: the price set for that size and pack; else for the whole product; else the percentage off the normal price; else the normal price. New here: prices for a box, and a warning when a price is below cost, for those who may see costs. A box without a price of its own costs what is in it.
- A group can bring prices with it, so changing groups, and choosing a list, each need their own permission.
- **Excel**: customers and lists go out and come back. One wrong row stops the file, and each is named.
- Reading prices from a file is now shared by suppliers and lists (`lib/price-sheet.ts`).
- **A new module, Selling.** Clients there before this don't have it until the super admin turns it on.

Not here yet: credit limits and days to pay (they come with invoices, which use them), a customer's orders, statement and balance, renaming or merging groups, and prices by quantity. Left out: the source's marketing segments. Price lists don't change what anyone is charged until orders, invoices and the till exist; until then the customer's page shows what they would pay.
