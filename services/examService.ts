import {
  ExamPaperRecord,
  ExamPaperStatus,
  ExamPeriodType,
  ExamSettings,
  SubjectView
} from '../types';
import {
  getEffectiveClassSubjectLecturer,
  isMultiLecturerClassSubject,
  MULTI_LECTURER_LABEL
} from './academicService';
import { enqueueMutation } from './apiClient';
import { normalizeGender, safeString } from './roleHelpers';
import {
  DEFAULT_EXAM_DURATION,
  DEFAULT_EXAM_INSTRUCTION,
  LEGACY_DEFAULT_EXAM_INSTRUCTION,
  normalizeExamSettingsObject,
  notifyListeners,
  store
} from './store';

export { DEFAULT_EXAM_DURATION, DEFAULT_EXAM_INSTRUCTION, LEGACY_DEFAULT_EXAM_INSTRUCTION };

export const getExamPaperId = (yearId: string, classSubjectId: string, period: ExamPeriodType): string =>
  `EXAMPAPER_${safeString(yearId)}_${safeString(classSubjectId)}_${period}`;

export const isPrivateLecturerDraft = (
  paper?: Pick<ExamPaperRecord, 'status' | 'editRequestStatus' | 'isAdminDraft'> | null
): boolean => {
  if (!paper) return false;
  return paper.status === 'DRAFT' && paper.editRequestStatus !== 'APPROVED' && !paper.isAdminDraft;
};

export const getExamSettings = (yearId: string): ExamSettings => {
  const cleanYear = safeString(yearId);
  if (!cleanYear) {
    return {
      academicYearId: '',
      isUasSem1Open: true,
      isUasSem2Open: true,
      isRemidiSem1Open: true,
      isRemidiSem2Open: true,
      defaultDurationText: DEFAULT_EXAM_DURATION,
      defaultInstructionText: DEFAULT_EXAM_INSTRUCTION
    };
  }
  if (!store.examSettings[cleanYear]) {
    store.examSettings[cleanYear] = {
      academicYearId: cleanYear,
      isUasSem1Open: true,
      isUasSem2Open: true,
      isRemidiSem1Open: true,
      isRemidiSem2Open: true,
      defaultDurationText: DEFAULT_EXAM_DURATION,
      defaultInstructionText: DEFAULT_EXAM_INSTRUCTION
    };
  }
  return store.examSettings[cleanYear];
};

export const isExamPeriodInputOpen = (yearId: string, period: ExamPeriodType): boolean => {
  const s = getExamSettings(yearId);
  switch (period) {
    case 'UAS_SEM1':
      return s.isUasSem1Open;
    case 'UAS_SEM2':
      return s.isUasSem2Open;
    case 'REMIDI_SEM1':
      return s.isRemidiSem1Open;
    case 'REMIDI_SEM2':
      return s.isRemidiSem2Open;
    default:
      return true;
  }
};

export const saveExamSettings = async (settings: ExamSettings): Promise<void> => {
  const normalized = normalizeExamSettingsObject({
    ...settings,
    updatedAt: new Date().toISOString()
  });
  if (!normalized.academicYearId) return;

  store.examSettings[normalized.academicYearId] = normalized;
  notifyListeners();

  const spreadsheetRow = {
    id: `EXAMSETTINGS_${normalized.academicYearId}`,
    academicYearId: normalized.academicYearId,
    classId: 'SYSTEM_EXAM_SETTINGS',
    classSubjectId: 'SYSTEM_EXAM_SETTINGS',
    studentId: 'ADMIN',
    semester: 1,
    initialScore: 0,
    remidiScore: '',
    isEligible: true,
    notes: JSON.stringify(normalized),
    updatedAt: normalized.updatedAt
  };

  await enqueueMutation('SAVE_REMIDI_RECORDS', [spreadsheetRow]);
};

export const toggleExamPeriodAccess = async (
  yearId: string,
  period: ExamPeriodType,
  isOpen: boolean
): Promise<void> => {
  const current = { ...getExamSettings(yearId) };
  if (period === 'UAS_SEM1') current.isUasSem1Open = isOpen;
  else if (period === 'UAS_SEM2') current.isUasSem2Open = isOpen;
  else if (period === 'REMIDI_SEM1') current.isRemidiSem1Open = isOpen;
  else if (period === 'REMIDI_SEM2') current.isRemidiSem2Open = isOpen;
  await saveExamSettings(current);
};

