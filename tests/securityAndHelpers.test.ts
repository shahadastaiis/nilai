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
import {
  shouldHydrateFromServerPaper,
  isLocalDraftApplicable,
  hasDraftDiffFromPaper,
  canAutoSavePaperToServer,
  resolveAutoSaveStatus,
  cleanExamQuestionsForSave
} from '../components/exam/examDraftStorage';
import { normalizeQuranBrackets, buildExamWordDocumentXml } from '../utils/examWordHelper';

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

describe('Exam Editor Sync Guard & Local Draft Recovery (No Mid-Typing Reset)', () => {
  it('ignores background sync ticks for brand-new unsaved exam papers (empty updatedAt)', () => {
    expect(
      shouldHydrateFromServerPaper({
        prevPaperId: 'EP_1',
        prevServerUpdatedAt: '',
        nextPaperId: 'EP_1',
        nextServerUpdatedAt: '',
        isDirty: true,
        isSaving: false
      })
    ).toBe('IGNORE');
  });

  it('keeps local edits intact instead of wiping when server updates while lecturer is typing', () => {
    expect(
      shouldHydrateFromServerPaper({
        prevPaperId: 'EP_1',
        prevServerUpdatedAt: '2026-12-14T01:00:00.000Z',
        nextPaperId: 'EP_1',
        nextServerUpdatedAt: '2026-12-14T01:05:00.000Z',
        isDirty: true,
        isSaving: false
      })
    ).toBe('CONFLICT_KEEP_LOCAL');
  });

  it('syncs server changes cleanly only when the editor has no unsaved local edits', () => {
    expect(
      shouldHydrateFromServerPaper({
        prevPaperId: 'EP_1',
        prevServerUpdatedAt: '2026-12-14T01:00:00.000Z',
        nextPaperId: 'EP_1',
        nextServerUpdatedAt: '2026-12-14T01:05:00.000Z',
        isDirty: false,
        isSaving: false
      })
    ).toBe('SYNC_SERVER');
  });

  it('hydrates when switching to a different subject or exam period', () => {
    expect(
      shouldHydrateFromServerPaper({
        prevPaperId: 'EP_1',
        prevServerUpdatedAt: '2026-12-14T01:00:00.000Z',
        nextPaperId: 'EP_2',
        nextServerUpdatedAt: '',
        isDirty: true,
        isSaving: false
      })
    ).toBe('SWITCH_PAPER');
  });

  it('restores newer local drafts and ignores stale or identical ones', () => {
    const serverPaper = {
      id: 'EP_1',
      updatedAt: '2026-12-14T01:00:00.000Z',
      instructionText: 'أجب عما يلي:',
      durationText: '90 دقيقة',
      questions: [
        { id: 'Q1', questionText: 'السؤال القديم', poetryVerses: [], subPoints: [] }
      ]
    };

    const freshDraft = {
      paperId: 'EP_1',
      baseUpdatedAt: '2026-12-14T01:00:00.000Z',
      savedAt: '2026-12-14T01:02:00.000Z',
      instructionText: 'أجب عما يلي:',
      durationText: '90 دقيقة',
      questions: [
        { id: 'Q1', questionText: 'السؤال المعدل محلياً', poetryVerses: [], subPoints: [] }
      ]
    };

    const staleDraft = {
      ...freshDraft,
      baseUpdatedAt: '2026-12-14T00:30:00.000Z',
      savedAt: '2026-12-14T00:45:00.000Z'
    };

    const identicalDraft = {
      ...freshDraft,
      questions: serverPaper.questions
    };

    expect(hasDraftDiffFromPaper(freshDraft, serverPaper)).toBe(true);
    expect(isLocalDraftApplicable(freshDraft, serverPaper)).toBe(true);
    expect(isLocalDraftApplicable(staleDraft, serverPaper)).toBe(false);
    expect(isLocalDraftApplicable(identicalDraft, serverPaper)).toBe(false);
  });

  it('only allows Layer 2 server auto-save for unlocked DRAFT or REVISION papers with content', () => {
    const base = {
      isLocked: false,
      status: 'DRAFT' as const,
      hasHandler: true,
      isDirty: true,
      isManualSaving: false,
      isAutoSaving: false,
      hasNewerServerVersion: false,
      cleanedQuestionCount: 1
    };

    expect(canAutoSavePaperToServer(base)).toBe(true);
    expect(canAutoSavePaperToServer({ ...base, status: 'REVISION' })).toBe(true);
    expect(canAutoSavePaperToServer({ ...base, status: 'SUBMITTED' })).toBe(false);
    expect(canAutoSavePaperToServer({ ...base, status: 'APPROVED' })).toBe(false);
    expect(canAutoSavePaperToServer({ ...base, isLocked: true })).toBe(false);
    expect(canAutoSavePaperToServer({ ...base, hasNewerServerVersion: true })).toBe(false);
    expect(canAutoSavePaperToServer({ ...base, cleanedQuestionCount: 0 })).toBe(false);
  });

  it('preserves REVISION status on draft/auto-save and filters blank questions cleanly', () => {
    expect(resolveAutoSaveStatus('REVISION')).toBe('REVISION');
    expect(resolveAutoSaveStatus('DRAFT')).toBe('DRAFT');

    const cleaned = cleanExamQuestionsForSave([
      { id: 'Q1', questionText: '  السؤال الأول  ', poetryVerses: [], subPoints: [' أ ', '  '] },
      { id: 'Q2', questionText: '   ', poetryVerses: [], subPoints: [] }
    ]);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].questionText).toBe('السؤال الأول');
    expect(cleaned[0].subPoints).toEqual(['أ']);
  });
});

