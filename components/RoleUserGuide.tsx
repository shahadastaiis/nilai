import React, { useState, useEffect, useMemo } from 'react';
import { User, Role } from '../types';
import {
  DEFAULT_SUPPORT_WA_PHONE,
  getPublicSupportContacts,
  isAnyAdmin,
  isExamOnlyAdmin,
  isFemaleScopedAdmin,
  resolveAdminWhatsAppNumber
} from '../services/dataService';

interface GuideStep {
  num: number;
  title: string;
  desc: string;
}

interface GuideChapter {
  id: string;
  indexLabel: string;
  title: string;
  shortTab: string;
  subtitle: string;
  steps: GuideStep[];
  tip?: string;
  renderMockup: () => React.ReactNode;
}

interface GuideFaq {
  q: string;
  a: string;
}

type GuideAudience = 'STUDENT' | 'LECTURER' | 'ADMIN' | 'EXAM_ADMIN';

const LECTURER_GUIDE_PDF_URL = './dalil-al-mudarris.pdf?v=20261217';

const PinBadge: React.FC<{ n: number }> = ({ n }) => (
  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#064E3B] text-white text-[10px] font-extrabold tabular-nums shrink-0 shadow-2xs">
    {n}
  </span>
);

const MockupShell: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="bg-slate-100/90 rounded-2xl border border-slate-200/90 p-2.5 sm:p-3.5 select-none pointer-events-none">
    <div className="bg-white rounded-xl border border-slate-200/80 shadow-2xs overflow-hidden">
      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200/70 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="w-2 h-2 rounded-full bg-slate-300" />
          <span className="w-2 h-2 rounded-full bg-slate-300" />
          <span className="w-2 h-2 rounded-full bg-slate-300" />
        </div>
        <span className="text-[10px] sm:text-[11px] font-extrabold text-slate-500 truncate">{title}</span>
        <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded shrink-0">مثال الواجهة</span>
      </div>
      <div className="p-3 sm:p-4 bg-[#F8FAFC] space-y-2.5">{children}</div>
    </div>
  </div>
);

