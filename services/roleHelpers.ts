import { ExamPaperRecord, Role, User } from '../types';

export const safeString = (val: unknown): string => {
  if (val === undefined || val === null) return '';
  return String(val).trim();
};

export const normalizeGender = (val: unknown): 'MALE' | 'FEMALE' => {
  const s = safeString(val).toUpperCase();
  if (['F', 'FEMALE', 'P', 'PR', 'PEREMPUAN', 'PUTRI', 'WANITA', 'أنثى', 'بنات'].includes(s)) {
    return 'FEMALE';
  }
  return 'MALE';
};

/**
 * Explicit role parser strictly based on the `role` column value (and optional explicit `gender`).
 * Never guesses role from substrings inside user names or IDs.
 */
export const parseExplicitRole = (roleVal: unknown): Role => {
  const normalized = safeString(roleVal).toUpperCase().replace(/[\s-]+/g, '_');
  switch (normalized) {
    case Role.ADMIN:
      return Role.ADMIN;
    case Role.ADMIN_PUTRI:
      return Role.ADMIN_PUTRI;
    case Role.ADMIN_SOAL:
      return Role.ADMIN_SOAL;
    case Role.ADMIN_SOAL_PUTRI:
      return Role.ADMIN_SOAL_PUTRI;
    case Role.LECTURER:
    case 'DOSEN':
      return Role.LECTURER;
    case Role.STUDENT:
    case 'MAHASISWA':
    default:
      return Role.STUDENT;
  }
};

export const isSuperAdmin = (user?: Pick<User, 'role'> | null): boolean =>
  user?.role === Role.ADMIN;

export const isAdminPutri = (user?: Pick<User, 'role'> | null): boolean =>
  user?.role === Role.ADMIN_PUTRI;

export const isAdminSoalPutra = (user?: Pick<User, 'role'> | null): boolean =>
  user?.role === Role.ADMIN_SOAL;

export const isAdminSoalPutri = (user?: Pick<User, 'role'> | null): boolean =>
  user?.role === Role.ADMIN_SOAL_PUTRI;

export const isExamOnlyAdmin = (user?: Pick<User, 'role'> | null): boolean =>
  user?.role === Role.ADMIN_SOAL || user?.role === Role.ADMIN_SOAL_PUTRI;

export const isFemaleScopedAdmin = (user?: Pick<User, 'role'> | null): boolean =>
  user?.role === Role.ADMIN_PUTRI || user?.role === Role.ADMIN_SOAL_PUTRI;

export const isMaleOnlyExamAdmin = (user?: Pick<User, 'role'> | null): boolean =>
  user?.role === Role.ADMIN_SOAL;

export const isAnyGradeAdmin = (user?: Pick<User, 'role'> | null): boolean =>
  user?.role === Role.ADMIN || user?.role === Role.ADMIN_PUTRI;

export const isAnyAdmin = (user?: Pick<User, 'role'> | null): boolean =>
  user?.role === Role.ADMIN ||
  user?.role === Role.ADMIN_PUTRI ||
  user?.role === Role.ADMIN_SOAL ||
  user?.role === Role.ADMIN_SOAL_PUTRI;

export const getRoleArabicLabel = (role?: Role | null): string => {
  switch (role) {
    case Role.LECTURER:
      return 'عضو هيئة التدريس';
    case Role.STUDENT:
      return 'طالب';
    case Role.ADMIN:
      return 'الإدارة العامة';
    case Role.ADMIN_PUTRI:
      return 'إدارة قسم البنات';
    case Role.ADMIN_SOAL:
      return 'إدارة الأسئلة والاختبارات (قسم البنين)';
    case Role.ADMIN_SOAL_PUTRI:
      return 'إدارة الأسئلة والاختبارات (قسم البنات)';
    default:
      return '';
  }
};

const WEAK_PASSWORDS = new Set([
  '123456',
  '12345678',
  '123456789',
  'password',
  'password123',
  'qwerty123',
  'admin123',
  'admin1234',
  'stai1234',
  'siakad123'
]);

/**
 * Validates new password strength matching the PHP server policy:
 * - Minimum 8 characters
 * - Contains at least one letter (Latin or Arabic) AND at least one digit
 * - Must not match user ID / NIM / NIY
 * - Must not be a common weak default password
 * - Must differ from currentPassword when provided
 */
export const validateStrongPassword = (
  newPassword: string,
  userId: string,
  currentPassword?: string
): string | null => {
  const clean = safeString(newPassword);
  if (clean.length < 8) {
    return 'كلمة المرور قصيرة جداً؛ يجب أن تتكون من 8 خانات على الأقل وتجمع بين الحروف والأرقام.';
  }
  const hasLetter = /[A-Za-z\u0600-\u06FF]/.test(clean);
  const hasDigit = /[0-9]/.test(clean);
  if (!hasLetter || !hasDigit) {
    return 'يجب أن تحتوي كلمة المرور الجديدة على حروف وأرقام معاً (8 خانات على الأقل).';
  }
  const lower = clean.toLowerCase();
  const cleanId = safeString(userId).toLowerCase();
  if (cleanId && lower === cleanId) {
    return 'لا يمكن استخدام الرقم الأكاديمي أو الوظيفي ككلمة مرور جديدة.';
  }
  if (WEAK_PASSWORDS.has(lower)) {
    return 'كلمة المرور المختارة شائعة وضعيفة جداً؛ يرجى اختيار كلمة مرور أقوى.';
  }
  if (currentPassword && safeString(currentPassword) === clean) {
    return 'يجب أن تكون كلمة المرور الجديدة مختلفة عن كلمة المرور الحالية.';
  }
  return null;
};

export const normalizeWhatsAppPhone = (raw?: string): string => {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8') && digits.length >= 9) return `62${digits}`;
  return digits;
};

export const isExamPaperLockedForLecturer = (
  paper?: Pick<ExamPaperRecord, 'status'> | null
): boolean => {
  if (!paper) return false;
  return (
    paper.status === 'SUBMITTED' ||
    paper.status === 'RESUBMITTED' ||
    paper.status === 'APPROVED'
  );
};
