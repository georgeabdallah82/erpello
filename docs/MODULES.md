# Every module: what Erpello has, and what it will get

The owner's list (26 December 2026), taken from the menus of another Lebanese ERP. It is a list of **what Erpello should do**. Screens, wording, names and code are Erpello's own; nothing is copied from the other product. Only menu names were seen, not the pages, so what some items do is a guess until they are built.

**Approved by the owner on 26 December 2026**, in this order. The old loyalty coins still go, and a simple points program that the books follow comes with the POS. Payroll won't calculate NSSF or income tax until there is an accountant, and its page says so. It adds to section 7 of `docs/PLAN.md`; everything approved there stays.

| Module | Items | Work now | Partly | Already planned | New |
|---|---|---|---|---|---|
| System | 19 | 8 | 2 | 3 | 6 |
| Accounting | 29 | 4 | 4 | 10 | 11 |
| Supply Chain | 43 | 26 | 6 | 1 | 10 |
| Sales & Services | 35 | 6 | 1 | 12 | 16 |
| Manufacturing | 2 | 0 | 0 | 0 | 2 |
| HR & Payroll | 37 | 0 | 0 | 10 | 27 |
| Project Mgmt. | 13 | 0 | 0 | 0 | 13 |
| POS | 29 | 13 | 4 | 5 | 7 |
| Dashboard | 1 | 0 | 0 | 1 | 0 |
| **Total** | 208 | 57 | 17 | 42 | 92 |

Menus often list one page several times (seven stock reports, for example). Erpello will have fewer pages with filters, that answer the same questions.

## Order of work

| Phase | What | Added by this list |
|---|---|---|
| 2, buying | Supplier bills, payments, returns; average cost and stock value; freight and customs in the cost; buying by the box; goods by weight (kilo); several barcodes for one item; supplier types and prices | Nothing: finished |
| 3, selling and POS | As planned | Salespeople and their reports; promotions and offers; serial numbers; customer addresses; loyalty points; debit notes; printed document settings |
| 4, accounting | As planned, with simple payroll | Cost centres; cheques; fiscal years and year end; report groups; purchase requests and quotations; shipments; consignment |
| Launch | Sign-up, plans, security review, backups (phases 5 and 6 of the plan) | |
| After launch: people | | Departments, positions, leave, warnings, evaluations; NSSF, income tax and the official Lebanese reports |
| After launch: making, projects, visits | | Recipes and disassembly; projects, time sheets and their costs; salespeople's visits and daily routes |

Each of selling, POS, people, manufacturing and projects becomes a module the super admin can turn on for a client.

## Every item

### System

| Companies | Where it stands | In Erpello |
|---|---|---|
| Company Profile | Works |  |
| Branches | Works | Locations |
| Fiscal Years | **New**, phase 4 |  |

| Users | Where it stands | In Erpello |
|---|---|---|
| User Definition | Works |  |
| Users Permission | Works | Roles |

| Setup | Where it stands | In Erpello |
|---|---|---|
| UM. | Works | Boxes, kilos, litres and metres, bought and sold |
| Cur. | Works | USD and LBP with the day's rate |
| Taxes | Works | One VAT rate, and which items have it |
| Taxes group | **New**, phase 3 |  |
| Payment Terms | Works | For suppliers and customers |
| Additional Fees | **New**, phase 3 | Extra charges on a sale |
| Document Configuration | **New**, phase 3 | Numbers, texts and layout of printed papers |
| System configuration | Partly | Settings grow with each module |
| General GL Setup | **New**, phase 4 | Which account each thing posts to |
| Regions | Phase 3 |  |
| Import Logs | Partly | In the activity log; a page of its own is new |
| Calendar | **New**, after launch: people |  |
| Third-Party Sync | Phase 4 | Webhooks |
| API Key | Phase 4 |  |

### Accounting

| Definitions | Where it stands | In Erpello |
|---|---|---|
| Chart of Accounts | Partly | You see it now; adding accounts is phase 4 |
| Cost Centers | **New**, phase 4 |  |
| Payment Properties | Phase 4 |  |
| Payment Types | Phase 4 |  |
| Expenses Type | Phase 4 |  |
| Voucher Types | **New**, phase 4 |  |
| P&L groups | **New**, phase 4 |  |
| Balance Sheet Groups | **New**, phase 4 |  |
| Flow Status | Phase 4 | Approvals |

| Transactions | Where it stands | In Erpello |
|---|---|---|
| Voucher | Phase 4 | Entries by hand |
| Receipts | Works |  |
| Payments | Partly | To suppliers and from customers; other payments in phase 4 |
| Expenses | Phase 4 |  |
| Credit Note | Works |  |
| Debit Note | **New**, phase 3 |  |
| Check Mgmt. | **New**, phase 4 | Post-dated cheques |
| Manage End of Year | **New**, phase 4 |  |
| Transfer account | Phase 4 |  |
| Cash Transfer | Phase 4 |  |
| Card Mgmt. | **New**, phase 4 |  |

