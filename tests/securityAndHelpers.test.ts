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
import { resolveAdminWhatsAppNumber, syncAndGetRemidiCandidates, getLecturerRemidiRecords } from '../services/remidiService';
import {
  getLecturerSubjects,
  getClassStudents,
  getEffectiveClassSubjectLecturer,
  MULTI_LECTURER_LABEL
} from '../services/academicService';
import {
  getLecturerExamSubjects,
  getExamPaperForSubject,
  getExamPaperId,
  isPrivateLecturerDraft
} from '../services/examService';
import { store, resetStore } from '../services/store';
import { GradeStatus, Role, UserStatus } from '../types';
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

describe('Semester 2 Lecturer Override & Multi-Lecturer Cross-Class Groups', () => {
  beforeEach(() => {
    resetStore();
    store.academicYears = [
      { id: '1447', name: '1447/1448 هـ', startDate: '2026-08-01', isActive: true, isSem1Active: true, isSem2Active: true }
    ];
    store.users = [
      { id: 'L1', name: 'أ. زيد', role: Role.LECTURER, gender: 'MALE', status: UserStatus.ACTIVE },
      { id: 'L2', name: 'أ. عمرو', role: Role.LECTURER, gender: 'MALE', status: UserStatus.ACTIVE },
      { id: 'L3', name: 'أ. فلان', role: Role.LECTURER, gender: 'MALE', status: UserStatus.ACTIVE },
      { id: 'S1', name: 'طالب ١', role: Role.STUDENT, gender: 'MALE', status: UserStatus.ACTIVE },
      { id: 'S2', name: 'طالب ٢', role: Role.STUDENT, gender: 'MALE', status: UserStatus.ACTIVE },
      { id: 'S3', name: 'طالب ٣', role: Role.STUDENT, gender: 'MALE', status: UserStatus.ACTIVE },
      { id: 'S4', name: 'طالب ٤', role: Role.STUDENT, gender: 'MALE', status: UserStatus.ACTIVE }
    ];
    store.masterSubjects = [
      { id: 'FIQH', name: 'الفقه', sks: 2 },
      { id: 'INSYA', name: 'الإنشاء', sks: 2 }
    ];
    store.classes = [
      { id: '1447_T1_M', name: 'التمهيدية الأولى', academicYearId: '1447', gender: 'MALE' },
      { id: '1447_T2_M', name: 'التمهيدية الثانية', academicYearId: '1447', gender: 'MALE' }
    ];
    store.enrollments = [
      { id: 'E1', studentId: 'S1', classId: '1447_T1_M' },
      { id: 'E2', studentId: 'S2', classId: '1447_T1_M' },
      { id: 'E3', studentId: 'S3', classId: '1447_T2_M' },
      { id: 'E4', studentId: 'S4', classId: '1447_T2_M' }
    ];
    store.classSubjects = [
      // Sem 1: L1, Sem 2: L2 (Semester 2 override!)
      {
        id: '1447_T1_M_FIQH',
        classId: '1447_T1_M',
        masterSubjectId: 'FIQH',
        lecturerId: 'L1',
        lecturerIdSem2: 'L2',
        status: GradeStatus.DRAFT
      },
      // Multi-lecturer cross-class subject (Coordinator = L1 for both classes)
      {
        id: '1447_T1_M_INSYA',
        classId: '1447_T1_M',
        masterSubjectId: 'INSYA',
        lecturerId: 'L1',
        status: GradeStatus.DRAFT
      },
      {
        id: '1447_T2_M_INSYA',
        classId: '1447_T2_M',
        masterSubjectId: 'INSYA',
        lecturerId: 'L1',
        status: GradeStatus.DRAFT
      }
    ];
    store.subjectStudentLecturers = [
      // L3 teaches S1 (Tamhidi 1) + S3 (Tamhidi 2) in one mixed group
      {
        id: 'SSL_1',
        academicYearId: '1447',
        masterSubjectId: 'INSYA',
        classSubjectId: '1447_T1_M_INSYA',
        enrollmentId: 'E1',
        studentId: 'S1',
        lecturerId: 'L3'
      },
      {
        id: 'SSL_2',
        academicYearId: '1447',
        masterSubjectId: 'INSYA',
        classSubjectId: '1447_T2_M_INSYA',
        enrollmentId: 'E3',
        studentId: 'S3',
        lecturerId: 'L3'
      },
      // L2 teaches S2 (Tamhidi 1) + S4 (Tamhidi 2)
      {
        id: 'SSL_3',
        academicYearId: '1447',
        masterSubjectId: 'INSYA',
        classSubjectId: '1447_T1_M_INSYA',
        enrollmentId: 'E2',
        studentId: 'S2',
        lecturerId: 'L2'
      },
      {
        id: 'SSL_4',
        academicYearId: '1447',
        masterSubjectId: 'INSYA',
        classSubjectId: '1447_T2_M_INSYA',
        enrollmentId: 'E4',
        studentId: 'S4',
        lecturerId: 'L2'
      }
    ];
  });

  it('isolates Semester 1 and Semester 2 lecturers for grading, exams, and remidi', async () => {
    const csFiqh = store.classSubjects[0];
    expect(getEffectiveClassSubjectLecturer(csFiqh, 1)).toBe('L1');
    expect(getEffectiveClassSubjectLecturer(csFiqh, 2)).toBe('L2');

    const l1Subs = await getLecturerSubjects('L1', '1447');
    const l2Subs = await getLecturerSubjects('L2', '1447');
    const l1Fiqh = l1Subs.find(s => s.id === '1447_T1_M_FIQH');
    const l2Fiqh = l2Subs.find(s => s.id === '1447_T1_M_FIQH');
    expect(l1Fiqh?.allowedSemesters).toEqual([1]);
    expect(l2Fiqh?.allowedSemesters).toEqual([2]);

    const l1Rows = await getClassStudents(l1Fiqh!, 'L1');
    expect(l1Rows.every(r => r.canEditSem1 && !r.canEditSem2)).toBe(true);
    const l2Rows = await getClassStudents(l2Fiqh!, 'L2');
    expect(l2Rows.every(r => !r.canEditSem1 && r.canEditSem2)).toBe(true);

    // Exam papers follow semester ownership
    expect(getLecturerExamSubjects('L1', '1447', 'UAS_SEM1').some(s => s.id === '1447_T1_M_FIQH')).toBe(true);
    expect(getLecturerExamSubjects('L1', '1447', 'UAS_SEM2').some(s => s.id === '1447_T1_M_FIQH')).toBe(false);
    expect(getLecturerExamSubjects('L2', '1447', 'UAS_SEM1').some(s => s.id === '1447_T1_M_FIQH')).toBe(false);
    expect(getLecturerExamSubjects('L2', '1447', 'UAS_SEM2').some(s => s.id === '1447_T1_M_FIQH')).toBe(true);

    // Remidi ownership splits cleanly between Sem 1 lecturer and Sem 2 lecturer
    store.grades = [
      {
        enrollmentId: 'E1',
        classSubjectId: '1447_T1_M_FIQH',
        sem1_uts: 10,
        sem1_uas: 30,
        sem1_submitted: true,
        sem2_uts: 10,
        sem2_uas: 35,
        sem2_submitted: true
      }
    ];
    const candidates = syncAndGetRemidiCandidates('1447');
    const sem1Rem = candidates.find(r => r.classSubjectId === '1447_T1_M_FIQH' && r.semester === 1);
    const sem2Rem = candidates.find(r => r.classSubjectId === '1447_T1_M_FIQH' && r.semester === 2);
    expect(sem1Rem?.lecturerId).toBe('L1');
    expect(sem2Rem?.lecturerId).toBe('L2');
  });

  it('consolidates cross-class multi-lecturer groups, scopes remidi to own students, and prints مجموعة المدرسين on exam papers', async () => {
    const l3Subs = await getLecturerSubjects('L3', '1447');
    expect(l3Subs).toHaveLength(1);
    const groupCard = l3Subs[0];
    expect(groupCard.isGroupView).toBe(true);
    expect(groupCard.groupStudentCount).toBe(2);
    expect(groupCard.groupClassSubjectIds).toEqual(['1447_T1_M_INSYA', '1447_T2_M_INSYA']);
    expect(groupCard.className).toContain('التمهيدية الأولى');
    expect(groupCard.className).toContain('التمهيدية الثانية');

    const l3Students = await getClassStudents(groupCard, 'L3');
    expect(l3Students.map(r => r.student.id).sort()).toEqual(['S1', 'S3']);
    expect(l3Students.find(r => r.student.id === 'S1')?.className).toBe('التمهيدية الأولى');
    expect(l3Students.find(r => r.student.id === 'S3')?.className).toBe('التمهيدية الثانية');

    // Remidi for multi-lecturer subject goes strictly to each student's group lecturer
    store.grades = [
      { enrollmentId: 'E1', classSubjectId: '1447_T1_M_INSYA', sem1_uts: 5, sem1_uas: 30, sem1_submitted: true, sem2_uts: 0, sem2_uas: 0, sem2_submitted: false },
      { enrollmentId: 'E2', classSubjectId: '1447_T1_M_INSYA', sem1_uts: 5, sem1_uas: 30, sem1_submitted: true, sem2_uts: 0, sem2_uas: 0, sem2_submitted: false },
      { enrollmentId: 'E3', classSubjectId: '1447_T2_M_INSYA', sem1_uts: 5, sem1_uas: 30, sem1_submitted: true, sem2_uts: 0, sem2_uas: 0, sem2_submitted: false }
    ];
    const allRem = syncAndGetRemidiCandidates('1447');
    allRem.forEach(r => { r.isEligible = true; });
    store.remidiRecords = allRem;

    const l3Rem = getLecturerRemidiRecords('L3', '1447', groupCard.groupClassSubjectIds);
    expect(l3Rem.map(r => r.studentId).sort()).toEqual(['S1', 'S3']);

    // Uniform exam paper belongs ONLY to coordinator L1, NOT to group member L3
    expect(getLecturerExamSubjects('L3', '1447', 'UAS_SEM1')).toHaveLength(0);
    expect(getLecturerExamSubjects('L1', '1447', 'UAS_SEM1').some(s => s.id === '1447_T1_M_INSYA')).toBe(true);

    // Enriched exam paper displays مجموعة المدرسين while preserving coordinator lecturerId
    const paperId = getExamPaperId('1447', '1447_T1_M_INSYA', 'UAS_SEM1');
    store.examPapers = [
      {
        id: paperId,
        academicYearId: '1447',
        classId: '1447_T1_M',
        className: 'التمهيدية الأولى',
        classGender: 'MALE',
        classSubjectId: '1447_T1_M_INSYA',
        subjectName: 'الإنشاء',
        subjectCode: 'INSYA',
        lecturerId: 'L1',
        lecturerName: 'أ. زيد',
        period: 'UAS_SEM1',
        semester: 1,
        isRemidi: false,
        status: 'DRAFT',
        instructionText: '',
        durationText: '90 دقيقة',
        questions: [],
        updatedAt: ''
      }
    ];
    const enriched = getExamPaperForSubject('1447', '1447_T1_M_INSYA', 'UAS_SEM1');
    expect(enriched?.isMultiLecturerGroup).toBe(true);
    expect(enriched?.displayLecturerName).toBe(MULTI_LECTURER_LABEL);
    expect(enriched?.lecturerId).toBe('L1');
  });

  it('keeps unsubmitted lecturer drafts private from Admin until final submission or unlock approval', () => {
    expect(isPrivateLecturerDraft(null)).toBe(false);
    expect(isPrivateLecturerDraft({ status: 'DRAFT' })).toBe(true);
    expect(isPrivateLecturerDraft({ status: 'DRAFT', editRequestStatus: 'REJECTED' })).toBe(true);
    expect(isPrivateLecturerDraft({ status: 'DRAFT', editRequestStatus: 'APPROVED' })).toBe(false);
    expect(isPrivateLecturerDraft({ status: 'DRAFT', isAdminDraft: true })).toBe(false);
    expect(isPrivateLecturerDraft({ status: 'SUBMITTED' })).toBe(false);
    expect(isPrivateLecturerDraft({ status: 'REVISION' })).toBe(false);
    expect(isPrivateLecturerDraft({ status: 'RESUBMITTED' })).toBe(false);
    expect(isPrivateLecturerDraft({ status: 'APPROVED' })).toBe(false);
  });
});


