# Decision 025: private links, and paying an invoice by card

**Status: built for approval on 27 December 2026.** Follows decision 001 (links carry a signed company) and the owner's answers: customers have no login, and Areeba is the only card gateway, each company with its own account.

## The link
- `/l/…` opens **one** thing: an invoice, a quote, or one driver's deliveries. No list, no other record, nothing else of the company.
- The address holds the company, the record and a version, with a signature made from `AUTH_SECRET`. A changed or made-up link is refused before any database is opened (`lib/company/link.ts`). `throughLink()` is the only way in without a session, and `npm run backend:audit` checks that those routes use it and that no other route does.
- A suspended company, or one without the Selling module, has no working links.
- Staff can turn a link off, on again, or replace it. The replaced one stops at once. A driver who is no longer active has none.
- **Changing `AUTH_SECRET` kills every link ever sent.**
- Erpello sends nothing by itself: staff copy the link or open WhatsApp with the message written.
- The page is in the customer's language; a driver's is in the company's.

## What can be done there
- **Quote:** accept or decline, with a name. Only the quote as it was shown, while it holds. Yes makes a *draft* order, which staff still confirm.
- **Driver:** what they carry now, with address and phone; "Delivered" makes the invoice as it does for staff, "Couldn't deliver" keeps the goods set aside. Cash a driver says they took is a **note** on the delivery, not a payment: whoever counts it receives it on the invoice.
- **Invoice:** see, print, pay by card.

## Paying by card
Moved from the source (`lib/payments.ts`, `lib/invoice-online.ts`) with its rules:
- The card is typed on Areeba's own page. No card number reaches Erpello.
- Each try is written down before Areeba is asked, with its own reference. It is paid only when Areeba itself, asked by us, says it took exactly that amount in that currency. Held, partial or different amounts are "Look at this one" and record nothing.
- Paid makes one receipt (method: card) for that invoice, however many times we are told. Money for an invoice that was already paid, or voided, stays as the customer's money paid ahead, and the log says so.

Changed from the source, and why:
- **The account belongs to the company**, in its own table with the password and secret encrypted for that company. The source has one for the shop, partly in its server settings. Saving asks Areeba first and asks the owner to confirm it is them.
- **Each company has its own address for Areeba's messages**, signed, with its own secret. The source's older way, a token in the address, is not moved.
- **No hourly check.** It would wake every client's database 24 times a day, which costs money. A payment is found when the customer comes back, by Areeba's message, when anyone opens the link, when staff press Check, or that night.
- **Test accounts** (their names start with TEST) work fully and record no money. In the source they would.
- A try remembers which Areeba account it was made with, so a change of account can't mix them up.

## Not in this piece
- Nothing here has run against the real Areeba: the checks use a stand-in on the same machine (`scripts/lib/fake-gateway.ts`; `AREEBA_URL` is for that only and accepts nothing but this machine). A client's test account must be tried before the first real card.
- Refunds: done in Areeba's own page, then recorded here. Areeba's fees are not taken from the receipt; they are entered in the books when the bank's statement comes.
- Paying a whole balance at once, sending a transfer's photo from the link, email, and paying in pounds.