| Reports | Where it stands | In Erpello |
|---|---|---|
| Statement of Accounts | Partly | Entries, by account and date |
| Trial balance | Works |  |
| Journal | Works |  |
| Cost Center Distribution | **New**, phase 4 |  |
| Balances | Partly |  |
| Comparative Balances | **New**, phase 4 |  |
| Profit And Loss | Phase 4 |  |
| Balance Sheet | Phase 4 |  |
| Collection Summary | **New**, phase 4 |  |

### Supply Chain

| Definitions | Where it stands | In Erpello |
|---|---|---|
| Items | Works |  |
| Suppliers | Works |  |
| Warehouses | Works | Locations |
| Product Specs. | Works | Custom fields |
| Barcode Configuration | Partly | Labels print; scale barcodes are new |
| Standard Qty. | Partly | Low level for each location |
| Flow Status | Phase 4 | Approvals |
| Suppliers Types | Works |  |
| Alternative Barcode | Works | More barcodes on the product |
| Supplier Price List | Works |  |
| Product Spec. Groups | **New**, phase 2 |  |
| Product Serial No. | **New**, phase 3 |  |

| Transactions | Where it stands | In Erpello |
|---|---|---|
| Purchase Invoice | Works | Supplier bills |
| Inventory Transfer | Works |  |
| Purchase Return | Works | On the bill |
| Suppliers Payments | Works |  |
| Purchase Order | Works |  |
| Purchase Delivery Order | Works | Deliveries |
| Purchase Quotation | **New**, phase 4 |  |
| Purchase Requisition | **New**, phase 4 |  |
| Inventory Adjustments | Works |  |
| Stock Replenishment | Works | What to reorder |
| Received Qty. Count | Works | Counted when receiving |
| Suppliers Debit Note | Partly | As returned goods |
| Supplier Refund | Partly | With returned goods |
| Stock Take | Works |  |
| Shipment Mgmt. | **New**, phase 4 |  |
| Purchase Fees Invoice | Works | Freight and customs, on a supplier bill |

| Reports | Where it stands | In Erpello |
|---|---|---|
| Product Details | Partly |  |
| Item Inventory Inquiry | Works |  |
| Warehouse Inventory | Works |  |
| Stock | Works |  |
| Purchase Report | **New**, phase 2 |  |
| Item Inventory | Works |  |
| Warehouse Inventory Inquiry | Works |  |
| Supplier Aging | Works | What we owe |
| Min. Qty. Alert | Works |  |
| Fault Stock Report | **New**, phase 2 |  |
| Gross Profit Variance | **New**, phase 3 |  |
| Purchase Forecast | Partly | What to reorder |
| Incomplete Purchase Orders | Works |  |
| Inventory Performance | **New**, phase 3 |  |
| Purchase Fees Distribution Details | **New**, phase 2 |  |

### Sales & Services

| Definitions | Where it stands | In Erpello |
|---|---|---|
| Customers | Works |  |
| Default Price List | Works | The normal prices |
| Specific Price List | Works |  |
| Promotion | **New**, phase 3 |  |
| Salesman Transactions Transfer | **New**, phase 3 |  |
| Salesman | **New**, phase 3 |  |
| Customer Types | Works | Customer groups |
| Prices History | **New**, phase 3 |  |
| Product Offer | **New**, phase 3 |  |
| Discount Reason | **New**, phase 3 |  |
| Customer Locations | **New**, phase 3 |  |
| Delivery Type | Phase 3 |  |

| Transactions | Where it stands | In Erpello |
|---|---|---|
| Sales Order | Works | Orders, with goods set aside and delivered in parts |
| Customer Consignment | **New**, phase 4 |  |

| Reports | Where it stands | In Erpello |
|---|---|---|
| Customer Statement | Works |  |
| Sales by Customer | Phase 3 |  |
| Sales by Branch | Phase 3 |  |
| Sales by Category | Phase 3 |  |
| Sales Per Period | Phase 3 |  |
| Sales by Product | Phase 3 |  |
| Sales by Product Properties | **New**, phase 3 |  |
| Sales by Location | Phase 3 |  |
| Sales by Salesman | **New**, phase 3 |  |
| Customers Aging By Month | Phase 3 |  |
| Sales Report | Phase 3 |  |
| Product State | **New**, phase 3 |  |
| Customers State | **New**, phase 3 |  |
| Customers Aging By Period | Works |  |
| Category State | **New**, phase 3 |  |
| Price Summary | **New**, phase 3 |  |
| Customers Aging by Invoice | Partly | The invoices page lists late ones first |
| Unallocated Customer Transactions | **New**, phase 3 |  |
| Sales by Price List | **New**, phase 3 |  |
| Incomplete Sales Orders | Works | Orders: To deliver, Late, Waiting for stock |
| Customer Details | Phase 3 |  |

### Manufacturing

| Definitions | Where it stands | In Erpello |
|---|---|---|
| Products Ingredients | **New**, after launch: making, projects, visits | Recipes: what a product is made of, and its cost |
| Products Disassembly | **New**, after launch: making, projects, visits |  |