export const RoleUserGuide: React.FC<{ user: User }> = ({ user }) => {
  const audience: GuideAudience = useMemo(() => {
    if (isExamOnlyAdmin(user)) return 'EXAM_ADMIN';
    if (isAnyAdmin(user)) return 'ADMIN';
    if (user.role === Role.LECTURER) return 'LECTURER';
    return 'STUDENT';
  }, [user]);

  const [selectedChapter, setSelectedChapter] = useState<string>('ALL');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [supportPhones, setSupportPhones] = useState({
    adminPutraPhone: DEFAULT_SUPPORT_WA_PHONE,
    adminPutriPhone: DEFAULT_SUPPORT_WA_PHONE
  });

  useEffect(() => {
    setSelectedChapter('ALL');
    setOpenFaqIndex(0);
  }, [audience]);

  useEffect(() => {
    let active = true;
    getPublicSupportContacts().then((p) => {
      if (active) setSupportPhones(p);
    });
    return () => {
      active = false;
    };
  }, []);

  const chapters: GuideChapter[] = useMemo(() => {
    if (audience === 'STUDENT') {
      return [
        {
          id: 'stu-login',
          indexLabel: '01',
          shortTab: 'الدخول وكلمة المرور',
          title: 'تسجيل الدخول وتأمين الحساب',
          subtitle: 'طريقة الدخول الأولى وتغيير كلمة المرور أو استعادتها عند النسيان',
          steps: [
            { num: 1, title: 'أدخل الرقم الأكاديمي وكلمة المرور', desc: 'استخدم رقمك الأكاديمي للدخول من شاشة البوابة الرسمية.' },
            { num: 2, title: 'تعيين كلمة مرور جديدة عند الدخول الأول', desc: 'اكتب كلمة مرور من 8 خانات فأكثر تجمع بين الحروف والأرقام، ولا تطابق رقمك الأكاديمي.' },
            { num: 3, title: 'نسيت كلمة المرور؟', desc: 'اضغط «نسيت كلمة المرور؟» في شاشة الدخول لمراسلة إدارة البنين أو البنات عبر واتساب.' }
          ],
          tip: 'يمكنك تغيير كلمة المرور في أي وقت من أيقونة القفل في الشريط العلوي.',
          renderMockup: () => (
            <MockupShell title="شاشة تسجيل الدخول">
              <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2.5 max-w-sm mx-auto">
                <div className="text-right">
                  <div className="text-xs font-extrabold text-slate-900">تسجيل الدخول</div>
                  <div className="text-[10px] text-slate-400">أدخل الرقم الأكاديمي وكلمة المرور</div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-slate-600">الرقم الأكاديمي</span>
                    <PinBadge n={1} />
                  </div>
                  <div className="h-8 bg-slate-50 border border-slate-200 rounded-lg px-2.5 flex items-center justify-end font-mono text-[11px] font-bold text-slate-700" dir="ltr">
                    20240105
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-slate-600">كلمة المرور</span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-[#064E3B]">
                      <span>نسيت كلمة المرور؟</span>
                      <PinBadge n={3} />
                    </span>
                  </div>
                  <div className="h-8 bg-slate-50 border border-slate-200 rounded-lg px-2.5 flex items-center justify-end font-mono text-[11px] text-slate-500" dir="ltr">
                    ••••••••
                  </div>
                </div>
                <div className="h-8 rounded-lg bg-[#064E3B] text-white text-[11px] font-extrabold flex items-center justify-center">
                  دخول
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[10px] text-amber-800 bg-amber-50/70 px-2.5 py-1.5 rounded-lg border border-amber-200/70">
                  <span className="font-bold">الدخول الأول: 8 خانات (حروف + أرقام)</span>
                  <PinBadge n={2} />
                </div>
              </div>
            </MockupShell>
          )
        },
        {
          id: 'stu-grades',
          indexLabel: '02',
          shortTab: 'كشف الدرجات',
          title: 'استعراض كشف الدرجات الفصلية',
          subtitle: 'اختيار العام الدراسي وقراءة درجات الفصل الأول والثاني والمعدل',
          steps: [
            { num: 1, title: 'اختيار العام الدراسي والتحديث', desc: 'اختر العام الدراسي من القائمة العليا واضغط أيقونة التحديث عند نشر درجات جديدة.' },
            { num: 2, title: 'ملخص الأداء والمعدل العام', desc: 'البطاقات الأربع تعرض عدد مقرراتك، المعتمدة منها، معدلك العام، وعدد مواد التكميلي.' },
            { num: 3, title: 'تفاصيل كل مقرر', desc: 'تظهر درجة الفصل الأول والثاني والمعدل النهائي. الدرجة الأقل من 60 تظهر باللون الأحمر.' }
          ],
          renderMockup: () => (
            <MockupShell title="بوابة الطالب · كشف الدرجات">
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold text-slate-900 truncate">أحمد بن عبد الله</div>
                  <div className="text-[9px] text-slate-400 font-bold tabular-nums">الرقم: 20240105</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <PinBadge n={1} />
                  <span className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-[10px] font-extrabold text-[#064E3B] tabular-nums">1446/1447 هـ</span>
                  <span className="w-6 h-6 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-500 text-[10px]">↻</span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <div className="bg-white rounded-xl border border-slate-200 p-2 flex items-center justify-between">
                  <div>
                    <div className="text-[9px] font-bold text-slate-400">المقررات</div>
                    <div className="text-xs font-extrabold text-slate-900 tabular-nums">10</div>
                  </div>
                  <PinBadge n={2} />
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-2">
                  <div className="text-[9px] font-bold text-slate-400">المعتمدة</div>
                  <div className="text-xs font-extrabold text-emerald-700 tabular-nums">10 / 10</div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-2">
                  <div className="text-[9px] font-bold text-slate-400">المعدل العام</div>
                  <div className="text-xs font-extrabold text-slate-900 tabular-nums">86.5</div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-2">
                  <div className="text-[9px] font-bold text-slate-400">التكميلي</div>
                  <div className="text-xs font-extrabold text-red-600 tabular-nums">1</div>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
                <div className="p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-extrabold text-slate-900 truncate">النحو الواضح</div>
                      <div className="text-[9px] text-slate-400 truncate">أ. محمود سالم</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <PinBadge n={3} />
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-extrabold tabular-nums">90.0</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="bg-slate-50 rounded-lg px-2 py-1 flex items-center justify-between text-[10px]">
                      <span className="text-slate-500 font-bold">الفصل الأول</span>
                      <span className="font-extrabold text-slate-800 tabular-nums">88</span>
                    </div>
                    <div className="bg-slate-50 rounded-lg px-2 py-1 flex items-center justify-between text-[10px]">
                      <span className="text-slate-500 font-bold">الفصل الثاني</span>
                      <span className="font-extrabold text-slate-800 tabular-nums">92</span>
                    </div>
                  </div>
                </div>
              </div>
            </MockupShell>
          )
        },
        {
          id: 'stu-pdf',
          indexLabel: '03',
          shortTab: 'تحميل PDF',
          title: 'تحميل كشف الدرجات الرسمي (PDF)',
          subtitle: 'طباعة أو حفظ كشف الفصل الأول أو الثاني أو السنة الدراسية الكاملة',
          steps: [
            { num: 1, title: 'اضغط أيقونة التحميل الخضراء', desc: 'تتفعّل الأيقونة تلقائياً بمجرد نشر و اعتماد درجة واحدة على الأقل.' },
            { num: 2, title: 'اختر نطاق الكشف المطلوب', desc: 'اختر: الفصل الأول فقط، أو الفصل الثاني فقط، أو السنة الكاملة (شامل الفصلين).' },
            { num: 3, title: 'حفظ الملف على جهازك', desc: 'يُنشئ الخادم ملف PDF رسمياً جاهزاً للطباعة أو المشاركة.' }
          ],
          renderMockup: () => (
            <MockupShell title="قائمة تحميل كشف الدرجات">
              <div className="flex items-center justify-between gap-2">
                <div className="bg-white p-1 rounded-xl border border-slate-200 flex gap-1 text-[10px] font-extrabold">
                  <span className="bg-[#064E3B] text-white px-2.5 py-1 rounded-lg">كشف الدرجات</span>
                  <span className="text-slate-500 px-2.5 py-1">التكميلي</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <PinBadge n={1} />
                  <div className="w-8 h-8 rounded-xl bg-[#064E3B] text-white flex items-center justify-center">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                  </div>
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-2 space-y-1.5 max-w-xs mr-auto">
                <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100">
                  <span className="text-[10px] font-extrabold text-slate-700">اختر نوع الكشف</span>
                  <PinBadge n={2} />
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 flex items-center justify-between text-[10px]">
                  <span className="font-bold text-slate-800">1 · الفصل الدراسي الأول</span>
                  <span className="text-slate-400">PDF</span>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 flex items-center justify-between text-[10px]">
                  <span className="font-bold text-slate-800">2 · الفصل الدراسي الثاني</span>
                  <span className="text-slate-400">PDF</span>
                </div>
                <div className="px-2.5 py-1.5 rounded-lg bg-[#064E3B] text-white flex items-center justify-between text-[10px]">
                  <span className="font-extrabold">1+2 · السنة الدراسية الكاملة</span>
                  <PinBadge n={3} />
                </div>
              </div>
            </MockupShell>
          )
        },
        {
          id: 'stu-remidi',
          indexLabel: '04',
          shortTab: 'التكميلي',
          title: 'متابعة الاختبارات التكميلية (التكميلي)',
          subtitle: 'معرفة المقررات المسجلة في التكميلي وحالة النتيجة النهائية',
          steps: [
            { num: 1, title: 'افتح تبويب «التكميلي»', desc: 'يظهر الرقم الأحمر بجانب التبويب إذا وُجدت مقررات مؤهلة للتكميلي.' },
            { num: 2, title: 'تحقق من شريط الحالة', desc: '«قيد الرصد والمراجعة» تعني أن النتيجة لم تُنشر بعد؛ وعند النشر تصبح النتيجة ظاهرة.' },
            { num: 3, title: 'قاعدة الدرجة المعتمدة', desc: 'تظهر الدرجة السابقة مقارنة بدرجة التكميلي. الحد الأقصى المعتمد عند النجاح هو 60.' }
          ],
          renderMockup: () => (
            <MockupShell title="تبويب الاختبار التكميلي">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold text-emerald-950 truncate">تم اعتماد ونشر نتائج التكميلي</div>
                  <div className="text-[9px] text-emerald-800 truncate">الحد الأقصى للدرجة المعتمدة عند النجاح هو 60</div>
                </div>
                <PinBadge n={2} />
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-extrabold text-slate-900">الفقه الشافعي (1)</div>
                    <div className="text-[9px] text-slate-400">الفصل الثاني</div>
                  </div>
                  <PinBadge n={1} />
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[10px]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-400 font-bold">السابقة:</span>
                    <span className="px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 font-extrabold tabular-nums">52</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-400 font-bold">التكميلي:</span>
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-extrabold tabular-nums">60 (ناجح)</span>
                    <PinBadge n={3} />
                  </div>
                </div>
              </div>
            </MockupShell>
          )
        }
      ];
    }

    if (audience === 'LECTURER') {
      return [];
    }

    if (audience === 'EXAM_ADMIN') {
      return [
        {
          id: 'exa-periods',
          indexLabel: '01',
          shortTab: 'الفترات والمتابعة',
          title: 'فتح فترات الأسئلة ومتابعة الإنجاز',
          subtitle: 'التحكم بمواعيد رفع الأسئلة ومراقبة حالة كل فصل ومقرر',
          steps: [
            { num: 1, title: 'تحديد الفترة الاختبارية والعام', desc: 'اختر العام الدراسي ثم حدد الاختبار: نهائي ف1 أو نهائي ف2 أو التكميلي.' },
            { num: 2, title: 'فتح أو إغلاق الرفع للمدرسين', desc: 'فعّل زر استقبال الأسئلة عند بدء الإعداد، وأغلقه عند انتهاء المهلة.' },
            { num: 3, title: 'تصفية الفصول والحالات', desc: 'ابحث باسم المقرر أو المدرس أو صفِّ حسب الحالة؛ ولا تظهر مسودات المدرسين في لوحة اللجنة إلا بعد ضغط المدرس على «إرسال النهائي».' }
          ],
          renderMockup: () => (
            <MockupShell title="لوحة إدارة الأسئلة · الفترات">
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 text-[10px] font-extrabold">
                  <span className="bg-[#064E3B] text-white px-2.5 py-1 rounded-lg">نهائي ف1</span>
                  <span className="bg-slate-100 text-slate-600 px-2 py-1 rounded-lg">نهائي ف2</span>
                  <span className="bg-slate-100 text-slate-600 px-2 py-1 rounded-lg">تكميلي ف1</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <PinBadge n={1} />
                  <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-1 rounded-lg text-[10px] font-extrabold">الرفع: مفتوح</span>
                  <PinBadge n={2} />
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 text-[10px]">
                <div className="p-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-slate-900">التفسير · السنة الأولى</div>
                    <div className="text-[9px] text-slate-400">د. عبد الكريم</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <PinBadge n={3} />
                    <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded font-extrabold">مرسل للمراجعة</span>
                  </div>
                </div>
                <div className="p-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-slate-900">الإنشاء · التمهيدية</div>
                    <div className="text-[9px] text-slate-400">مجموعة المدرسين</div>
                  </div>
                  <span className="bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded font-extrabold">معتمد نهائياً</span>
                </div>
              </div>
            </MockupShell>
          )
        },
        {
          id: 'exa-review',
          indexLabel: '02',
          shortTab: 'المراجعة والاعتماد',
          title: 'مراجعة النماذج وطلب التعديل عبر واتساب',
          subtitle: 'معاينة الأسئلة وإعادتها للمدرس أو تعديلها مباشرة ثم اعتمادها',
          steps: [
            { num: 1, title: 'معاينة أو تعديل أو استيراد Word', desc: 'افتح ورقة الاختبار للتأكد من تنسيق A4، ويمكنك التعديل المباشر أو رفع ملف Word عند الحاجة.' },
            { num: 2, title: 'طلب مراجعة وتعديل (واتساب)', desc: 'إذا احتاجت الورقة لتصحيح، اكتب ملاحظة المراجعة واضغط زر الإرسال لإبلاغ المدرس عبر واتساب.' },
            { num: 3, title: 'الاعتماد النهائي أو فتح القفل', desc: 'بعد التأكد اضغط «اعتماد نهائي» (أو اعتمد الكل دفعة واحدة). وعند طلب المدرس فتح التعديل يمكنك الموافقة أو الرفض.' }
          ],
          renderMockup: () => (
            <MockupShell title="مراجعة نموذج الاختبار">
              <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-extrabold text-slate-900">العقيدة الطحاوية · السنة الثالثة</span>
                  <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded text-[9px] font-extrabold">مرسل للمراجعة</span>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[10px] font-extrabold">
                  <span className="bg-slate-100 text-slate-800 px-2.5 py-1 rounded-lg inline-flex items-center gap-1">
                    <PinBadge n={1} /> معاينة / تعديل
                  </span>
                  <span className="bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-lg inline-flex items-center gap-1">
                    <PinBadge n={2} /> طلب تعديل (واتساب)
                  </span>
                  <span className="bg-[#064E3B] text-white px-2.5 py-1 rounded-lg inline-flex items-center gap-1">
                    <PinBadge n={3} /> اعتماد نهائي
                  </span>
                </div>
              </div>
            </MockupShell>
          )
        },
        {
          id: 'exa-print',
          indexLabel: '03',
          shortTab: 'الطباعة والأظرف',
          title: 'الطباعة الفردية والمجمعة وتغليف الأظرف',
          subtitle: 'طباعة أوراق الاختبار بحجم A4 وتتبع الأوراق المطبوعة للأظرف',
          steps: [
            { num: 1, title: 'الطباعة المجمعة حسب الفصل والحالة', desc: 'اختر الفصل والفئة (المعتمدة نهائياً أو غير المطبوعة للأظرف) لطباعة جميع الأوراق بملف واحد.' },
            { num: 2, title: 'تمييز حالة الطباعة في المظروف', desc: 'بعد الطباعة علّم النماذج بـ «تمت الطباعة للمظروف» لمنع تكرار الطباعة أو نسيان مادة.' }
          ],
          renderMockup: () => (
            <MockupShell title="الطباعة المجمعة وتجهيز الأظرف">
              <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2.5">
                <div className="grid grid-cols-2 gap-2 text-[10px]">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-bold text-slate-700">الفصل: جميع الفصول</div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-bold text-slate-700">المعتمدة غير المطبوعة</div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <PinBadge n={1} />
                    <span className="bg-[#064E3B] text-white px-3 py-1.5 rounded-lg text-[10px] font-extrabold">طباعة مجمعة (A4)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-1 rounded-lg text-[10px] font-extrabold">تمت الطباعة للمظروف ✓</span>
                    <PinBadge n={2} />
                  </div>
                </div>
              </div>
            </MockupShell>
          )
        }
      ];
    }

    // ADMIN & ADMIN_PUTRI
    return [
      {
        id: 'adm-master',
        indexLabel: '01',
        shortTab: 'البيانات وكلمة المرور',
        title: 'البيانات الأساسية وإعادة تعيين كلمة المرور',
        subtitle: 'استيراد الطلاب والمدرسين والمقررات ومساعدة من نسي كلمة المرور',
        steps: [
          { num: 1, title: 'استيراد عبر نماذج Excel', desc: 'من «الطلاب» أو «المدرسون» أو «المقررات» نزّل ملف النموذج ثم ارفعه لتعبئة السجلات بسرعة.' },
          { num: 2, title: 'إعادة تعيين كلمة مرور منسيّة', desc: 'اضغط أيقونة التعديل بجانب الطالب أو المدرس، ثم اضغط «تعيين كلمة مؤقتة تلقائياً» واحفظ وأرسلها له.' },
          { num: 3, title: 'إلزام التغيير الأمني', desc: 'بمجرد دخول المستخدم بالكلمة المؤقتة سيُلزمه النظام بكتابة كلمة مرور جديدة خاصة به.' }
        ],
        tip: isFemaleScopedAdmin(user)
          ? 'صلاحية إدارة قسم البنات تعرض فصول وطالبات قسم البنات وتسمح بإعادة تعيين كلمات مرور الطالبات.'
          : undefined,
        renderMockup: () => (
          <MockupShell title="سجل المستخدمين · إعادة تعيين كلمة المرور">
            <div className="bg-white rounded-xl border border-slate-200 p-2.5 flex items-center justify-between gap-2 text-[10px]">
              <div>
                <div className="font-extrabold text-slate-900">20240105 · عمر بن خطاب</div>
                <div className="text-slate-400">طالب · نشط</div>
              </div>
              <div className="flex items-center gap-1.5">
                <PinBadge n={1} />
                <span className="bg-slate-100 text-slate-700 px-2 py-1 rounded-lg font-extrabold">تعديل ✎</span>
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold text-slate-700">إعادة تعيين كلمة المرور</span>
                <div className="flex items-center gap-1">
                  <span className="bg-emerald-50 text-[#064E3B] border border-emerald-200 px-2 py-0.5 rounded text-[9px] font-extrabold">تعيين كلمة مؤقتة تلقائياً</span>
                  <PinBadge n={2} />
                </div>
              </div>
              <div className="h-7 bg-slate-50 border border-slate-200 rounded-lg px-2.5 flex items-center justify-between text-[10px]">
                <span className="font-mono font-bold text-slate-800" dir="ltr">Stai20240105</span>
                <span className="text-emerald-700 font-bold inline-flex items-center gap-1"><PinBadge n={3} /> يُلزم بالتغيير عند الدخول</span>
              </div>
            </div>
          </MockupShell>
        )
      },
      {
        id: 'adm-classes',
        indexLabel: '02',
        shortTab: 'الفصول والمجموعات',
        title: 'الفصول وتغيير مدرس ف2 ومجموعات التدريس',
        subtitle: 'تسكين الطلاب وإسناد المقررات وتوزيع الحلقات المشتركة',
        steps: [
          { num: 1, title: 'إنشاء الفصول وتوزيع الطلاب والمقررات', desc: 'من قسم «الفصول» فعّل الشعب، ثم أضف الطلاب والمقررات المسندة للمدرسين.' },
          { num: 2, title: 'استبدال المدرس في الفصل الثاني فقط', desc: 'عند تعديل أي مقرر يمكنك تعيين «مدرس الفصل الثاني (اختياري)» مع بقاء درجات ومدرس الفصل الأول محفوظة.' },
          { num: 3, title: 'مجموعات التدريس للمقرر المشترك', desc: 'من تبويب «مجموعات التدريس» قسّم طلاب المقرر (مثل الإنشاء) على عدة مدرسين حتى ولو من عدة فصول.' }
        ],
        renderMockup: () => (
          <MockupShell title="إدارة الفصول ومجموعات التدريس">
            <div className="bg-white rounded-xl border border-slate-200 p-2 flex items-center justify-between gap-2">
              <div className="flex gap-1 bg-slate-100 p-1 rounded-lg text-[10px] font-extrabold">
                <span className="bg-[#064E3B] text-white px-2.5 py-1 rounded">إدارة الفصول</span>
                <span className="text-slate-600 px-2.5 py-1">مجموعات التدريس</span>
              </div>
              <PinBadge n={1} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px]">
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-900">تغيير مدرس الفصل الثاني</span>
                  <PinBadge n={2} />
                </div>
                <div className="bg-slate-50 rounded-lg px-2 py-1 text-slate-600 font-bold">ف1: أ. صالح</div>
                <div className="bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 text-amber-900 font-bold">ف2 (اختياري): أ. خالد</div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-900">توزيع الحلقات (الإنشاء)</span>
                  <PinBadge n={3} />
                </div>
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg px-2 py-1 text-[#064E3B] font-bold">حلقة أ. أحمد: 6 طلاب (ت1+ت2)</div>
                <div className="bg-slate-50 rounded-lg px-2 py-1 text-slate-600 font-bold">حلقة أ. زيد: 6 طلاب</div>
              </div>
            </div>
          </MockupShell>
        )
      },
      {
        id: 'adm-grades',
        indexLabel: '03',
        shortTab: 'الدرجات والتكميلي والتقارير',
        title: 'فترات الرصد وطلبات التعديل والتكميلي والنشر',
        subtitle: 'فتح الفصول ومتابعة الرصد واعتماد التكميلي وإصدار السجلات',
        steps: [
          { num: 1, title: 'فتح رصد الفصل الأول والثاني', desc: 'من «الإعدادات» افتح فترة الرصد وراقب نسبة اكتمال إدخال جميع المقررات في كل فصل.' },
          { num: 2, title: 'معالجة طلبات التعديل ونشر الدرجات', desc: 'وافق أو ارفض طلبات فتح التعديل الواردة من المدرسين، ثم انشر الدرجات ليراها الطلاب.' },
          { num: 3, title: 'إدارة التكميلي والتقارير والسجل التراكمي', desc: 'في «التكميلي» اعتمد المستحقين وافتح الرصد ثم انشره؛ ومن «التقارير» و«السجل التراكمي» صدّر Excel وPDF.' }
        ],
        renderMockup: () => (
          <MockupShell title="الإعدادات · الرصد والنشر والتكميلي">
            <div className="grid grid-cols-2 gap-2 text-[10px]">
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 flex items-center justify-between">
                <div>
                  <div className="font-extrabold text-slate-900">الفصل الأول</div>
                  <div className="text-[9px] text-emerald-700 font-bold">مفتوح للرصد</div>
                </div>
                <PinBadge n={1} />
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 flex items-center justify-between">
                <div>
                  <div className="font-extrabold text-slate-900">نشر النتائج</div>
                  <div className="text-[9px] text-slate-500 font-bold">نشر للطلاب</div>
                </div>
                <PinBadge n={2} />
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-2.5 flex items-center justify-between gap-2 text-[10px]">
              <div>
                <div className="font-extrabold text-slate-900">طلب تعديل: النحو · الفصل الأول</div>
                <div className="text-[9px] text-slate-400">مقدم من د. محمد</div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <span className="bg-[#064E3B] text-white px-2 py-1 rounded-lg font-extrabold">موافقة</span>
                <span className="bg-red-50 text-red-700 px-2 py-1 rounded-lg font-extrabold">رفض</span>
                <PinBadge n={3} />
              </div>
            </div>
          </MockupShell>
        )
      },
      {
        id: 'adm-wa-exam',
        indexLabel: '04',
        shortTab: 'الواتساب والأسئلة',
        title: 'إعداد أرقام الواتساب ومتابعة أسئلة الاختبارات',
        subtitle: 'ربط أرقام مسؤولي البنين والبنات وتدقيق أوراق الاختبارات',
        steps: [
          { num: 1, title: 'إعداد أرقام الواتساب الأربعة', desc: 'من «أرقام الواتساب» أدخل أرقام مسؤولي الدرجات والأسئلة لقسمي البنين والبنات بالصيغة الدولية.' },
          { num: 2, title: 'توجيه طلبات نسيان كلمة المرور والتعديل', desc: 'تُستخدم أرقام الإدارة مباشرة في نافذة «نسيت كلمة المرور؟» وفي إشعارات المدرسين.' },
          { num: 3, title: 'مراجعة وطباعة أسئلة الاختبارات', desc: 'من قسم «الأسئلة» تابع رفع النماذج واعتمدها واطبعها فردياً أو مجمعاً بحجم A4.' }
        ],
        renderMockup: () => (
          <MockupShell title="أرقام الواتساب والتوجيه التلقائي">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px]">
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-900">مسؤول الدرجات · البنين</span>
                  <PinBadge n={1} />
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1 font-mono text-left text-slate-700 tabular-nums" dir="ltr">6281234567890</div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-900">مسؤولة الدرجات · البنات</span>
                  <PinBadge n={2} />
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1 font-mono text-left text-slate-700 tabular-nums" dir="ltr">6289876543210</div>
              </div>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-2 flex items-center justify-between text-[10px]">
              <span className="font-bold text-[#064E3B]">طباعة ومراجعة أوراق الاختبارات A4 من تبويب «الأسئلة»</span>
              <PinBadge n={3} />
            </div>
          </MockupShell>
        )
      }
    ];
  }, [audience, user]);

  const faqs: GuideFaq[] = useMemo(() => {
    if (audience === 'STUDENT') {
      return [
        { q: 'لماذا تظهر لبعض المواد علامة (—) أو عبارة «قيد الرصد»؟', a: 'يعني ذلك أن المدرس لم ينتهِ من رصد الدرجة أو أن الإدارة لم تنشر النتائج رسمياً بعد.' },
        { q: 'نسيت كلمة المرور ولا أستطيع الدخول، ماذا أفعل؟', a: 'اضغط «نسيت كلمة المرور؟» أسفل صفحة تسجيل الدخول، واختر قسمك (البنين أو البنات) لمراسلة الإدارة عبر واتساب وإعطائك كلمة مرور مؤقتة.' },
        { q: 'لماذا زر تحميل كشف الدرجات (PDF) غير مفعّل؟', a: 'يتفعّل زر التحميل فور اعتماد ونشر درجة مقرر واحد على الأقل للعام الدراسي المختار.' },
        { q: 'نجحت في التكميلي بدرجة 85، لماذا كُتبت الدرجة 60؟', a: 'بحسب لائحة الجامعة، الحد الأقصى للدرجة المعتمدة عند اجتياز الاختبار التكميلي هو 60 درجة.' }
      ];
    }
    if (audience === 'LECTURER') {
      return [];
    }
    if (audience === 'EXAM_ADMIN') {
      return [
        { q: 'المدرس أرسل الأسئلة نهائياً ثم احتاج لتعديلها، كيف نفتحها له؟', a: 'يمكن للمدرس الضغط على طلب فتح التعديل من محرر الأسئلة، وستظهر لك بطاقة الطلب في الأعلى للموافقة عليه أو رفضه.' },
        { q: 'كيف أتأكد أن جميع المواد تم طبعها في الأظرف؟', a: 'استخدم فلتر «المعتمدة غير المطبوعة» في لوحة الطباعة المجمعة، وعلّم كل ورقة بخيار «تمت الطباعة للمظروف» فور الانتهاء منها.' },
        { q: 'هل تظهر أسئلة قسم البنات في لوحة قسم البنين؟', a: 'لا، نظام الصلاحيات يفصل تماماً بين فصول البنين والبنات بحيث يرى كل مسؤول فصول قسمه فقط.' }
      ];
    }
    return [
      { q: 'كيف أساعد طالباً أو مدرساً نسي كلمة مروره؟', a: 'من قائمة الطلاب أو المدرسين اضغط أيقونة التعديل بجانب اسمه، واضغط «تعيين كلمة مؤقتة تلقائياً» ثم احفظ وأرسل له الكلمة عبر واتساب.' },
      { q: 'ما الفرق بين تغيير مدرس ف2 وبين مجموعات التدريس؟', a: 'استخدم «مدرس الفصل الثاني (اختياري)» إذا تغيّر المدرس في منتصف السنة لفصل كامل؛ واستخدم «مجموعات التدريس» إذا قُسّم طلاب مقرر واحد على عدة مدرسين في الوقت نفسه.' },
      { q: 'هل يحتاج استيراد ملفات Excel لصيغة معينة؟', a: 'نعم، الأفضل دائماً تحميل «نموذج» من داخل كل صفحة وتعبئة الأعمدة نفسها ثم رفعه لضمان مطابقة الأسماء والأرقام.' }
    ];
  }, [audience]);

  const roleHeading = useMemo(() => {
    switch (audience) {
      case 'STUDENT':
        return { title: 'دليل استخدام الطالب', desc: 'شرح موجز بالصور التوضيحية لمتابعة الدرجات وتحميل الكشوف والتكميلي' };
      case 'LECTURER':
        return { title: 'دليل المدرس المصوّر', desc: 'الدليل الرسمي المصوّر خطوة بخطوة للدخول وإعداد الأسئلة ورصد الدرجات (16 صفحة).' };
      case 'EXAM_ADMIN':
        return { title: 'دليل إدارة الأسئلة والاختبارات', desc: 'شرح موجز لإدارة فترات الاختبارات ومراجعة النماذج والطباعة المجمعة' };
      default:
        return { title: 'دليل الإدارة الأكاديمية', desc: 'شرح موجز لإدارة البيانات والفصول والمجموعات ورصد الدرجات والواتساب' };
    }
  }, [audience]);

  const visibleChapters = useMemo(() => {
    if (selectedChapter === 'ALL') return chapters;
    return chapters.filter(c => c.id === selectedChapter);
  }, [chapters, selectedChapter]);

  const whatsappHelpUrl = useMemo(() => {
    if (audience === 'ADMIN' || audience === 'EXAM_ADMIN') return '';
    const isFemale = user.gender === 'FEMALE';
    const configured = resolveAdminWhatsAppNumber('GRADE', isFemale ? 'FEMALE' : 'MALE');
    const fallback = isFemale ? supportPhones.adminPutriPhone : supportPhones.adminPutraPhone;
    const phone = configured || fallback || DEFAULT_SUPPORT_WA_PHONE;
    const roleText = audience === 'LECTURER' ? 'عضو هيئة التدريس' : 'طالب / طالبة';
    const msg = `السلام عليكم ورحمة الله وبركاته\nإلى المكرم مسؤول الشؤون الأكاديمية،\n\nالاسم: ${user.name} (${user.id})\nالصفة: ${roleText}\nأرجو المساعدة بخصوص استخدام نظام الامتحانات والدرجات.\n\nوجزاكم الله خيراً.`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
  }, [audience, user, supportPhones]);

  if (audience === 'LECTURER') {
    return (
      <div className="space-y-4 pb-6" dir="rtl">
        {/* PDF Header & Actions */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 text-[#064E3B] flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
              </svg>
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900 leading-snug">{roleHeading.title}</h3>
              <p className="text-xs text-slate-500 font-medium mt-0.5 leading-relaxed">{roleHeading.desc}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={LECTURER_GUIDE_PDF_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#064E3B] hover:bg-[#053e2f] text-white font-extrabold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 shadow-2xs"
            >
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
              </svg>
              <span>فتح في نافذة جديدة</span>
            </a>
            <a
              href={LECTURER_GUIDE_PDF_URL}
              download="دليل_المدرس_المصور.pdf"
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span>تحميل الدليل (PDF)</span>
            </a>
          </div>
        </div>

        {/* Desktop & Tablet Embedded PDF Viewer */}
        <div className="hidden md:block bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
          <iframe
            src={`${LECTURER_GUIDE_PDF_URL}#view=FitH`}
            title="دليل المدرس المصوّر"
            className="w-full h-[78vh] min-h-[620px] border-0 bg-slate-100"
          />
        </div>

        {/* Mobile PDF Reader Card */}
        <div className="md:hidden bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 text-[#064E3B] flex items-center justify-center mx-auto">
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
            </svg>
          </div>
          <div className="space-y-1">
            <h4 className="text-sm font-extrabold text-slate-900">عرض دليل المدرس المصوّر (PDF)</h4>
            <p className="text-xs text-slate-500 leading-relaxed">
              لأفضل قراءة وتصفح واضح لجميع الصفحات والصور التوضيحية على الجوال، افتح ملف الدليل أو قم بتحميله مباشرة.
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            <a
              href={LECTURER_GUIDE_PDF_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-[#064E3B] hover:bg-[#053e2f] text-white font-extrabold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shadow-2xs"
            >
              <span>فتح وقراءة الدليل المصوّر (PDF)</span>
            </a>
            <a
              href={LECTURER_GUIDE_PDF_URL}
              download="دليل_المدرس_المصور.pdf"
              className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold text-xs transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <span>تحميل الدليل (PDF)</span>
            </a>
          </div>
        </div>

        {/* Direct Admin Support CTA for Lecturers */}
        {whatsappHelpUrl && (
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h4 className="text-xs sm:text-sm font-extrabold text-slate-900">هل تحتاج إلى مساعدة إضافية؟</h4>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                إذا واجهت أي مشكلة في البيانات أو كلمة المرور يمكنك التواصل مباشرة مع الإدارة الأكاديمية.
              </p>
            </div>
            <a
              href={whatsappHelpUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#20ba59] text-white font-extrabold text-xs transition-colors flex items-center justify-center gap-2 shrink-0 whitespace-nowrap shadow-2xs"
            >
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
              </svg>
              <span>تواصل مع الإدارة عبر واتساب</span>
            </a>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-6" dir="rtl">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 text-[#064E3B] flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
              </svg>
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900 leading-snug">{roleHeading.title}</h3>
              <p className="text-xs text-slate-500 font-medium mt-0.5 leading-relaxed">{roleHeading.desc}</p>
            </div>
          </div>

          <div className="text-[11px] font-bold text-slate-400 shrink-0 tabular-nums">
            {chapters.length} محاور أساسية · {faqs.length} أسئلة شائعة
          </div>
        </div>

        {/* Mobile-friendly Horizontal Chapter Filter Tabs */}
        <div className="flex overflow-x-auto no-scrollbar sm:flex-wrap gap-1.5 pt-1 -mx-1 px-1">
          <button
            type="button"
            onClick={() => setSelectedChapter('ALL')}
            className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              selectedChapter === 'ALL'
                ? 'bg-[#064E3B] text-white shadow-2xs'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            عرض الدليل كاملاً
          </button>
          {chapters.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => setSelectedChapter(ch.id)}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                selectedChapter === ch.id
                  ? 'bg-[#064E3B] text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
              }`}
            >
              <span className={`tabular-nums text-[10px] ${selectedChapter === ch.id ? 'text-emerald-200' : 'text-slate-400'}`}>{ch.indexLabel}.</span>
              <span>{ch.shortTab}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Chapters List */}
      <div className="space-y-4">
        {visibleChapters.map((ch) => (
          <section
            key={ch.id}
            className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-6"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
              {/* Right Column (Steps in concise Arabic) */}
              <div className="lg:col-span-5 space-y-4">
                <div className="space-y-1">
                  <div className="text-xs font-extrabold text-[#064E3B] tabular-nums">
                    {ch.indexLabel}. {ch.shortTab}
                  </div>
                  <h4 className="text-base sm:text-lg font-extrabold text-slate-900 leading-snug">
                    {ch.title}
                  </h4>
                  <p className="text-xs text-slate-500 font-medium leading-relaxed">
                    {ch.subtitle}
                  </p>
                </div>

                <div className="space-y-3 pt-1">
                  {ch.steps.map((step) => (
                    <div key={step.num} className="flex items-start gap-2.5">
                      <div className="mt-0.5">
                        <PinBadge n={step.num} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h5 className="text-xs sm:text-[13px] font-extrabold text-slate-900 leading-snug">
                          {step.title}
                        </h5>
                        <p className="text-xs text-slate-600 leading-relaxed mt-0.5">
                          {step.desc}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                {ch.tip && (
                  <div className="bg-emerald-50/60 border border-emerald-200/70 rounded-xl p-3 text-xs text-emerald-950 font-medium leading-relaxed">
                    <span className="font-extrabold text-[#064E3B]">تنبيه مفيد: </span>
                    {ch.tip}
                  </div>
                )}
              </div>

              {/* Left Column (Responsive UI Visual Example / Screenshot) */}
              <div className="lg:col-span-7 w-full min-w-0">
                {ch.renderMockup()}
              </div>
            </div>
          </section>
        ))}
      </div>

      {/* FAQ Accordion */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-6 space-y-3.5">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <h4 className="text-sm sm:text-base font-extrabold text-slate-900">الأسئلة الشائعة</h4>
          <span className="text-[11px] font-bold text-slate-400">اضغط على السؤال لعرض الإجابة</span>
        </div>

        <div className="divide-y divide-slate-100">
          {faqs.map((faq, idx) => {
            const isOpen = openFaqIndex === idx;
            return (
              <div key={idx} className="py-1">
                <button
                  type="button"
                  onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                  className="w-full min-h-[44px] py-2.5 px-1 flex items-center justify-between gap-3 text-right cursor-pointer group"
                >
                  <span className={`text-xs sm:text-sm font-extrabold transition-colors ${isOpen ? 'text-[#064E3B]' : 'text-slate-800 group-hover:text-[#064E3B]'}`}>
                    {faq.q}
                  </span>
                  <svg
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180 text-[#064E3B]' : ''}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {isOpen && (
                  <div className="pb-3 px-1 text-xs text-slate-600 leading-relaxed font-medium">
                    {faq.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Direct Admin Support CTA for Students & Lecturers */}
      {whatsappHelpUrl && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h4 className="text-xs sm:text-sm font-extrabold text-slate-900">هل تحتاج إلى مساعدة إضافية؟</h4>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              إذا واجهت أي مشكلة في البيانات أو كلمة المرور يمكنك التواصل مباشرة مع الإدارة الأكاديمية.
            </p>
          </div>
          <a
            href={whatsappHelpUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#20ba59] text-white font-extrabold text-xs transition-colors flex items-center justify-center gap-2 shrink-0 whitespace-nowrap shadow-2xs"
          >
            <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
            </svg>
            <span>تواصل مع الإدارة عبر واتساب</span>
          </a>
        </div>
      )}
    </div>
  );
};

export default RoleUserGuide;