describe('Quranic Verse Bracket Normalization ((( ... )) only)', () => {
  it('converts only (( ... )) into ﴿ ... ﴾ and leaves { ... }, {{ ... }}, and quoted text untouched', () => {
    expect(normalizeQuranBrackets('قال الله تعالى: (( قُلْ هُوَ اللَّهُ أَحَدٌ ))')).toBe(
      'قال الله تعالى: ﴿ قُلْ هُوَ اللَّهُ أَحَدٌ ﴾'
    );
    expect(normalizeQuranBrackets('النص { بين معقوفين } و {{ مزدوج }}')).toBe(
      'النص { بين معقوفين } و {{ مزدوج }}'
    );
    expect(normalizeQuranBrackets('قال تعالى: "اقرأ باسم ربك"')).toBe(
      'قال تعالى: "اقرأ باسم ربك"'
    );
  });

  it('generates Word template XML with literal (( ... )) in instructions and sample question', () => {
    const xml = buildExamWordDocumentXml(
      {
        id: 'TEST_PAPER',
        academicYearId: 'Y1',
        period: 'UAS_SEM1',
        semester: 1,
        isRemidi: false,
        classSubjectId: 'CS1',
        classId: 'C1',
        className: 'المستوى الأول',
        classGender: 'MALE',
        subjectCode: 'TFS101',
        subjectName: 'التفسير',
        lecturerId: 'L1',
        lecturerName: 'د. أحمد',
        instructionText: '',
        durationText: '90 دقيقة',
        questions: [],
        status: 'DRAFT',
        updatedAt: ''
      },
      '1447هـ'
    );
    expect(xml).toContain('بين قوسين مزدوجين (( ... )) فقط');
    expect(xml).toContain('(( قُلْ هُوَ اللَّهُ أَحَدٌ ))');
    expect(xml).toContain('(( إِنَّا أَنزَلْنَاهُ قُرْآنًا عَرَبِيًّا لَّعَلَّكُمْ تَعْقِلُونَ ))');
    expect(xml).not.toContain('﴿ ... ﴾');
  });
});