export const extractGoogleDocIdFromInput = (input: string): string => {
  const trimmed = safeString(input);
  if (!trimmed) return '';
  const match = trimmed.match(/\/d\/([a-zA-Z0-9-_]{15,})/);
  return match && match[1] ? match[1] : trimmed;
};

const enrichExamPaperMetadata = (paper: ExamPaperRecord): ExamPaperRecord => {
  const cs = store.classSubjects.find((x) => x.id === paper.classSubjectId);
  const cls = store.classes.find((c) => c.id === (cs?.classId || paper.classId));
  const master = store.masterSubjects.find((m) => m.id === cs?.masterSubjectId);
  const semester: 1 | 2 =
    paper.period === 'UAS_SEM2' || paper.period === 'REMIDI_SEM2' || paper.semester === 2 ? 2 : 1;
  const lecturerId = cs ? getEffectiveClassSubjectLecturer(cs, semester) : paper.lecturerId;
  const lecturer = store.users.find((u) => u.id === lecturerId);
  const lecturerName = lecturer ? lecturer.name : paper.lecturerName;
  const isMultiLecturerGroup = cs ? isMultiLecturerClassSubject(cs.id) : Boolean(paper.isMultiLecturerGroup);

  return {
    ...paper,
    classId: cls ? cls.id : paper.classId,
    className: cls ? cls.name : paper.className,
    classGender: cls ? normalizeGender(cls.gender) : paper.classGender,
    subjectName: master ? master.name : paper.subjectName,
    subjectCode: master ? master.id : paper.subjectCode,
    lecturerId,
    lecturerName,
    isMultiLecturerGroup,
    displayLecturerName: isMultiLecturerGroup ? MULTI_LECTURER_LABEL : lecturerName
  };
};

export const getLecturerExamSubjects = (
  lecturerId: string,
  yearId: string,
  period: ExamPeriodType
): SubjectView[] => {
  const semester: 1 | 2 = period === 'UAS_SEM2' || period === 'REMIDI_SEM2' ? 2 : 1;
  const classesInYear = store.classes.filter((c) => c.academicYearId === yearId);
  const classMap = new Map(classesInYear.map((c) => [c.id, c]));
  const masterMap = new Map(store.masterSubjects.map((m) => [m.id, m]));

  return store.classSubjects
    .filter((cs) => {
      if (!classMap.has(cs.classId)) return false;
      return getEffectiveClassSubjectLecturer(cs, semester) === lecturerId;
    })
    .map((cs) => {
      const cls = classMap.get(cs.classId);
      const master = masterMap.get(cs.masterSubjectId);
      return {
        id: cs.id,
        masterSubjectId: cs.masterSubjectId,
        subjectName: master ? master.name : cs.masterSubjectId,
        subjectCode: master ? master.id : cs.masterSubjectId,
        sks: master ? master.sks : 0,
        className: cls ? cls.name : 'Unknown Class',
        classId: cs.classId,
        lecturerId: getEffectiveClassSubjectLecturer(cs, semester),
        lecturerIdSem2: cs.lecturerIdSem2,
        academicYearId: yearId,
        status: cs.status,
        isMultiLecturerGroup: isMultiLecturerClassSubject(cs.id)
      };
    });
};

export const getExamPapersByYear = (yearId: string, period?: ExamPeriodType): ExamPaperRecord[] => {
  const cleanYear = safeString(yearId);
  return store.examPapers
    .filter((p) => p.academicYearId === cleanYear && (!period || p.period === period))
    .map(enrichExamPaperMetadata);
};

export const getExamPaperForSubject = (
  yearId: string,
  classSubjectId: string,
  period: ExamPeriodType
): ExamPaperRecord | null => {
  const targetId = getExamPaperId(yearId, classSubjectId, period);
  const found = store.examPapers.find(
    (p) =>
      p.id === targetId ||
      (p.academicYearId === yearId && p.classSubjectId === classSubjectId && p.period === period)
  );
  return found ? enrichExamPaperMetadata(found) : null;
};

