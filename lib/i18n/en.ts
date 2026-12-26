// Every text a person can read. Arabic is lib/i18n/ar.ts and must have the same keys (npm run i18n:check).
export const en = {
  'app.name': 'Erpello',
  'common.save': 'Save', 'common.saving': 'Saving…', 'common.saved': 'Saved', 'common.cancel': 'Cancel', 'common.close': 'Close', 'common.delete': 'Delete', 'common.edit': 'Edit',
  'common.continue': 'Continue', 'common.copy': 'Copy', 'common.copied': 'Copied', 'common.all': 'All', 'common.none': 'None', 'common.optional': 'optional', 'common.next': 'Next', 'common.previous': 'Previous',
  'common.name': 'Name', 'common.email': 'Email', 'common.phone': 'Phone', 'common.role': 'Role', 'common.status': 'Status', 'common.date': 'Date', 'common.never': 'Never', 'common.language': 'Language',
  'common.skip': 'Skip to the page', 'common.system': 'System',

  'error.generic': 'Something went wrong on our side. Please try again.', 'error.network': 'Could not reach Erpello. Check your connection and try again.',
  'error.signIn': 'Please sign in to continue.', 'error.forbidden': "You don't have permission to do that.", 'error.invalid': 'Please check the details and try again.',
  'error.duplicate': 'That value is already used by another record.', 'error.databaseSlow': 'The database is slow to answer right now. Please try again in a moment.',
  'error.transaction': 'This could not be saved safely, so nothing was changed. Please try again in a moment.', 'error.tooMany': 'Too many tries. Wait {minutes} minutes and try again.',
  'error.crossSite': 'This request came from another website and was refused.',
  'error.page.title': 'This page could not be loaded', 'error.page.body': 'Nothing was changed. Try again; if it keeps happening, tell the person who runs your system.', 'error.page.retry': 'Try again',
  'error.notFound.title': 'Page not found', 'error.notFound.body': 'The address may be wrong, or the page may have moved.', 'error.notFound.home': 'Go to the home page',
  'error.denied.title': 'You can’t open this page', 'error.denied.body': 'Your role doesn’t include it. Ask the owner if you need it.',

  'login.title': 'Sign in', 'login.password': 'Password', 'login.submit': 'Sign in', 'login.wrong': 'That email or password is not right.', 'login.expired': 'Your sign-in timed out. Enter your email and password again.',
  'login.noCompany': 'This account doesn’t belong to an active company. Ask the owner for a new link.', 'login.forgot': 'Forgot your password? Ask the owner of your company for a reset link.',
  'login.code.title': 'Enter your code', 'login.code.body': 'Type the 6 digits your authenticator app shows for Erpello, or one of your backup codes.', 'login.code.label': 'Code',
  'login.code.wrong': 'That code is not right. Check the 6 digits in the app and try again.', 'login.code.used': 'That code was already used. Wait for the next one in the app.',
  'login.enroll.title': 'Set up 2-step login', 'login.enroll.body': 'Everyone who uses Erpello signs in with a password and a code from their phone. Open an authenticator app, such as Google Authenticator, and scan this picture.',
  'login.enroll.qr': 'QR code for your authenticator app', 'login.enroll.key': 'Can’t scan it? Type this key into the app:', 'login.enroll.submit': 'Turn it on',
  'login.backup.title': 'Keep these backup codes', 'login.backup.body': 'Each one signs you in once if you lose your phone. They are shown only now. Save them somewhere safe, not on the same phone.', 'login.backup.done': 'I have saved them',
  'login.choose.title': 'Choose a company', 'login.back': 'Use another account',

  'join.title': 'Join {company}', 'join.new': 'Choose a password for {email}.', 'join.known': '{email} already signs in to Erpello. Enter that password to add {company} to it.',
  'join.submit': 'Join', 'join.reset.title': 'Set a new password', 'join.reset.body': 'Choose a new password for {email}. You will be signed out everywhere else.', 'join.reset.submit': 'Save the new password',
  'join.done': 'Done. You can sign in now.', 'join.toLogin': 'Go to sign in', 'join.dead.title': 'This link no longer works', 'join.dead.body': 'It was used already, or it is too old. Ask the owner of your company for a new one.',

  'password.new': 'New password', 'password.current': 'Current password', 'password.rule': 'At least 12 characters. A few unusual words together work well.',
  'password.short': 'Use at least 12 characters.', 'password.long': 'Use at most 128 characters.', 'password.common': 'That password is too common. Choose something harder to guess.',
  'password.simple': 'That password is too easy to guess. Avoid one character repeated or a run like 12345678.', 'password.email': 'Do not use your email in your password.', 'password.wrong': 'That password is not right.',

  'reauth.title': 'Confirm it’s you', 'reauth.body': 'This change is sensitive. Enter your password, or a code from your authenticator app.', 'reauth.label': 'Password or code', 'reauth.needed': 'Confirm it is you to continue.', 'reauth.wrong': 'That password or code is not right.',

  'nav.areas': 'Areas', 'nav.sections': 'Pages in this area', 'nav.menu': 'Menu', 'nav.account': 'Your account', 'nav.signOut': 'Sign out', 'nav.switch': 'Switch company', 'nav.home': 'Home page',
  'nav.search': 'Search pages', 'nav.search.empty': 'No page matches that.',
  'area.home': 'Home', 'area.sell': 'Sell', 'area.stock': 'Stock', 'area.money': 'Money', 'area.customers': 'Customers', 'area.insights': 'Insights', 'area.settings': 'Settings',
  'group.you': 'You', 'group.company': 'Company', 'group.team': 'Team and safety',
  'page.home': 'Home', 'page.profile': 'My profile', 'page.company': 'Company', 'page.users': 'Users and roles', 'page.activity': 'Activity log', 'page.health': 'Health',

  'home.hello': 'Hello, {name}', 'home.setup': 'Finish setting up', 'home.setup.company': 'Company details', 'home.setup.company.body': 'Name, address, VAT number and logo, used on invoices and receipts.',
  'home.setup.team': 'Your team', 'home.setup.team.body': 'Add the people who will use Erpello and choose what each may do.', 'home.done': 'Done', 'home.todo': 'To do',
  'home.coming': 'What comes next', 'home.coming.stock': 'Stock and buying: products, locations, purchase orders and supplier bills.', 'home.coming.sell': 'Selling and POS: orders, invoices, customer accounts and the till.',
  'home.coming.money': 'Accounting and payroll: books, VAT, bank, budgets and salaries.',

  'company.title': 'Company', 'company.intro': 'These details appear on your invoices, receipts and statements.', 'company.identity': 'Name and logo', 'company.name': 'Company name', 'company.nameAr': 'Company name in Arabic',
  'company.legalName': 'Registered name', 'company.vatNumber': 'VAT number', 'company.contact': 'Contact', 'company.address': 'Address', 'company.addressAr': 'Address in Arabic',
  'company.region': 'Country and time', 'company.country': 'Country', 'company.timeZone': 'Time zone', 'company.timeZone.hint': 'Decides which day a sale belongs to.', 'company.language': 'Language for new staff',
  'company.currency': 'Main currency', 'company.currency.hint': 'Your books are kept in US dollars. You will be able to take payment in dollars and Lebanese pounds.',
  'company.logo': 'Logo', 'company.logo.upload': 'Upload a logo', 'company.logo.replace': 'Replace', 'company.logo.remove': 'Remove', 'company.logo.hint': 'PNG, JPG or WebP, up to 1 MB.',
  'company.logo.type': 'Use a PNG, JPG or WebP picture.', 'company.logo.size': 'The picture is larger than 1 MB.', 'company.logo.storage': 'File storage is not set up, so the logo was not saved.',
  'company.readOnly': 'Only the owner can change these details.', 'company.nameRequired': 'Enter the company name.', 'company.timeZoneInvalid': 'Choose a time zone from the list.', 'company.countryInvalid': 'Choose a country from the list.', 'company.emailInvalid': 'Enter a valid email address.',

  'users.title': 'Users and roles', 'users.intro': 'Who can use Erpello in this company, and what each person may do.', 'users.tab.people': 'People', 'users.tab.roles': 'Roles',
  'users.add': 'Add a person', 'users.add.submit': 'Add and make a link', 'users.add.note': 'You get a link to send them. They choose their own password; you never see it.', 'users.lastLogin': 'Last sign-in',
  'users.status.active': 'Active', 'users.status.invited': 'Waiting to join', 'users.status.off': 'Off', 'users.you': 'You',
  'users.link.title': 'Send this link to {name}', 'users.link.join': 'It works once, for 3 days. Send it privately: anyone with it can join as this person.', 'users.link.reset': 'It works once, for 24 hours. Send it privately: anyone with it can set this person’s password.',
  'users.newLink': 'New join link', 'users.reset': 'Reset password', 'users.resetAll': 'Reset password and 2-step login', 'users.turnOff': 'Turn off', 'users.turnOn': 'Turn on', 'users.actions': 'Actions for {name}',
  'users.turnOff.confirm': 'Turn off {name}? They are signed out at once and can’t sign in to this company. Their past work stays.',
  'users.nameRequired': 'Enter the person’s name.', 'users.emailInvalid': 'Enter a valid email address.', 'users.emailTaken': 'Someone in this company already uses this email.', 'users.notFound': 'That person was not found.', 'users.roleInvalid': 'Choose a role from the list.',
  'users.self': 'You can’t change your own role or turn yourself off.', 'users.ownerOnly': 'Only an owner can do this to an owner.', 'users.joined': 'This person already joined.', 'users.notJoined': 'This person has not joined yet. Make a new join link.', 'users.off': 'Turn this person on first.',
  'users.elsewhere': 'This person also belongs to another company, so you can’t reset their sign-in. Contact Erpello support.',

  'roles.builtIn': 'Built-in', 'roles.custom': 'Your roles', 'roles.add': 'Add a role', 'roles.description': 'Description', 'roles.view': 'See', 'roles.manage': 'Change', 'roles.area': 'Area', 'roles.permissions': 'What this role may do',
  'roles.nameRequired': 'Enter a name for the role.', 'roles.nameTaken': 'Another role has this name.', 'roles.notFound': 'That role was not found.', 'roles.inUse': 'Someone still has this role. Give them another one first.', 'roles.delete.confirm': 'Delete the role “{name}”?', 'roles.empty': 'No roles of your own yet. The built-in ones may be enough.',
  'roles.ownerNote': 'Adding people, changing roles, reopening a closed month and approval rules always stay with the owner.',
  'role.SUPER_ADMIN': 'Owner', 'role.SUPER_ADMIN.body': 'Everything, including people and roles.', 'role.ADMIN': 'Admin', 'role.ADMIN.body': 'Everything except people, company settings and approval rules.', 'role.MANAGER': 'Manager', 'role.MANAGER.body': 'Daily work: orders, stock, customers. Sees the books but not salaries.',
  'role.SUPPORT': 'Sales support', 'role.SUPPORT.body': 'Orders, returns and customers.', 'role.EDITOR': 'Product editor', 'role.EDITOR.body': 'Products, categories and pictures.',

  'activity.title': 'Activity log', 'activity.intro': 'Who changed what, and when.', 'activity.who': 'Who', 'activity.what': 'What', 'activity.person': 'Person', 'activity.empty': 'Nothing recorded yet.', 'activity.page': 'Page {page} of {pages}',
  'action.user.signed_in': 'Signed in', 'action.user.two_step_on': 'Turned on 2-step login', 'action.user.backup_code_used': 'Used a backup code', 'action.user.backup_codes_new': 'Made new backup codes', 'action.user.password_changed': 'Changed their password',
  'action.user.confirmed': 'Confirmed it was them', 'action.user.created': 'Added a person', 'action.user.updated': 'Changed a person', 'action.user.turned_off': 'Turned a person off', 'action.user.turned_on': 'Turned a person on', 'action.user.role_changed': 'Changed a person’s role',
  'action.user.join_link': 'Made a join link', 'action.user.reset_link': 'Made a password reset link', 'action.user.joined': 'Joined the company', 'action.user.password_reset': 'Set a new password from a link', 'action.user.profile_updated': 'Changed their profile',
  'action.role.created': 'Added a role', 'action.role.updated': 'Changed a role', 'action.role.deleted': 'Deleted a role', 'action.company.updated': 'Changed the company details', 'action.company.logo_updated': 'Changed the logo', 'action.company.logo_removed': 'Removed the logo',

  'profile.title': 'My profile', 'profile.details': 'Your details', 'profile.emailNote': 'You sign in with this email.', 'profile.password': 'Change password', 'profile.password.note': 'Your other devices are signed out.', 'profile.password.done': 'Password changed',
  'profile.backup': 'Backup codes', 'profile.backup.left': '{count} left. Making new ones stops the old ones from working.', 'profile.backup.new': 'Make new codes',

  'health.title': 'Health', 'health.intro': 'Whether the parts Erpello needs are working now.', 'health.control': 'Sign-in database', 'health.company': 'This company’s database', 'health.files': 'File storage', 'health.ok': 'Working', 'health.bad': 'Not working', 'health.missing': 'Not set up', 'health.version': 'Version', 'health.schema': 'Database update',

  'perm.orders': 'Orders', 'perm.draftOrders': 'Draft orders', 'perm.fulfillments': 'Sending out orders', 'perm.returns': 'Returns', 'perm.orderEdits': 'Order edits', 'perm.pos': 'Sell at the POS', 'perm.products': 'Products', 'perm.collections': 'Categories', 'perm.metafields': 'Custom fields', 'perm.media': 'Files and pictures',
  'perm.inventory': 'Stock', 'perm.transfers': 'Transfers', 'perm.purchaseOrders': 'Purchase orders', 'perm.payables': 'Supplier bills and payments', 'perm.receivables': 'Customer invoices and accounts', 'perm.accounting': 'The books', 'perm.payroll': 'Payroll', 'perm.staffTime': 'Staff hours and commission', 'perm.approvals': 'Approve requests',
  'perm.customers': 'Customers', 'perm.priceLists': 'Price lists', 'perm.customerSegments': 'Customer segments', 'perm.customerTags': 'Customer tags', 'perm.storeCredit': 'Store credit', 'perm.coupons': 'Discount codes', 'perm.giftCards': 'Gift cards',
  'perm.dashboard': 'Dashboard', 'perm.analytics': 'Analytics', 'perm.reports': 'Reports', 'perm.activity': 'Activity log', 'perm.shipping': 'Delivery areas and prices', 'perm.tax': 'Tax', 'perm.settings': 'Company settings', 'perm.apiCredentials': 'API keys', 'perm.notices': 'Team notices', 'perm.users': 'Staff list',
  'perm.orders.refund': 'Give refunds', 'perm.pos.discount': 'Give discounts at the POS', 'perm.pos.approve': 'Approve at the POS with a PIN', 'perm.pos.rates': 'Set the pound exchange rate',
} as const
export type MessageKey = keyof typeof en
