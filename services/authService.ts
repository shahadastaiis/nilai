import { User } from '../types';
import { apiGet, apiPost } from './apiClient';
import { cleanUserData, notifyListeners, resetStore, store } from './store';
import { normalizeWhatsAppPhone, safeString } from './roleHelpers';

export const DEFAULT_SUPPORT_WA_PHONE = '6282116031348';

export const checkSession = async (): Promise<User | null> => {
  try {
    const res = await apiGet<{ authenticated: boolean; user: any | null }>({ action: 'SESSION' }, 1);
    if (res?.authenticated && res.user) {
      const cleaned = cleanUserData([res.user]);
      return cleaned[0] || null;
    }
    return null;
  } catch {
    return null;
  }
};

export const login = async (id: string, password: string): Promise<User> => {
  const res = await apiPost<{ success: boolean; user: any; message?: string }>(
    'LOGIN',
    {
      id: safeString(id),
      password: String(password || '')
    },
    0
  );
  if (!res?.success || !res.user) {
    throw new Error(res?.message || 'بيانات الدخول غير صحيحة. يرجى التأكد من الرقم أو كلمة المرور.');
  }
  const cleaned = cleanUserData([res.user]);
  if (!cleaned[0]) {
    throw new Error('تعذر قراءة بيانات الحساب.');
  }
  return cleaned[0];
};

export const logout = async (): Promise<void> => {
  try {
    await apiPost('LOGOUT', {}, 0);
  } catch {
    // Keep clearing local state even if network is disconnected
  } finally {
    resetStore();
  }
};

export const getLatestUserById = (id: string): User | null => {
  const targetId = safeString(id).toLowerCase();
  if (!targetId) return null;
  return store.users.find((u) => safeString(u.id).toLowerCase() === targetId) || null;
};

export const changePassword = async (
  id: string,
  newPassword: string,
  currentPassword?: string
): Promise<User | null> => {
  const res = await apiPost<{ success: boolean; user?: any }>(
    'CHANGE_PASSWORD',
    {
      id: safeString(id),
      newPassword: safeString(newPassword),
      password: safeString(newPassword),
      currentPassword: currentPassword !== undefined ? String(currentPassword) : ''
    },
    1
  );

  const targetLower = safeString(id).toLowerCase();
  const idx = store.users.findIndex((u) => safeString(u.id).toLowerCase() === targetLower);
  if (idx !== -1 && res?.user) {
    const cleaned = cleanUserData([res.user])[0];
    if (cleaned) {
      store.users[idx] = cleaned;
      notifyListeners();
      return cleaned;
    }
  }
  if (res?.user) {
    const cleaned = cleanUserData([res.user])[0];
    return cleaned || null;
  }
  return null;
};

export const getPublicSupportContacts = async (): Promise<{
  adminPutraPhone: string;
  adminPutriPhone: string;
}> => {
  try {
    const res = await apiGet<{
      success?: boolean;
      adminPutraPhone?: string;
      adminPutriPhone?: string;
    }>({ action: 'PUBLIC_SUPPORT_CONTACTS' }, 0);
    const putra = normalizeWhatsAppPhone(res?.adminPutraPhone) || DEFAULT_SUPPORT_WA_PHONE;
    const putri = normalizeWhatsAppPhone(res?.adminPutriPhone) || putra;
    return {
      adminPutraPhone: putra,
      adminPutriPhone: putri
    };
  } catch {
    return {
      adminPutraPhone: DEFAULT_SUPPORT_WA_PHONE,
      adminPutriPhone: DEFAULT_SUPPORT_WA_PHONE
    };
  }
};