### HR & Payroll

| Definitions | Where it stands | In Erpello |
|---|---|---|
| Employees | Phase 4 |  |
| Salaries | Phase 4 |  |
| Salary by Heads | **New**, after launch: people |  |
| Salary Heads | **New**, after launch: people |  |
| Salary Structures | **New**, after launch: people |  |
| Working Calendar | **New**, after launch: people |  |
| Departments | **New**, after launch: people |  |
| Contacts types | **New**, after launch: people |  |
| Positions | **New**, after launch: people |  |
| Official Tax Fields | **New**, after launch: people |  |
| Leave Types | **New**, after launch: people |  |
| Salary Level | **New**, after launch: people |  |
| Flow Status | Phase 4 | Approvals |
| Gift Bundle | **New**, after launch: people |  |

| Transactions | Where it stands | In Erpello |
|---|---|---|
| Payment Slip | Phase 4 |  |
| Closed month | Phase 4 |  |
| Employee Evaluation | **New**, after launch: people |  |
| Employee Warning | **New**, after launch: people |  |
| Employee Appreciation | **New**, after launch: people |  |
| Employee Course | **New**, after launch: people |  |
| Attendance | Phase 4 |  |
| Leave Request | **New**, after launch: people |  |
| Gift Bundle Distribution | **New**, after launch: people |  |

| Reports | Where it stands | In Erpello |
|---|---|---|
| Bordero | **New**, after launch: people |  |
| Current Salaries | Phase 4 |  |
| Salaries Per Month | Phase 4 |  |
| Employee Payments | Phase 4 |  |
| NSSF Journal | **New**, after launch: people |  |
| Employee Taxes (LB) | **New**, after launch: people |  |
| Official Reports (LB) | **New**, after launch: people |  |
| Official Tax | **New**, after launch: people |  |
| Payroll Situation | **New**, after launch: people |  |
| Evaluation Summary | **New**, after launch: people |  |
| Salary Raise Schedule | **New**, after launch: people |  |
| Annual Leave | **New**, after launch: people |  |
| Attendance Monitoring | Phase 4 |  |
| Family Member Situation | **New**, after launch: people |  |

### Project Mgmt.

| Definitions | Where it stands | In Erpello |
|---|---|---|
| Projects Tree | **New**, after launch: making, projects, visits |  |
| Activity | **New**, after launch: making, projects, visits |  |
| Overheads | **New**, after launch: making, projects, visits |  |

| Transactions | Where it stands | In Erpello |
|---|---|---|
| Time Sheet Logs | **New**, after launch: making, projects, visits |  |
| Time Sheet | **New**, after launch: making, projects, visits |  |
| Consumption | **New**, after launch: making, projects, visits |  |
| Remaining Project Cuts | **New**, after launch: making, projects, visits |  |
| Project Estimation | **New**, after launch: making, projects, visits |  |

| Reports | Where it stands | In Erpello |
|---|---|---|
| Working Hrs. / Project | **New**, after launch: making, projects, visits |  |
| Working Hrs. / Days | **New**, after launch: making, projects, visits |  |
| Daily Time Sheet | **New**, after launch: making, projects, visits |  |
| Working Hrs. / Month | **New**, after launch: making, projects, visits |  |
| Project Cost Control | **New**, after launch: making, projects, visits |  |

### POS

| Definitions | Where it stands | In Erpello |
|---|---|---|
| Sessions | Works | Shifts |
| Coupons | Phase 3 |  |
| POS Pin | Works |  |
| Employees | Works | Users and roles |
| POS Profile | Works | Till setup |
| Stations | Works | Registers |
| Menu Order | **New**, phase 3 |  |
| POS Promotion | **New**, phase 3 |  |
| Sales Routing | **New**, after launch: making, projects, visits |  |

| Transactions | Where it stands | In Erpello |
|---|---|---|
| New Invoice | Works |  |
| New Return | Works |  |
| On-Hold Invoices | Works | Put aside |
| On-Hold Returns | **New**, phase 3 |  |
| On Account Invoices | Works |  |
| Current Invoices | Works | Till sales |
| Current Returns | Works | On the sale and the shift |
| Loyalty Program | **New**, phase 3 |  |
| POS Receipts | Works |  |
| New Order | Works |  |
| New Visit | **New**, after launch: making, projects, visits |  |
| Daily Route | **New**, after launch: making, projects, visits |  |

| Reports | Where it stands | In Erpello |
|---|---|---|
| Closed Invoices | Partly | On each shift; a report over many comes later |
| Closed Returns | Partly | On each shift |
| Closed Payments | Partly | On each shift |
| Void History | Phase 3 |  |
| Stations Sync | Phase 3 |  |
| Manager Activity Logs | Partly | In the activity log |
| Session Summary | Works |  |
| Gift Card Monitoring | Phase 3 |  |

### Dashboard

| Page | Where it stands | In Erpello |
|---|---|---|
| Dashboard | Phase 3 | Its content wasn't in the pictures |
