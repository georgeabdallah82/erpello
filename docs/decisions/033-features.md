# 033: Features on or off for each client

A supermarket, a thrift shop and a gift store don't need the same screens. The owner asked to turn off each feature for each client, not only whole modules.

- **What is kept.** `company.features_off` in the control database: the names of what is OFF. So a new feature is on for everybody until someone turns it off, and a client made before this loses nothing.
- **Who changes it.** Only the super admin, on My clients, under each module. Every change is in the operator's log. A company's own admin can't see or change it.
- **Kinds of business.** A list (`BUSINESSES`) fills in the boxes for a supermarket, thrift shop, gift store and so on. It is not stored and ties nothing: each box can be changed before saving and after.
- **How it is closed.** A feature is a set of permissions, pages and API paths (`lib/features.ts`). Permissions are taken away in `getCurrentUser()`, as with modules. Paths are refused in the same file, from the address the server itself saw (`proxy.ts` writes `x-pathname`, whatever the browser sent). What happens by itself at the till (promotions, points, codes, fees, reasons) asks `hasFeature()`.
- **Nothing is deleted.** What a client saved stays and comes back with the feature. A product that already has sizes or serial numbers keeps showing them, or its stock would be unreadable. Private links to invoices and quotes stop working while those are off.
- **Gift cards.** Turning them off stops new ones and paying with them; what was sold is still owed and stays in the books. Warn a client first.
- **The super admin** sees everything inside a client, with a lock on what the client hasn't got, as with modules.