const buildSpreadsheetRowForExamPaper = (paper: ExamPaperRecord) => ({
  id: paper.id,
  academicYearId: paper.academicYearId,
  classId: paper.classId,
  classSubjectId: paper.classSubjectId,
  studentId: paper.lecturerId,
  semester: paper.semester,
  initialScore: paper.questions.length,
  remidiScore: '',
  isEligible: paper.status === 'APPROVED',
  notes: JSON.stringify(paper),
  updatedAt: paper.updatedAt
});

export const saveExamPaper = async (paperInput: ExamPaperRecord): Promise<ExamPaperRecord> => {
  const nowIso = new Date().toISOString();
  const id = paperInput.id || getExamPaperId(paperInput.academicYearId, paperInput.classSubjectId, paperInput.period);
  const semester: 1 | 2 = paperInput.period === 'UAS_SEM2' || paperInput.period === 'REMIDI_SEM2' ? 2 : 1;
  const isRemidi = paperInput.period === 'REMIDI_SEM1' || paperInput.period === 'REMIDI_SEM2';

  const existingIdx = store.examPapers.findIndex((p) => p.id === id);
  const existing = existingIdx !== -1 ? store.examPapers[existingIdx] : null;

  const wasUnderRevision = Boolean(
    existing &&
      (existing.status === 'REVISION' ||
        existing.status === 'RESUBMITTED' ||
        existing.revisionNotes ||
        existing.previousRevisionNotes)
  );

  let effectiveStatus: ExamPaperStatus = paperInput.status;
  if (paperInput.status === 'SUBMITTED' && wasUnderRevision) {
    effectiveStatus = 'RESUBMITTED';
  }

  const preservedPreviousNotes =
    paperInput.previousRevisionNotes ||
    existing?.revisionNotes ||
    existing?.previousRevisionNotes ||
    paperInput.revisionNotes ||
    undefined;

  const isFinalizingSubmission =
    effectiveStatus === 'SUBMITTED' ||
    effectiveStatus === 'RESUBMITTED' ||
    effectiveStatus === 'APPROVED';

  const enriched = enrichExamPaperMetadata({
    ...paperInput,
    id,
    semester,
    isRemidi,
    status: effectiveStatus,
    isAdminDraft: isFinalizingSubmission ? undefined : paperInput.isAdminDraft ? true : undefined,
    previousRevisionNotes: preservedPreviousNotes,
    editRequestStatus: isFinalizingSubmission
      ? undefined
      : paperInput.editRequestStatus ?? existing?.editRequestStatus,
    editRequestReason: isFinalizingSubmission
      ? undefined
      : paperInput.editRequestReason ?? existing?.editRequestReason,
    editRequestAt: isFinalizingSubmission
      ? undefined
      : paperInput.editRequestAt ?? existing?.editRequestAt,
    editRequestBy: isFinalizingSubmission
      ? undefined
      : paperInput.editRequestBy ?? existing?.editRequestBy,
    updatedAt: nowIso,
    submittedAt:
      effectiveStatus === 'SUBMITTED' || effectiveStatus === 'RESUBMITTED'
        ? paperInput.submittedAt || existing?.submittedAt || nowIso
        : paperInput.submittedAt || existing?.submittedAt,
    resubmittedAt:
      effectiveStatus === 'RESUBMITTED' ? nowIso : paperInput.resubmittedAt || existing?.resubmittedAt,
    approvedAt:
      effectiveStatus === 'APPROVED'
        ? paperInput.approvedAt || nowIso
        : paperInput.approvedAt || existing?.approvedAt,
    isPrintedInEnvelope:
      paperInput.isPrintedInEnvelope !== undefined
        ? paperInput.isPrintedInEnvelope
        : existing?.isPrintedInEnvelope,
    printedInEnvelopeAt:
      paperInput.printedInEnvelopeAt !== undefined
        ? paperInput.printedInEnvelopeAt
        : existing?.printedInEnvelopeAt
  });

  const previousSnapshot = existing ? { ...existing } : null;
  if (existingIdx !== -1) store.examPapers[existingIdx] = enriched;
  else store.examPapers.push(enriched);
  notifyListeners();

  try {
    await enqueueMutation('SAVE_REMIDI_RECORDS', [buildSpreadsheetRowForExamPaper(enriched)]);
    return enriched;
  } catch (err) {
    const rollbackIdx = store.examPapers.findIndex((p) => p.id === id);
    if (previousSnapshot) {
      if (rollbackIdx !== -1) store.examPapers[rollbackIdx] = previousSnapshot;
      else store.examPapers.push(previousSnapshot);
    } else if (rollbackIdx !== -1) {
      store.examPapers.splice(rollbackIdx, 1);
    }
    notifyListeners();
    throw err;
  }
};

