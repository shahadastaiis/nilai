import { describe, it, expect, beforeEach } from 'vitest';
import {
  parseExplicitRole,
  isAnyAdmin,
  isExamOnlyAdmin,
  isFemaleScopedAdmin,
  isAdminSoalPutra,
  isAdminSoalPutri,
  validateStrongPassword,
  normalizeWhatsAppPhone,
  isExamPaperLockedForLecturer,
  normalizeGender
} from '../services/roleHelpers';
import { resolveAdminWhatsAppNumber } from '../services/remidiService';
import { store, resetStore } from '../services/store';
import { Role } from '../types';

describe('Explicit Role & RBAC Helpers (Zero Substring Privilege Escalation)', () => {
  it('never escalates a student named "Putri" or with ID containing "adminsoal"', () => {
    const fakeStudent = {
      id: 'adminsoal_putri_2026',
      name: 'Putri Banat AdminSoal',
      role: parseExplicitRole('STUDENT'),
      gender: 'FEMALE' as const
    };

    expect(fakeStudent.role).toBe(Role.STUDENT);
    expect(isAnyAdmin(fakeStudent)).toBe(false);
    expect(isExamOnlyAdmin(fakeStudent)).toBe(false);
    expect(isFemaleScopedAdmin(fakeStudent)).toBe(false);
    expect(isAdminSoalPutra(fakeStudent)).toBe(false);
    expect(isAdminSoalPutri(fakeStudent)).toBe(false);
  });

  it('never escalates a lecturer named "Putri" into ADMIN_PUTRI or ADMIN_SOAL_PUTRI', () => {
    const lecturerPutri = {
      id: 'L_PUTRI_01',
      name: 'Ustadzah Putri Banat',
      role: parseExplicitRole('LECTURER'),
      gender: 'FEMALE' as const
    };

    expect(lecturerPutri.role).toBe(Role.LECTURER);
    expect(isAnyAdmin(lecturerPutri)).toBe(false);
    expect(isFemaleScopedAdmin(lecturerPutri)).toBe(false);
  });

  it('correctly distinguishes all 4 explicit admin roles', () => {
    expect(isAnyAdmin({ role: Role.ADMIN })).toBe(true);
    expect(isExamOnlyAdmin({ role: Role.ADMIN })).toBe(false);
    expect(isFemaleScopedAdmin({ role: Role.ADMIN })).toBe(false);

    expect(isAnyAdmin({ role: Role.ADMIN_PUTRI })).toBe(true);
    expect(isFemaleScopedAdmin({ role: Role.ADMIN_PUTRI })).toBe(true);
    expect(isExamOnlyAdmin({ role: Role.ADMIN_PUTRI })).toBe(false);

    expect(isExamOnlyAdmin({ role: Role.ADMIN_SOAL })).toBe(true);
    expect(isAdminSoalPutra({ role: Role.ADMIN_SOAL })).toBe(true);
    expect(isFemaleScopedAdmin({ role: Role.ADMIN_SOAL })).toBe(false);

    expect(isExamOnlyAdmin({ role: Role.ADMIN_SOAL_PUTRI })).toBe(true);
    expect(isAdminSoalPutri({ role: Role.ADMIN_SOAL_PUTRI })).toBe(true);
    expect(isFemaleScopedAdmin({ role: Role.ADMIN_SOAL_PUTRI })).toBe(true);
  });

  it('defaults unknown/tampered role strings safely to STUDENT', () => {
    expect(parseExplicitRole('')).toBe(Role.STUDENT);
    expect(parseExplicitRole('SUPERADMIN')).toBe(Role.STUDENT);
    expect(parseExplicitRole('admin_soal_hack')).toBe(Role.STUDENT);
  });
});

describe('Strong Password Policy (Server Parity)', () => {
  it('rejects short passwords under 8 characters', () => {
    expect(validateStrongPassword('Abc123', '2024001')).not.toBeNull();
  });

  it('rejects passwords without both letters and digits', () => {
    expect(validateStrongPassword('123456789', '2024001')).not.toBeNull();
    expect(validateStrongPassword('abcdefghij', '2024001')).not.toBeNull();
  });

  it('rejects passwords matching user ID or common weak passwords', () => {
    expect(validateStrongPassword('STAI202401', 'stai202401')).not.toBeNull();
    expect(validateStrongPassword('admin1234', 'ADM01')).not.toBeNull();
    expect(validateStrongPassword('password123', 'ADM01')).not.toBeNull();
  });

  it('rejects reusing current password', () => {
    expect(validateStrongPassword('Syafii2026!', '2024001', 'Syafii2026!')).not.toBeNull();
  });

  it('accepts strong alphanumeric passwords (Latin or Arabic)', () => {
    expect(validateStrongPassword('Syafii2026!', '2024001')).toBeNull();
    expect(validateStrongPassword('الشافعي2026', '2024001')).toBeNull();
  });
});

describe('Exam Lock, Gender Normalization & WhatsApp Routing', () => {
  beforeEach(() => {
    resetStore();
    store.adminWaSettings = {
      adminPutraPhone: '6281111111111',
      adminPutriPhone: '6282222222222',
      adminSoalPutraPhone: '6283333333333',
      adminSoalPutriPhone: '6284444444444'
    };
  });

  it('normalizes Indonesian WhatsApp numbers consistently to 62xxx format', () => {
    expect(normalizeWhatsAppPhone('0812-3456-7890')).toBe('6281234567890');
    expect(normalizeWhatsAppPhone('+62 812 3456 7890')).toBe('6281234567890');
    expect(normalizeWhatsAppPhone('81234567890')).toBe('6281234567890');
  });

  it('routes GRADE vs EXAM WhatsApp targets accurately by class gender', () => {
    expect(resolveAdminWhatsAppNumber('GRADE', 'MALE')).toBe('6281111111111');
    expect(resolveAdminWhatsAppNumber('GRADE', 'FEMALE')).toBe('6282222222222');
    expect(resolveAdminWhatsAppNumber('EXAM', 'MALE')).toBe('6283333333333');
    expect(resolveAdminWhatsAppNumber('EXAM', 'FEMALE')).toBe('6284444444444');
  });

  it('enforces exam paper lock state for submitted, resubmitted, and approved papers', () => {
    expect(isExamPaperLockedForLecturer({ status: 'DRAFT' })).toBe(false);
    expect(isExamPaperLockedForLecturer({ status: 'REVISION' })).toBe(false);
    expect(isExamPaperLockedForLecturer({ status: 'SUBMITTED' })).toBe(true);
    expect(isExamPaperLockedForLecturer({ status: 'RESUBMITTED' })).toBe(true);
    expect(isExamPaperLockedForLecturer({ status: 'APPROVED' })).toBe(true);
  });

  it('normalizes Arabic and Indonesian gender values cleanly', () => {
    expect(normalizeGender('بنات')).toBe('FEMALE');
    expect(normalizeGender('PUTRI')).toBe('FEMALE');
    expect(normalizeGender('L')).toBe('MALE');
  });
});
