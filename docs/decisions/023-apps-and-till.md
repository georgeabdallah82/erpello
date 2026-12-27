# 023: Apps, and a till that fills the screen

The owner found the system plain and hard for clients, and asked for the way Odoo and Praxis work as an inspiration for every
module. The ideas are common ones (a home of apps, a bar with the open app's pages, a till made for fingers). Erpello's screens,
wording, icons and code are its own; nothing is copied from either.

- **Apps.** The menu (`lib/menu.ts`) is one list of apps with their pages. The home page shows the apps as big buttons, with what
  waits in each. Inside an app its pages are in the bar at the top. There is no side menu; on a phone the apps open as a drawer.
- **The till has the whole screen** (`/admin/till`, `alone` in `components/shell.tsx`), with its own bar: open sales as tabs, one box
  for scanning and searching, and a menu for the drawer, returns and closing.
- **Tiles** show the product's photo, or the first two letters of its name in its category's colour. Colours follow the order of
  the categories. At most 60 tiles at a time; the rest are found by searching or scanning.
- **Number keys** change the chosen line's quantity, percentage off or price. The rules are the ones the till had: a price can go
  down, not up, and a manager allows what the cashier may not. The arithmetic is in `lib/till-pad.ts`; what is charged is still
  worked out on the server.
- **Paying is a screen.** Several ways to pay can be mixed. Letters and digits typed on a keyboard only go in a box that was
  chosen, so a barcode scanned by mistake while paying can't change an amount or finish the sale.
- Sales in progress are kept in the browser as before. A till that was open during the update keeps its sales.