export const updateExamPaperStatus = async (
  paperId: string,
  status: ExamPaperStatus,
  revisionNotes?: string
): Promise<void> => {
  const idx = store.examPapers.findIndex((p) => p.id === paperId);
  if (idx === -1) return;

  const nowIso = new Date().toISOString();
  const existing = store.examPapers[idx];
  const nextRevisionNotes =
    revisionNotes !== undefined ? safeString(revisionNotes) || undefined : existing.revisionNotes;

  const updated: ExamPaperRecord = {
    ...existing,
    status,
    revisionNotes: nextRevisionNotes,
    previousRevisionNotes:
      status === 'REVISION' && nextRevisionNotes
        ? nextRevisionNotes
        : existing.previousRevisionNotes || existing.revisionNotes,
    updatedAt: nowIso,
    submittedAt: status === 'SUBMITTED' ? nowIso : existing.submittedAt,
    resubmittedAt: status === 'RESUBMITTED' ? nowIso : existing.resubmittedAt,
    approvedAt: status === 'APPROVED' ? nowIso : existing.approvedAt,
    isPrintedInEnvelope: status === 'REVISION' ? false : existing.isPrintedInEnvelope
  };

  store.examPapers[idx] = updated;
  notifyListeners();
  await enqueueMutation('SAVE_REMIDI_RECORDS', [buildSpreadsheetRowForExamPaper(updated)]);
};

export const requestExamPaperEditUnlock = async (
  paperId: string,
  reason: string,
  requestedByName?: string
): Promise<ExamPaperRecord | null> => {
  const idx = store.examPapers.findIndex((p) => p.id === paperId);
  if (idx === -1) return null;

  const nowIso = new Date().toISOString();
  const existing = store.examPapers[idx];
  const updated: ExamPaperRecord = {
    ...existing,
    editRequestStatus: 'PENDING',
    editRequestReason: safeString(reason) || 'طلب فتح قفل تعديل الأسئلة',
    editRequestAt: nowIso,
    editRequestBy: safeString(requestedByName) || existing.lecturerName,
    updatedAt: nowIso
  };

  store.examPapers[idx] = updated;
  notifyListeners();
  await enqueueMutation('SAVE_REMIDI_RECORDS', [buildSpreadsheetRowForExamPaper(updated)]);
  return updated;
};

export const approveExamPaperEditUnlock = async (paperId: string): Promise<ExamPaperRecord | null> => {
  const idx = store.examPapers.findIndex((p) => p.id === paperId);
  if (idx === -1) return null;

  const nowIso = new Date().toISOString();
  const existing = store.examPapers[idx];
  const updated: ExamPaperRecord = {
    ...existing,
    status: 'DRAFT',
    editRequestStatus: 'APPROVED',
    isPrintedInEnvelope: false,
    updatedAt: nowIso
  };

  store.examPapers[idx] = updated;
  notifyListeners();
  await enqueueMutation('SAVE_REMIDI_RECORDS', [buildSpreadsheetRowForExamPaper(updated)]);
  return updated;
};

export const rejectExamPaperEditUnlock = async (paperId: string): Promise<ExamPaperRecord | null> => {
  const idx = store.examPapers.findIndex((p) => p.id === paperId);
  if (idx === -1) return null;

  const nowIso = new Date().toISOString();
  const existing = store.examPapers[idx];
  const updated: ExamPaperRecord = {
    ...existing,
    editRequestStatus: 'REJECTED',
    updatedAt: nowIso
  };

  store.examPapers[idx] = updated;
  notifyListeners();
  await enqueueMutation('SAVE_REMIDI_RECORDS', [buildSpreadsheetRowForExamPaper(updated)]);
  return updated;
};

