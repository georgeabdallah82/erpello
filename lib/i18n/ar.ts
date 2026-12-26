import type { MessageKey } from '@/lib/i18n/en'

// Arabic. First draft, waiting for the owner's review.
export const ar: Record<MessageKey, string> = {
  'app.name': 'اي ار بي ايللو',
  'common.save': 'حفظ', 'common.saving': 'جارٍ الحفظ…', 'common.saved': 'تم الحفظ', 'common.cancel': 'إلغاء', 'common.close': 'إغلاق', 'common.delete': 'حذف', 'common.edit': 'تعديل',
  'common.continue': 'متابعة', 'common.copy': 'نسخ', 'common.copied': 'تم النسخ', 'common.all': 'الكل', 'common.none': 'لا شيء', 'common.optional': 'اختياري', 'common.next': 'التالي', 'common.previous': 'السابق',
  'common.name': 'الاسم', 'common.email': 'البريد الإلكتروني', 'common.phone': 'الهاتف', 'common.role': 'الدور', 'common.status': 'الحالة', 'common.date': 'التاريخ', 'common.never': 'أبداً', 'common.language': 'اللغة',
  'common.skip': 'انتقل إلى محتوى الصفحة', 'common.system': 'النظام',

  'error.generic': 'حدث خطأ من جهتنا. حاول مرة أخرى.', 'error.network': 'تعذّر الاتصال بالنظام. تحقق من الإنترنت وحاول مرة أخرى.',
  'error.signIn': 'سجّل الدخول للمتابعة.', 'error.forbidden': 'ليست لديك صلاحية للقيام بذلك.', 'error.invalid': 'تحقق من البيانات وحاول مرة أخرى.',
  'error.duplicate': 'هذه القيمة مستخدمة في سجل آخر.', 'error.databaseSlow': 'قاعدة البيانات بطيئة الآن. حاول مرة أخرى بعد قليل.',
  'error.transaction': 'تعذّر الحفظ بأمان، ولم يتغير أي شيء. حاول مرة أخرى بعد قليل.', 'error.tooMany': 'محاولات كثيرة. انتظر {minutes} دقيقة ثم حاول مرة أخرى.',
  'error.crossSite': 'جاء هذا الطلب من موقع آخر فتم رفضه.',
  'error.page.title': 'تعذّر تحميل هذه الصفحة', 'error.page.body': 'لم يتغير أي شيء. حاول مرة أخرى، وإذا تكررت المشكلة فأخبر المسؤول عن النظام.', 'error.page.retry': 'حاول مرة أخرى',
  'error.notFound.title': 'الصفحة غير موجودة', 'error.notFound.body': 'قد يكون العنوان خاطئاً أو نُقلت الصفحة.', 'error.notFound.home': 'الصفحة الرئيسية',
  'error.denied.title': 'لا يمكنك فتح هذه الصفحة', 'error.denied.body': 'دورك لا يشملها. اطلب ذلك من المالك إذا احتجت إليها.',

  'login.title': 'تسجيل الدخول', 'login.password': 'كلمة المرور', 'login.submit': 'دخول', 'login.wrong': 'البريد الإلكتروني أو كلمة المرور غير صحيحة.', 'login.expired': 'انتهت مهلة تسجيل الدخول. أدخل بريدك وكلمة المرور من جديد.',
  'login.noCompany': 'هذا الحساب لا ينتمي إلى شركة نشطة. اطلب رابطاً جديداً من المالك.', 'login.forgot': 'نسيت كلمة المرور؟ اطلب من مالك الشركة رابطاً لتعيين كلمة جديدة.',
  'login.code.title': 'أدخل الرمز', 'login.code.body': 'اكتب الأرقام الستة التي يعرضها تطبيق المصادقة، أو أحد الرموز الاحتياطية.', 'login.code.label': 'الرمز',
  'login.code.wrong': 'الرمز غير صحيح. تحقق من الأرقام الستة في التطبيق وحاول مرة أخرى.', 'login.code.used': 'استُخدم هذا الرمز من قبل. انتظر الرمز التالي في التطبيق.',
  'login.enroll.title': 'إعداد الدخول بخطوتين', 'login.enroll.body': 'كل من يستخدم النظام يدخل بكلمة مرور ورمز من هاتفه. افتح تطبيق مصادقة، مثل Google Authenticator، وامسح هذه الصورة.',
  'login.enroll.qr': 'رمز QR لتطبيق المصادقة', 'login.enroll.key': 'لا يمكنك المسح؟ اكتب هذا المفتاح في التطبيق:', 'login.enroll.submit': 'تفعيل',
  'login.backup.title': 'احتفظ بهذه الرموز الاحتياطية', 'login.backup.body': 'كل رمز يُدخلك مرة واحدة إذا فقدت هاتفك. لن تظهر مرة أخرى. احفظها في مكان آمن، وليس على الهاتف نفسه.', 'login.backup.done': 'لقد حفظتها',
  'login.choose.title': 'اختر الشركة', 'login.back': 'استخدام حساب آخر',

  'join.title': 'الانضمام إلى {company}', 'join.new': 'اختر كلمة مرور للحساب {email}.', 'join.known': 'الحساب {email} يستخدم النظام بالفعل. أدخل كلمة المرور نفسها لإضافة {company} إليه.',
  'join.submit': 'انضمام', 'join.reset.title': 'تعيين كلمة مرور جديدة', 'join.reset.body': 'اختر كلمة مرور جديدة للحساب {email}. سيتم تسجيل خروجك من كل الأجهزة الأخرى.', 'join.reset.submit': 'حفظ كلمة المرور الجديدة',
  'join.done': 'تم. يمكنك تسجيل الدخول الآن.', 'join.toLogin': 'إلى تسجيل الدخول', 'join.dead.title': 'هذا الرابط لم يعد صالحاً', 'join.dead.body': 'استُخدم من قبل أو انتهت مدته. اطلب رابطاً جديداً من مالك الشركة.',

  'password.new': 'كلمة المرور الجديدة', 'password.current': 'كلمة المرور الحالية', 'password.rule': '12 حرفاً على الأقل. عدة كلمات غير مألوفة معاً خيار جيد.',
  'password.short': 'استخدم 12 حرفاً على الأقل.', 'password.long': 'استخدم 128 حرفاً كحد أقصى.', 'password.common': 'كلمة المرور هذه شائعة جداً. اختر كلمة أصعب.',
  'password.simple': 'كلمة المرور هذه سهلة التخمين. تجنب تكرار حرف واحد أو تسلسلاً مثل 12345678.', 'password.email': 'لا تستخدم بريدك الإلكتروني في كلمة المرور.', 'password.wrong': 'كلمة المرور غير صحيحة.',

  'reauth.title': 'أكّد هويتك', 'reauth.body': 'هذا تغيير حساس. أدخل كلمة المرور أو رمزاً من تطبيق المصادقة.', 'reauth.label': 'كلمة المرور أو الرمز', 'reauth.needed': 'أكّد هويتك للمتابعة.', 'reauth.wrong': 'كلمة المرور أو الرمز غير صحيح.',

  'nav.areas': 'الأقسام', 'nav.sections': 'صفحات هذا القسم', 'nav.menu': 'القائمة', 'nav.account': 'حسابك', 'nav.signOut': 'تسجيل الخروج', 'nav.switch': 'تغيير الشركة', 'nav.home': 'الصفحة الرئيسية',
  'nav.search': 'ابحث عن صفحة', 'nav.search.empty': 'لا توجد صفحة مطابقة.',
  'area.home': 'الرئيسية', 'area.sell': 'المبيعات', 'area.stock': 'المخزون', 'area.money': 'المال', 'area.customers': 'العملاء', 'area.insights': 'التقارير', 'area.settings': 'الإعدادات',
  'group.you': 'أنت', 'group.company': 'الشركة', 'group.team': 'الفريق والأمان',
  'page.home': 'الرئيسية', 'page.profile': 'ملفي الشخصي', 'page.company': 'الشركة', 'page.users': 'المستخدمون والأدوار', 'page.activity': 'سجل النشاط', 'page.health': 'حالة النظام',

  'home.hello': 'مرحباً، {name}', 'home.setup': 'أكمل الإعداد', 'home.setup.company': 'بيانات الشركة', 'home.setup.company.body': 'الاسم والعنوان والرقم الضريبي والشعار، وتظهر على الفواتير والإيصالات.',
  'home.setup.team': 'فريقك', 'home.setup.team.body': 'أضف من سيستخدمون النظام واختر ما يُسمح لكل منهم به.', 'home.done': 'تم', 'home.todo': 'بانتظارك',
  'home.coming': 'ما القادم', 'home.coming.stock': 'المخزون والشراء: المنتجات والمواقع وأوامر الشراء وفواتير الموردين.', 'home.coming.sell': 'البيع ونقطة البيع: الطلبات والفواتير وحسابات العملاء والصندوق.',
  'home.coming.money': 'المحاسبة والرواتب: الدفاتر وضريبة القيمة المضافة والبنك والميزانيات والرواتب.',

  'company.title': 'الشركة', 'company.intro': 'تظهر هذه البيانات على الفواتير والإيصالات وكشوف الحساب.', 'company.identity': 'الاسم والشعار', 'company.name': 'اسم الشركة', 'company.nameAr': 'اسم الشركة بالعربية',
  'company.legalName': 'الاسم المسجّل', 'company.vatNumber': 'الرقم الضريبي', 'company.contact': 'التواصل', 'company.address': 'العنوان', 'company.addressAr': 'العنوان بالعربية',
  'company.region': 'البلد والوقت', 'company.country': 'البلد', 'company.timeZone': 'المنطقة الزمنية', 'company.timeZone.hint': 'تحدد اليوم الذي تُسجَّل فيه كل عملية بيع.', 'company.language': 'لغة الموظفين الجدد',
  'company.currency': 'العملة الأساسية', 'company.currency.hint': 'تُمسك دفاترك بالدولار الأميركي. ستتمكن من قبض المدفوعات بالدولار والليرة اللبنانية.',
  'company.logo': 'الشعار', 'company.logo.upload': 'رفع شعار', 'company.logo.replace': 'استبدال', 'company.logo.remove': 'إزالة', 'company.logo.hint': 'PNG أو JPG أو WebP، حتى 1 ميغابايت.',
  'company.logo.type': 'استخدم صورة PNG أو JPG أو WebP.', 'company.logo.size': 'الصورة أكبر من 1 ميغابايت.', 'company.logo.storage': 'تخزين الملفات غير معدّ، لذلك لم يُحفظ الشعار.',
  'company.readOnly': 'المالك وحده يمكنه تغيير هذه البيانات.', 'company.nameRequired': 'أدخل اسم الشركة.', 'company.timeZoneInvalid': 'اختر منطقة زمنية من القائمة.', 'company.countryInvalid': 'اختر بلداً من القائمة.', 'company.emailInvalid': 'أدخل بريداً إلكترونياً صحيحاً.',

  'users.title': 'المستخدمون والأدوار', 'users.intro': 'من يستخدم النظام في هذه الشركة، وما يُسمح لكل شخص به.', 'users.tab.people': 'الأشخاص', 'users.tab.roles': 'الأدوار',
  'users.add': 'إضافة شخص', 'users.add.submit': 'إضافة وإنشاء رابط', 'users.add.note': 'ستحصل على رابط ترسله إليه. يختار كلمة المرور بنفسه ولن تراها.', 'users.lastLogin': 'آخر دخول',
  'users.status.active': 'نشط', 'users.status.invited': 'بانتظار الانضمام', 'users.status.off': 'متوقف', 'users.you': 'أنت',
  'users.link.title': 'أرسل هذا الرابط إلى {name}', 'users.link.join': 'يعمل مرة واحدة ولمدة 3 أيام. أرسله بشكل خاص: من يملكه يمكنه الانضمام باسم هذا الشخص.', 'users.link.reset': 'يعمل مرة واحدة ولمدة 24 ساعة. أرسله بشكل خاص: من يملكه يمكنه تعيين كلمة مرور هذا الشخص.',
  'users.newLink': 'رابط انضمام جديد', 'users.reset': 'إعادة تعيين كلمة المرور', 'users.resetAll': 'إعادة تعيين كلمة المرور والدخول بخطوتين', 'users.turnOff': 'إيقاف', 'users.turnOn': 'تفعيل', 'users.actions': 'إجراءات {name}',
  'users.turnOff.confirm': 'إيقاف {name}؟ سيُسجَّل خروجه فوراً ولن يستطيع الدخول إلى هذه الشركة. يبقى عمله السابق محفوظاً.',
  'users.nameRequired': 'أدخل اسم الشخص.', 'users.emailInvalid': 'أدخل بريداً إلكترونياً صحيحاً.', 'users.emailTaken': 'هذا البريد مستخدم من شخص آخر في الشركة.', 'users.notFound': 'لم يُعثر على هذا الشخص.', 'users.roleInvalid': 'اختر دوراً من القائمة.',
  'users.self': 'لا يمكنك تغيير دورك أو إيقاف حسابك بنفسك.', 'users.ownerOnly': 'المالك وحده يمكنه القيام بذلك مع مالك آخر.', 'users.joined': 'انضم هذا الشخص بالفعل.', 'users.notJoined': 'لم ينضم هذا الشخص بعد. أنشئ رابط انضمام جديداً.', 'users.off': 'فعّل هذا الشخص أولاً.',
  'users.elsewhere': 'ينتمي هذا الشخص أيضاً إلى شركة أخرى، لذلك لا يمكنك إعادة تعيين دخوله. تواصل مع الدعم.',

  'roles.builtIn': 'جاهزة', 'roles.custom': 'أدوارك', 'roles.add': 'إضافة دور', 'roles.description': 'الوصف', 'roles.view': 'اطلاع', 'roles.manage': 'تعديل', 'roles.area': 'المجال', 'roles.permissions': 'ما يُسمح لهذا الدور به',
  'roles.nameRequired': 'أدخل اسماً للدور.', 'roles.nameTaken': 'يوجد دور آخر بهذا الاسم.', 'roles.notFound': 'لم يُعثر على هذا الدور.', 'roles.inUse': 'ما زال هناك من يحمل هذا الدور. أعطه دوراً آخر أولاً.', 'roles.delete.confirm': 'حذف الدور «{name}»؟', 'roles.empty': 'لا أدوار خاصة بك بعد. قد تكفيك الأدوار الجاهزة.',
  'roles.ownerNote': 'إضافة الأشخاص وتغيير الأدوار وإعادة فتح شهر مقفل وقواعد الموافقة تبقى دائماً للمالك.',
  'role.SUPER_ADMIN': 'المالك', 'role.SUPER_ADMIN.body': 'كل شيء، بما في ذلك الأشخاص والأدوار.', 'role.ADMIN': 'مدير النظام', 'role.ADMIN.body': 'كل شيء ما عدا الأشخاص وإعدادات الشركة وقواعد الموافقة.', 'role.MANAGER': 'مدير', 'role.MANAGER.body': 'العمل اليومي: الطلبات والمخزون والعملاء. يرى الدفاتر ولا يرى الرواتب.',
  'role.SUPPORT': 'دعم المبيعات', 'role.SUPPORT.body': 'الطلبات والمرتجعات والعملاء.', 'role.EDITOR': 'محرر المنتجات', 'role.EDITOR.body': 'المنتجات والفئات والصور.',

  'activity.title': 'سجل النشاط', 'activity.intro': 'من غيّر ماذا ومتى.', 'activity.who': 'من', 'activity.what': 'ماذا', 'activity.person': 'الشخص', 'activity.empty': 'لا شيء مسجل بعد.', 'activity.page': 'صفحة {page} من {pages}',
  'action.user.signed_in': 'سجّل الدخول', 'action.user.two_step_on': 'فعّل الدخول بخطوتين', 'action.user.backup_code_used': 'استخدم رمزاً احتياطياً', 'action.user.backup_codes_new': 'أنشأ رموزاً احتياطية جديدة', 'action.user.password_changed': 'غيّر كلمة المرور',
  'action.user.confirmed': 'أكّد هويته', 'action.user.created': 'أضاف شخصاً', 'action.user.updated': 'عدّل بيانات شخص', 'action.user.turned_off': 'أوقف شخصاً', 'action.user.turned_on': 'فعّل شخصاً', 'action.user.role_changed': 'غيّر دور شخص',
  'action.user.join_link': 'أنشأ رابط انضمام', 'action.user.reset_link': 'أنشأ رابط إعادة تعيين كلمة المرور', 'action.user.joined': 'انضم إلى الشركة', 'action.user.password_reset': 'عيّن كلمة مرور جديدة من رابط', 'action.user.profile_updated': 'عدّل ملفه الشخصي',
  'action.role.created': 'أضاف دوراً', 'action.role.updated': 'عدّل دوراً', 'action.role.deleted': 'حذف دوراً', 'action.company.updated': 'عدّل بيانات الشركة', 'action.company.logo_updated': 'غيّر الشعار', 'action.company.logo_removed': 'أزال الشعار',

  'profile.title': 'ملفي الشخصي', 'profile.details': 'بياناتك', 'profile.emailNote': 'تسجّل الدخول بهذا البريد.', 'profile.password': 'تغيير كلمة المرور', 'profile.password.note': 'سيتم تسجيل خروج أجهزتك الأخرى.', 'profile.password.done': 'تم تغيير كلمة المرور',
  'profile.backup': 'الرموز الاحتياطية', 'profile.backup.left': 'المتبقي: {count}. إنشاء رموز جديدة يوقف القديمة.', 'profile.backup.new': 'إنشاء رموز جديدة',

  'health.title': 'حالة النظام', 'health.intro': 'هل تعمل الأجزاء التي يحتاجها النظام الآن.', 'health.control': 'قاعدة بيانات الدخول', 'health.company': 'قاعدة بيانات هذه الشركة', 'health.files': 'تخزين الملفات', 'health.ok': 'يعمل', 'health.bad': 'لا يعمل', 'health.missing': 'غير معدّ', 'health.version': 'الإصدار', 'health.schema': 'تحديث قاعدة البيانات',

  'perm.orders': 'الطلبات', 'perm.draftOrders': 'مسودات الطلبات', 'perm.fulfillments': 'إرسال الطلبات', 'perm.returns': 'المرتجعات', 'perm.orderEdits': 'تعديلات الطلبات', 'perm.pos': 'البيع في نقطة البيع', 'perm.products': 'المنتجات', 'perm.collections': 'الفئات', 'perm.metafields': 'الحقول الخاصة', 'perm.media': 'الملفات والصور',
  'perm.inventory': 'المخزون', 'perm.transfers': 'التحويلات', 'perm.purchaseOrders': 'أوامر الشراء', 'perm.payables': 'فواتير الموردين ودفعاتهم', 'perm.receivables': 'فواتير العملاء وحساباتهم', 'perm.accounting': 'الدفاتر', 'perm.payroll': 'الرواتب', 'perm.staffTime': 'ساعات الموظفين والعمولات', 'perm.approvals': 'الموافقة على الطلبات',
  'perm.customers': 'العملاء', 'perm.priceLists': 'قوائم الأسعار', 'perm.customerSegments': 'شرائح العملاء', 'perm.customerTags': 'وسوم العملاء', 'perm.storeCredit': 'رصيد المتجر', 'perm.coupons': 'رموز الخصم', 'perm.giftCards': 'بطاقات الهدايا',
  'perm.dashboard': 'لوحة المعلومات', 'perm.analytics': 'التحليلات', 'perm.reports': 'التقارير', 'perm.activity': 'سجل النشاط', 'perm.shipping': 'مناطق التوصيل وأسعاره', 'perm.tax': 'الضريبة', 'perm.settings': 'إعدادات الشركة', 'perm.apiCredentials': 'مفاتيح API', 'perm.notices': 'إعلانات الفريق', 'perm.users': 'قائمة الموظفين',
  'perm.orders.refund': 'رد الأموال', 'perm.pos.discount': 'إعطاء خصم في نقطة البيع', 'perm.pos.approve': 'الموافقة في نقطة البيع برمز PIN', 'perm.pos.rates': 'تحديد سعر صرف الليرة',
}
