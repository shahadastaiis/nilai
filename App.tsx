import React, { useState, useEffect } from 'react';
import { User, Role, NavItem } from './types';
import Login from './components/Login';
import LecturerDashboard from './components/LecturerDashboard';
import StudentDashboard from './components/StudentDashboard';
import AdminDashboard from './components/AdminDashboard';
import Layout from './components/Layout';
import ChangePasswordModal from './components/ChangePasswordModal';
import { 
  DEFAULT_LOGO_URL, 
  changePassword, 
  fetchInitialData, 
  startRealtimeSync, 
  stopRealtimeSync,
  setSyncUserRole,
  hasWarmLocalSnapshot,
  getLatestUserById,
  subscribeToData
} from './services/mockData';
import { showSuccess, showError } from './utils/swal';

const ACTIVE_USER_SESSION_KEY = 'STAI_SIAKAD_ACTIVE_USER_V1';

const isDefaultFirstLoginPassword = (u: User | null): boolean => {
  if (!u) return false;
  if (u.role !== Role.LECTURER && u.role !== Role.STUDENT) return false;
  const cleanId = String(u.id || '').trim().toLowerCase();
  const cleanPass = String(u.password || '').trim().toLowerCase();
  return !cleanPass || cleanPass === cleanId || cleanPass === '123456';
};

