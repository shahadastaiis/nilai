import React, { useState, useEffect } from 'react';
import { DEFAULT_SUPPORT_WA_PHONE, getPublicSupportContacts, login } from '../services/dataService';
import { User } from '../types';

interface LoginProps {
  onLogin: (user: User) => void;
  logoUrl: string;
}

const Login: React.FC<LoginProps> = ({ onLogin, logoUrl }) => {
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Forgot password modal state (WhatsApp Admin support)
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotAccountId, setForgotAccountId] = useState('');
  const [forgotName, setForgotName] = useState('');
  const [forgotRole, setForgotRole] = useState<'STUDENT' | 'LECTURER'>('STUDENT');
  const [forgotGender, setForgotGender] = useState<'MALE' | 'FEMALE'>('MALE');
  const [supportPhones, setSupportPhones] = useState({
    adminPutraPhone: DEFAULT_SUPPORT_WA_PHONE,
    adminPutriPhone: DEFAULT_SUPPORT_WA_PHONE
  });

  useEffect(() => {
    let active = true;
    getPublicSupportContacts().then((phones) => {
      if (active) setSupportPhones(phones);
    });
    return () => {
      active = false;
    };
  }, []);

  const openForgotModal = () => {
    setForgotAccountId(id.trim());
    setShowForgotModal(true);
  };

  const buildForgotWhatsAppUrl = () => {
    const phone =
      forgotGender === 'FEMALE'
        ? supportPhones.adminPutriPhone || supportPhones.adminPutraPhone || DEFAULT_SUPPORT_WA_PHONE
        : supportPhones.adminPutraPhone || DEFAULT_SUPPORT_WA_PHONE;
    const roleLabel = forgotRole === 'STUDENT' ? 'طالب / طالبة' : 'عضو هيئة التدريس';
    const sectionLabel = forgotGender === 'FEMALE' ? 'قسم البنات' : 'قسم البنين';
    const idLine = forgotAccountId.trim() ? `\n- الرقم الأكاديمي / الوظيفي: ${forgotAccountId.trim()}` : '';
    const nameLine = forgotName.trim() ? `\n- الاسم الكامل: ${forgotName.trim()}` : '';
    const text = `السلام عليكم ورحمة الله وبركاته\nإلى المكرم مسؤول الشؤون الأكاديمية بجامعة الإمام الشافعي (${sectionLabel})،\n\nأرجو التكرم بالمساعدة في إعادة تعيين كلمة المرور لحسابي في نظام الامتحانات والدرجات:\n- الصفة: ${roleLabel}${idLine}${nameLine}\n\nوجزاكم الله خيراً.`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const user = await login(id, password);
      onLogin(user);
    } catch (err: any) {
      setError(err?.message || 'بيانات الدخول غير صحيحة. يرجى التأكد من الرقم أو كلمة المرور.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-stretch relative overflow-hidden font-tajawal bg-slate-50" dir="rtl">
      {/* --- ARCHITECTURAL SHOWCASE PANEL --- */}
      <div className="hidden lg:flex lg:w-1/2 relative bg-gradient-to-br from-[#042F24] via-[#064E3B] to-[#065F46] flex-col justify-between p-16 xl:p-20 text-white overflow-hidden">
        {/* Subtle Geometric Pattern SVG */}
        <svg className="absolute inset-0 w-full h-full opacity-[0.06] pointer-events-none" xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">
          <defs>
            <pattern id="islamic-grid" width="60" height="60" patternUnits="userSpaceOnUse">
              <path d="M30 0 L60 30 L30 60 L0 30 Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <circle cx="30" cy="30" r="12" fill="none" stroke="currentColor" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#islamic-grid)" />
        </svg>

        {/* Top Institution Mark */}
        <div className="relative z-10 flex items-center gap-4">
          <div className="p-2 bg-white/10 backdrop-blur-md rounded-2xl border border-white/15 shadow-lg">
            <img src={logoUrl} alt="شعار الجامعة" referrerPolicy="no-referrer" className="w-14 h-14 object-contain drop-shadow-sm" />
          </div>
          <div>
            <span className="text-xs font-bold text-emerald-200 block">البوابة الإلكترونية الرسمية</span>
            <h2 className="text-xl font-extrabold tracking-tight text-white">جامعة الإمام الشافعي</h2>
          </div>
        </div>

        {/* Center Editorial Headline */}
        <div className="relative z-10 my-auto max-w-lg space-y-5">
          <h1 className="text-4xl xl:text-5xl font-extrabold leading-tight tracking-tight">
            نظام الامتحانات والدرجات
          </h1>
          <p className="text-base text-emerald-100/85 font-normal leading-relaxed">
            منصة رقمية متكاملة لإعداد ومراجعة أسئلة الامتحانات، رصد الدرجات الفصلية، وإدارة الاختبارات التكميلية وإصدار السجلات بدقة وموثوقية عالية.
          </p>

          <div className="grid grid-cols-3 gap-4 pt-6 border-t border-white/10">
            <div>
              <span className="text-xl font-extrabold text-white block">رصد فوري</span>
              <span className="text-xs text-emerald-200/80">للدرجات الفصلية</span>
            </div>
            <div>
              <span className="text-xl font-extrabold text-white block">إدارة التكميلي</span>
              <span className="text-xs text-emerald-200/80">اعتماد ورصد آلي</span>
            </div>
            <div>
              <span className="text-xl font-extrabold text-white block">تقارير دقيقة</span>
              <span className="text-xs text-emerald-200/80">وسجلات تراكمية</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="relative z-10 text-xs text-emerald-200/70 font-medium flex items-center justify-between">
          <span>جميع الحقوق محفوظة © جامعة الإمام الشافعي</span>
          <span>نظام الامتحانات والدرجات</span>
        </div>
      </div>

      {/* --- FORM SECTION --- */}
      <div className="w-full lg:w-1/2 flex flex-col justify-center items-center p-5 sm:p-10 lg:p-16 z-10 relative">
        <div className="w-full max-w-[420px] bg-white p-6 sm:p-8 md:p-10 rounded-3xl shadow-sm border border-slate-200/80">
          
          {/* Header */}
          <div className="text-center lg:text-right mb-7 sm:mb-8">
            <div className="lg:hidden w-16 h-16 bg-emerald-50 rounded-2xl p-2.5 mx-auto mb-4 border border-emerald-100 flex items-center justify-center">
              <img src={logoUrl} alt="شعار الجامعة" referrerPolicy="no-referrer" className="w-full h-full object-contain" />
            </div>
            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight mb-1.5">تسجيل الدخول</h2>
            <p className="text-slate-500 font-medium text-xs">أدخل الرقم الأكاديمي أو الوظيفي وكلمة المرور للمتابعة</p>
          </div>

          <form className="space-y-5" onSubmit={handleSubmit}>
            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 p-3.5 rounded-xl text-xs font-bold flex items-center gap-2.5">
                <svg className="w-4 h-4 shrink-0 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-700">
                  الرقم الأكاديمي أو الوظيفي
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={id}
                    onChange={(e) => setId(e.target.value)}
                    className="w-full pl-4 pr-10 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-bold text-sm focus:border-[#064E3B] focus:bg-white focus:ring-2 focus:ring-emerald-500/15 transition-all placeholder-slate-400 outline-none text-left font-mono tabular-nums"
                    placeholder="أدخل الرقم"
                    required
                    dir="ltr"
                  />
                  <div className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-bold text-slate-700">
                    كلمة المرور
                  </label>
                  <button
                    type="button"
                    onClick={openForgotModal}
                    className="text-[11px] font-extrabold text-[#064E3B] hover:text-emerald-700 hover:underline cursor-pointer whitespace-nowrap py-0.5"
                  >
                    نسيت كلمة المرور؟
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-10 pr-10 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-bold text-sm focus:border-[#064E3B] focus:bg-white focus:ring-2 focus:ring-emerald-500/15 transition-all placeholder-slate-400 outline-none text-left font-mono"
                    placeholder="••••••••"
                    required
                    dir="ltr"
                  />
                  <div className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPassword(prev => !prev)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#064E3B] transition-colors p-1 rounded-lg focus:outline-none cursor-pointer"
                    title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  >
                    {showPassword ? (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                      </svg>
                    ) : (
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-6 rounded-xl text-white bg-[#064E3B] hover:bg-emerald-800 font-bold text-sm transition-all shadow-sm disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              {loading ? (
                <>
                  <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                  <span>جاري الدخول...</span>
                </>
              ) : (
                <>
                  <span>دخول</span>
                  <svg className="w-4 h-4 rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 8l4 4m0 0l-4 4m4-4H3" /></svg>
                </>
              )}
            </button>
          </form>

          <div className="mt-7 sm:mt-8 text-center border-t border-slate-100 pt-5 space-y-2">
            <p className="text-[11px] text-slate-400 font-bold">نظام الامتحانات والدرجات · جامعة الإمام الشافعي</p>
          </div>
        </div>
      </div>

      {/* --- FORGOT PASSWORD WHATSAPP MODAL --- */}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4" dir="rtl">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-fade-in">
            <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto mt-3 sm:hidden" />

            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-100 text-[#064E3B] flex items-center justify-center shrink-0">
                  <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900">استعادة كلمة المرور</h3>
                  <p className="text-[11px] font-bold text-slate-400">تواصل مباشر مع الإدارة الأكاديمية عبر واتساب</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowForgotModal(false)}
                className="w-9 h-9 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
                aria-label="إغلاق"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 text-xs text-slate-600 leading-relaxed font-medium">
                لإعادة تعيين كلمة المرور، أرسل طلبك للإدارة الأكاديمية لتزويدك بكلمة مرور مؤقتة، وبعد تسجيل الدخول سيطلب منك النظام كتابة كلمة مرور جديدة خاصة بك.
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5">الصفة</label>
                  <div className="grid grid-cols-2 bg-slate-100 p-1 rounded-xl gap-1">
                    <button
                      type="button"
                      onClick={() => setForgotRole('STUDENT')}
                      className={`py-2 px-2 rounded-lg text-xs font-extrabold transition-all whitespace-nowrap cursor-pointer ${
                        forgotRole === 'STUDENT' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500'
                      }`}
                    >
                      طالب
                    </button>
                    <button
                      type="button"
                      onClick={() => setForgotRole('LECTURER')}
                      className={`py-2 px-2 rounded-lg text-xs font-extrabold transition-all whitespace-nowrap cursor-pointer ${
                        forgotRole === 'LECTURER' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500'
                      }`}
                    >
                      مدرس
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5">القسم</label>
                  <div className="grid grid-cols-2 bg-slate-100 p-1 rounded-xl gap-1">
                    <button
                      type="button"
                      onClick={() => setForgotGender('MALE')}
                      className={`py-2 px-2 rounded-lg text-xs font-extrabold transition-all whitespace-nowrap cursor-pointer ${
                        forgotGender === 'MALE' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500'
                      }`}
                    >
                      البنين
                    </button>
                    <button
                      type="button"
                      onClick={() => setForgotGender('FEMALE')}
                      className={`py-2 px-2 rounded-lg text-xs font-extrabold transition-all whitespace-nowrap cursor-pointer ${
                        forgotGender === 'FEMALE' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500'
                      }`}
                    >
                      البنات
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">الرقم الأكاديمي / الوظيفي</label>
                  <input
                    type="text"
                    value={forgotAccountId}
                    onChange={(e) => setForgotAccountId(e.target.value)}
                    placeholder="مثال: 2024001"
                    dir="ltr"
                    className="w-full h-11 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-800 text-left focus:bg-white focus:border-[#064E3B] outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">الاسم الكامل (اختياري)</label>
                  <input
                    type="text"
                    value={forgotName}
                    onChange={(e) => setForgotName(e.target.value)}
                    placeholder="اكتب اسمك"
                    className="w-full h-11 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-[#064E3B] outline-none"
                  />
                </div>
              </div>

              <a
                href={buildForgotWhatsAppUrl()}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setShowForgotModal(false)}
                className="w-full h-12 rounded-xl bg-[#25D366] hover:bg-[#20ba59] text-white font-extrabold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 shadow-sm whitespace-nowrap"
              >
                <svg className="w-4.5 h-4.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                </svg>
                <span>
                  {forgotGender === 'FEMALE' ? 'مراسلة إدارة قسم البنات عبر واتساب' : 'مراسلة إدارة قسم البنين عبر واتساب'}
                </span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Login;
