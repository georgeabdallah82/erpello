# The super admin, clients and modules

Asked for by the owner: they are above every client and can go into each one; a client gets an admin account and the modules they paid for, and makes their own people and roles.

| | Signs in at | May |
|---|---|---|
| Super admin (`operator_account`) | `/operator` | add clients, choose their modules, turn them off, go into any of them |
| A client's admin (role `SUPER_ADMIN` in their database, shown as "Admin") | `/admin` | everything in their company that their modules include, its people and roles too |
| The client's people | `/admin` | what their role includes, never more than the modules |

- **This changes 004**, which said an operator opens no company's records. Going in needs the password or a code from the last 10 minutes.
- **Going in is a ticket of its own** (`op-company`): operator and company, signed, and good only while the operator's own sign-in is. When that ends the browser is signed out; it never falls back to another session it holds. It works for a client that is turned off too.
- **The client can see it.** The super admin has a row in the client's `User` table (role `OPERATOR`, name "Erpello"), so every action is in the client's activity log. The log opens on the client's own people; the super admin's changes are counted above it and listed by themselves (`lib/activity.ts`), so they are out of the way but never hidden. It is not among their people, and they can't change it, choose that role or see the super admin's email. The operator's log keeps every visit.
- **Modules are sets of permissions** (`lib/modules.ts`), taken away from everyone in the company in one place, `getCurrentUser()`. Pages, menu, buttons and API then close by the checks they already make, so nothing new has to remember to ask. Nothing is deleted. A role keeps what it had, for when the module returns.
- **The super admin sees every module, in every client.** (Changed: at first they had only the client's modules.) A page of a module the client hasn't bought is marked with a lock, and the bar above it says so; the client's own people still can't see or reach it.
- **The super admin's own page has the same menu.** A module's page always shows one client's records, so choosing one there asks which client, and opens it in that one.
- **Two clients in two tabs.** Both share one sign-in, so a save in the older tab would have landed in the newer one's company. The page now says which company it shows, and the server refuses when it is another. The browser still never chooses a company: this can only refuse. The same helps a person who works for two clients.
- **"Admin" was a second role.** The one below the client's admin is now called "Deputy admin". The names in the database are unchanged.

Not built: prices, payments or an end date for a subscription (turning modules or a client off is by hand), more than one level of super admin, and signing in as one particular person of a client.