const FirstLoginPasswordGate: React.FC<{
  user: User;
  logoUrl: string;
  onSavePassword: (newPassword: string) => Promise<void>;
  onLogout: () => void;
}> = ({ user, logoUrl, onSavePassword, onLogout }) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const roleLabel = user.role === Role.LECTURER ? 'عضو هيئة التدريس' : 'طالب';
  const idLabel = user.role === Role.LECTURER ? 'الرقم الوظيفي' : 'الرقم الأكاديمي';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedNew = newPassword.trim();
    const trimmedConfirm = confirmPassword.trim();
    const cleanId = String(user.id || '').trim().toLowerCase();

    if (trimmedNew.length < 4) {
      setError('كلمة المرور قصيرة جداً، يرجى إدخال 4 أحرف أو أرقام على الأقل.');
      return;
    }
    if (trimmedNew.toLowerCase() === cleanId || trimmedNew === '123456') {
      setError(`لا يمكن استخدام ${idLabel} أو كلمة المرور الافتراضية ككلمة مرور جديدة. يرجى اختيار كلمة مرور جديدة خاصة بك.`);
      return;
    }
    if (trimmedNew !== trimmedConfirm) {
      setError('كلمتا المرور غير متطابقتين، يرجى التأكد من التطابق.');
      return;
    }

    setLoading(true);
    setError('');
    try {
      await onSavePassword(trimmedNew);
    } catch (err) {
      setError('حدث خطأ أثناء حفظ كلمة المرور الجديدة، يرجى المحاولة مرة أخرى.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4 sm:p-6 font-tajawal" dir="rtl">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-sm border border-slate-200/90 overflow-hidden">
        {/* Top Banner */}
        <div className="bg-gradient-to-br from-[#042F24] via-[#064E3B] to-[#065F46] p-6 text-white">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-white/10 border border-white/15 p-2 flex items-center justify-center shrink-0">
                <img src={logoUrl} alt="شعار الجامعة" referrerPolicy="no-referrer" className="w-full h-full object-contain" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-emerald-200 block">{roleLabel}</span>
                <h1 className="text-base sm:text-lg font-extrabold text-white truncate">{user.name}</h1>
                <span className="text-[11px] font-mono text-emerald-100/80 block" dir="ltr">{user.id}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors shrink-0 cursor-pointer"
            >
              خروج
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 sm:p-7 space-y-5">
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 space-y-1">
            <div className="flex items-center gap-2 text-amber-900 font-extrabold text-xs sm:text-sm">
              <svg className="w-4 h-4 text-amber-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
              <span>تغيير كلمة المرور عند الدخول لأول مرة (إلزامي)</span>
            </div>
            <p className="text-[11px] sm:text-xs font-bold text-amber-800 leading-relaxed">
              حفاظاً على أمان حسابك وسرية بياناتك الأكاديمية، يجب عليك تغيير كلمة المرور الافتراضية إلى كلمة مرور جديدة خاصة بك قبل الدخول إلى صفحتك.
            </p>
          </div>

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl text-xs font-bold leading-relaxed">
              {error}
            </div>
          )}

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold text-slate-700">
                كلمة المرور الجديدة
              </label>
              <div className="relative">
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-bold text-sm focus:border-[#064E3B] focus:bg-white focus:ring-2 focus:ring-emerald-500/15 transition-all outline-none text-left font-mono"
                  placeholder="أدخل كلمة المرور الجديدة"
                  dir="ltr"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword(prev => !prev)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#064E3B] p-1"
                  tabIndex={-1}
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold text-slate-700">
                تأكيد كلمة المرور الجديدة
              </label>
              <div className="relative">
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-bold text-sm focus:border-[#064E3B] focus:bg-white focus:ring-2 focus:ring-emerald-500/15 transition-all outline-none text-left font-mono"
                  placeholder="أعد كتابة كلمة المرور الجديدة"
                  dir="ltr"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(prev => !prev)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#064E3B] p-1"
                  tabIndex={-1}
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                </button>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 px-6 rounded-xl text-white bg-[#064E3B] hover:bg-emerald-800 font-extrabold text-sm transition-all shadow-sm disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
          >
            {loading ? (
              <span>جاري حفظ كلمة المرور...</span>
            ) : (
              <span>حفظ كلمة المرور والدخول إلى النظام</span>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};

const isExamAdminUser = (u: Partial<User> | null | undefined): boolean => {
  if (!u) return false;
  if (u.role === Role.ADMIN_SOAL || u.role === Role.ADMIN_SOAL_PUTRI) return true;
  const cleanId = String(u.id || '').trim().toLowerCase();
  return cleanId.includes('adminsoal') || cleanId.includes('admin_soal');
};

const isFemaleExamAdminUser = (u: Partial<User> | null | undefined): boolean => {
  if (!u) return false;
  if (u.role === Role.ADMIN_SOAL_PUTRI) return true;
  const cleanId = String(u.id || '').trim().toLowerCase();
  const cleanName = String(u.name || '').trim().toLowerCase();
  return (
    u.gender === 'FEMALE' ||
    cleanId.includes('putri') ||
    cleanId.includes('banat') ||
    cleanName.includes('putri') ||
    cleanName.includes('banat') ||
    cleanName.includes('بنات')
  );
};

const getSavedSessionUser = (): User | null => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(ACTIVE_USER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.id && parsed.role) {
      if (isExamAdminUser(parsed)) {
        const isFem = isFemaleExamAdminUser(parsed);
        parsed.role = isFem ? Role.ADMIN_SOAL_PUTRI : Role.ADMIN_SOAL;
        parsed.gender = isFem ? 'FEMALE' : 'MALE';
      }
      return parsed as User;
    }
  } catch (e) {
    // Ignore storage error
  }
  return null;
};

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(() => {
    const saved = getSavedSessionUser();
    if (saved) {
      setSyncUserRole(saved.role);
    }
    return saved;
  });
  const [logoUrl, setLogoUrl] = useState<string>(DEFAULT_LOGO_URL);
  const [isPasswordModalOpen, setPasswordModalOpen] = useState(false);
  
  // App States:
  // Jika belum login (!user) atau sudah punya snapshot lokal hangat (hasWarmLocalSnapshot),
  // tampilkan halaman seketika dalam 0.00 detik tanpa layar loading hijau!
  const [isInitializing, setIsInitializing] = useState<boolean>(() => {
    const saved = getSavedSessionUser();
    if (!saved) return false;
    return !hasWarmLocalSnapshot();
  });
  const [connectionError, setConnectionError] = useState(false);

  // Admin Nav State
  const [activeAdminMenu, setActiveAdminMenu] = useState<string>(() => {
    const saved = getSavedSessionUser();
    if (isExamAdminUser(saved)) {
      return 'questions';
    }
    return 'students';
  });

  // Initialize Data
  const initializeApp = async () => {
    setConnectionError(false);
    
    const success = await fetchInitialData();
    if (success) {
      startRealtimeSync();
      setIsInitializing(false);
    } else {
      // Hanya tampilkan error jika pengguna sedang login dan benar-benar tidak punya cache
      if (user && !hasWarmLocalSnapshot()) {
        setConnectionError(true);
      }
      setIsInitializing(false);
    }
  };

  useEffect(() => {
    initializeApp();
    return () => stopRealtimeSync();
  }, []);

  // Sinkronkan objek user jika data USERS dari server diperbarui
  useEffect(() => {
    const unsubscribe = subscribeToData(() => {
      setUser(prev => {
        if (!prev) return null;
        const latest = getLatestUserById(prev.id);
        if (!latest) return prev;
        const isExamAdmin = isExamAdminUser(latest);
        const isFemExam = isFemaleExamAdminUser(latest);
        const merged: User = isExamAdmin
          ? {
              ...latest,
              role: isFemExam ? Role.ADMIN_SOAL_PUTRI : Role.ADMIN_SOAL,
              gender: isFemExam ? 'FEMALE' : 'MALE'
            }
          : latest;
        if (
          merged.password !== prev.password ||
          merged.name !== prev.name ||
          merged.role !== prev.role ||
          merged.gender !== prev.gender
        ) {
          try {
            window.sessionStorage.setItem(ACTIVE_USER_SESSION_KEY, JSON.stringify(merged));
          } catch (e) {
            // Ignore storage error
          }
          return merged;
        }
        return prev;
      });
    });
    return () => unsubscribe();
  }, []);

  const handleLogin = (loggedInUser: User) => {
    const isExamAdmin = isExamAdminUser(loggedInUser);
    const isFemExam = isFemaleExamAdminUser(loggedInUser);
    const normalizedUser: User = isExamAdmin
      ? {
          ...loggedInUser,
          role: isFemExam ? Role.ADMIN_SOAL_PUTRI : Role.ADMIN_SOAL,
          gender: isFemExam ? 'FEMALE' : 'MALE'
        }
      : loggedInUser;

    setSyncUserRole(normalizedUser.role);
    setUser(normalizedUser);
    setActiveAdminMenu(isExamAdmin ? 'questions' : 'students');
    try {
      window.sessionStorage.setItem(ACTIVE_USER_SESSION_KEY, JSON.stringify(normalizedUser));
    } catch (e) {
      // Ignore storage error
    }
  };

  const handleLogout = () => {
    setSyncUserRole(null);
    setUser(null);
    try {
      window.sessionStorage.removeItem(ACTIVE_USER_SESSION_KEY);
    } catch (e) {
      // Ignore storage error
    }
  };

  const handlePasswordUpdate = async (newPass: string) => {
    if (user) {
      try {
        const cleanPass = newPass.trim();
        await changePassword(user.id, cleanPass);
        const updatedUser: User = { ...user, password: cleanPass };
        setUser(updatedUser);
        try {
          window.sessionStorage.setItem(ACTIVE_USER_SESSION_KEY, JSON.stringify(updatedUser));
        } catch (e) {
          // Ignore storage error
        }
        showSuccess('تم تغيير كلمة المرور بنجاح');
      } catch (e) {
        showError('فشل تغيير كلمة المرور');
        throw e;
      }
    }
  };

  // --- Admin Navigation Config ---
  const adminNavItems: NavItem[] = [
    { id: 'students', label: 'الطلاب', group: 'master', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" /></svg> },
    { id: 'lecturers', label: 'المحاضرون', group: 'master', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v2m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg> },
    { id: 'subjects', label: 'المقررات', group: 'master', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg> },
    { id: 'classes', label: 'الفصول', group: 'academic', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" /></svg> },
    { id: 'questions', label: 'الأسئلة', group: 'academic', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg> },
    { id: 'remidi', label: 'التكميلي', group: 'academic', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" /></svg> },
    { id: 'report', label: 'التقارير', group: 'academic', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg> },
    { id: 'khs', label: 'السجل التراكمي', group: 'academic', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-5m-4 0V5a2 2 0 114 0v1m-4 0a2 2 0 104 0m-5 8a2 2 0 100-4 2 2 0 000 4zm0 0c1.306 0 2.417.835 2.83 2M9 14a3.001 3.001 0 00-2.83 2M15 11h3m-3 4h2" /></svg> },
    { id: 'settings', label: 'الإعدادات', group: 'settings', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg> },
    { id: 'whatsapp', label: 'أرقام الواتساب', group: 'settings', icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" /></svg> },
  ];

  if (isInitializing) {
    return (
      <div className="min-h-screen bg-[#042F24] flex flex-col items-center justify-center text-white space-y-5 font-tajawal" dir="rtl">
        <div className="relative flex items-center justify-center">
          <div className="w-16 h-16 rounded-2xl bg-emerald-800/40 border border-emerald-600/30 flex items-center justify-center">
            <svg className="animate-spin h-8 w-8 text-emerald-300" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
          </div>
        </div>
        <div className="text-center space-y-1">
          <p className="text-base font-bold text-white">جامعة الإمام الشافعي</p>
          <p className="text-xs text-emerald-200/80 font-medium">جاري تحميل البيانات الأكاديمية...</p>
        </div>
      </div>
    );
  }

  if (connectionError) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center font-tajawal" dir="rtl">
        <div className="w-16 h-16 bg-red-50 border border-red-100 rounded-2xl flex items-center justify-center text-red-600 mb-5">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className="w-8 h-8">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
          </svg>
        </div>
        <h2 className="text-xl font-extrabold text-slate-900 mb-2">تعذر الاتصال بالخادم</h2>
        <p className="text-slate-500 mb-6 max-w-sm text-xs leading-relaxed">
          لم نتمكن من جلب البيانات الأكاديمية. يرجى التأكد من اتصال الإنترنت ثم المحاولة مجدداً.
        </p>
        <button 
          onClick={initializeApp}
          className="bg-[#064E3B] hover:bg-emerald-800 text-white font-bold py-2.5 px-6 rounded-xl shadow-sm transition-all flex items-center gap-2 text-xs whitespace-nowrap"
        >
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
          </svg>
          <span>إعادة المحاولة</span>
        </button>
      </div>
    );
  }

  if (!user) {
    return <Login onLogin={handleLogin} logoUrl={logoUrl} />;
  }

  // Wajib ubah password saat pertama kali login bagi Dosen & Mahasiswa (jika password masih default = ID/NIM/NIY atau 123456)
  if (isDefaultFirstLoginPassword(user)) {
    return (
      <FirstLoginPasswordGate
        user={user}
        logoUrl={logoUrl}
        onSavePassword={handlePasswordUpdate}
        onLogout={handleLogout}
      />
    );
  }

  const isExamOnlyAdmin = isExamAdminUser(user);
  const isAdmin =
    user.role === Role.ADMIN ||
    user.role === Role.ADMIN_PUTRI ||
    isExamOnlyAdmin;
  const visibleAdminNavItems = isExamOnlyAdmin
    ? adminNavItems.filter(item => item.id === 'questions')
    : isAdmin
      ? adminNavItems
      : [];
  const effectiveAdminMenu = isExamOnlyAdmin ? 'questions' : activeAdminMenu;

  return (
    <Layout 
      user={user} 
      onLogout={handleLogout} 
      onChangePassword={() => setPasswordModalOpen(true)}
      logoUrl={logoUrl}
      navItems={visibleAdminNavItems}
      activeNavId={effectiveAdminMenu}
      onNavClick={(id) => {
        if (isExamOnlyAdmin) {
          setActiveAdminMenu('questions');
        } else {
          setActiveAdminMenu(id);
        }
      }}
    >
      {user.role === Role.LECTURER && (
        <LecturerDashboard user={user} />
      )}
      
      {user.role === Role.STUDENT && (
        <StudentDashboard user={user} />
      )}

      {isAdmin && (
        <AdminDashboard 
          user={user} 
          logoUrl={logoUrl} 
          onUpdateLogo={setLogoUrl} 
          activeMenu={effectiveAdminMenu} 
          onMenuChange={(id) => {
            if (isExamOnlyAdmin) {
              setActiveAdminMenu('questions');
            } else {
              setActiveAdminMenu(id);
            }
          }}
        />
      )}

      <ChangePasswordModal 
        isOpen={isPasswordModalOpen} 
        onClose={() => setPasswordModalOpen(false)} 
        onSave={handlePasswordUpdate}
      />
    </Layout>
  );
};

export default App;