export const bulkApproveExamPapers = async (paperIds: string[]): Promise<void> => {
  const idSet = new Set(paperIds);
  const nowIso = new Date().toISOString();
  const rowsToSync: any[] = [];

  store.examPapers = store.examPapers.map((p) => {
    if (!idSet.has(p.id)) return p;
    const updated: ExamPaperRecord = {
      ...p,
      status: 'APPROVED',
      updatedAt: nowIso,
      approvedAt: nowIso
    };
    rowsToSync.push(buildSpreadsheetRowForExamPaper(updated));
    return updated;
  });

  if (rowsToSync.length === 0) return;
  notifyListeners();
  await enqueueMutation('SAVE_REMIDI_RECORDS', rowsToSync);
};

export const toggleExamPaperEnvelopePrinted = async (
  paperId: string,
  isPrinted: boolean
): Promise<void> => {
  const idx = store.examPapers.findIndex((p) => p.id === paperId);
  if (idx === -1) return;

  const nowIso = new Date().toISOString();
  const existing = store.examPapers[idx];
  const updated: ExamPaperRecord = {
    ...existing,
    isPrintedInEnvelope: isPrinted,
    printedInEnvelopeAt: isPrinted ? nowIso : undefined,
    updatedAt: nowIso
  };

  store.examPapers[idx] = updated;
  notifyListeners();
  await enqueueMutation('SAVE_REMIDI_RECORDS', [buildSpreadsheetRowForExamPaper(updated)]);
};

export const bulkMarkExamPapersEnvelopePrinted = async (
  paperIds: string[],
  isPrinted = true
): Promise<void> => {
  const idSet = new Set(paperIds);
  const nowIso = new Date().toISOString();
  const rowsToSync: any[] = [];

  store.examPapers = store.examPapers.map((p) => {
    if (!idSet.has(p.id)) return p;
    const updated: ExamPaperRecord = {
      ...p,
      isPrintedInEnvelope: isPrinted,
      printedInEnvelopeAt: isPrinted ? nowIso : undefined,
      updatedAt: nowIso
    };
    rowsToSync.push(buildSpreadsheetRowForExamPaper(updated));
    return updated;
  });

  if (rowsToSync.length === 0) return;
  notifyListeners();
  await enqueueMutation('SAVE_REMIDI_RECORDS', rowsToSync);
};

const LECTURER_PHONE_STORAGE_KEY = 'SIAKAD_LECTURER_WA_PHONES_V1';

export const getLecturerWhatsAppPhone = (lecturerId: string): string => {
  try {
    const raw = localStorage.getItem(LECTURER_PHONE_STORAGE_KEY);
    if (!raw) return '';
    const map = JSON.parse(raw);
    return safeString(map[safeString(lecturerId)]);
  } catch {
    return '';
  }
};

export const saveLecturerWhatsAppPhone = (lecturerId: string, phone: string): void => {
  try {
    const raw = localStorage.getItem(LECTURER_PHONE_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[safeString(lecturerId)] = safeString(phone).replace(/[^0-9+]/g, '');
    localStorage.setItem(LECTURER_PHONE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore UI preference storage error
  }
};

export const getExamPeriodArabicLabel = (
  period: ExamPeriodType
): {
  examTypeLabel: string;
  semesterLabel: string;
  fullLabel: string;
  shortLabel: string;
} => {
  switch (period) {
    case 'UAS_SEM1':
      return {
        examTypeLabel: 'الامتحان النهائي',
        semesterLabel: 'الفصل الدراسي الأول',
        fullLabel: 'الامتحان النهائي - الفصل الدراسي الأول',
        shortLabel: 'نهائي ف1'
      };
    case 'UAS_SEM2':
      return {
        examTypeLabel: 'الامتحان النهائي',
        semesterLabel: 'الفصل الدراسي الثاني',
        fullLabel: 'الامتحان النهائي - الفصل الدراسي الثاني',
        shortLabel: 'نهائي ف2'
      };
    case 'REMIDI_SEM1':
      return {
        examTypeLabel: 'الاختبار التكميلي',
        semesterLabel: 'الفصل الدراسي الأول',
        fullLabel: 'الاختبار التكميلي - الفصل الدراسي الأول',
        shortLabel: 'تكميلي ف1'
      };
    case 'REMIDI_SEM2':
      return {
        examTypeLabel: 'الاختبار التكميلي',
        semesterLabel: 'الفصل الدراسي الثاني',
        fullLabel: 'الاختبار التكميلي - الفصل الدراسي الثاني',
        shortLabel: 'تكميلي ف2'
      };
  }
};
