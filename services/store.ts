import {
  AcademicYear,
  AdminWhatsAppSettings,
  Class,
  ClassSubject,
  EditRequestStatus,
  ExamEditRequestStatus,
  ExamPaperRecord,
  ExamPaperStatus,
  ExamPeriodType,
  ExamPoetryVerse,
  ExamQuestionItem,
  ExamSettings,
  GradeEditRequest,
  GradeInputType,
  GradeRecord,
  GradeStatus,
  MasterSubject,
  RemidiRecord,
  RemidiSettings,
  Role,
  StudentEnrollment,
  SubjectStudentLecturer,
  User,
  UserStatus
} from '../types';
import {
  apiGet,
  getLastWriteCompletedAt,
  getPendingWriteCount
} from './apiClient';
import {
  normalizeGender,
  normalizeWhatsAppPhone,
  parseExplicitRole,
  safeString
} from './roleHelpers';

export const DEFAULT_EXAM_INSTRUCTION = 'أجب عما يلي:';
export const LEGACY_DEFAULT_EXAM_INSTRUCTION = 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:';
export const DEFAULT_EXAM_DURATION = '90 دقيقة';

// Bersihkan seluruh sisa penyimpanan lokal mentah dari versi lama (termasuk tabel users/remidi/exam)
const LEGACY_STORAGE_KEYS = [
  'STAI_SIAKAD_DB_V1',
  'STAI_SIAKAD_OFFLINE_MODE',
  'STAI_LOCAL_DB',
  'STAI_SIAKAD_API_URL',
  'STAI_SIAKAD_SNAPSHOT_V2',
  'STAI_REMIDI_RECORDS_V3',
  'STAI_REMIDI_SETTINGS_V3',
  'STAI_EXAM_PAPERS_V1',
  'STAI_EXAM_SETTINGS_V1'
];

try {
  if (typeof window !== 'undefined') {
    LEGACY_STORAGE_KEYS.forEach((k) => window.localStorage?.removeItem(k));
    window.sessionStorage?.removeItem('STAI_SIAKAD_ACTIVE_USER_V1');
  }
} catch {
  // ignore storage errors
}

export interface SiakadStoreState {
  users: User[];
  academicYears: AcademicYear[];
  masterSubjects: MasterSubject[];
  classes: Class[];
  classSubjects: ClassSubject[];
  subjectStudentLecturers: SubjectStudentLecturer[];
  enrollments: StudentEnrollment[];
  grades: GradeRecord[];
  gradeEditRequests: GradeEditRequest[];
  remidiSettings: Record<string, RemidiSettings>;
  remidiRecords: RemidiRecord[];
  examSettings: Record<string, ExamSettings>;
  examPapers: ExamPaperRecord[];
  adminWaSettings: AdminWhatsAppSettings;
  timestamps: Record<string, number>;
  hydrated: boolean;
}

const createEmptyState = (): SiakadStoreState => ({
  users: [],
  academicYears: [],
  masterSubjects: [],
  classes: [],
  classSubjects: [],
  subjectStudentLecturers: [],
  enrollments: [],
  grades: [],
  gradeEditRequests: [],
  remidiSettings: {},
  remidiRecords: [],
  examSettings: {},
  examPapers: [],
  adminWaSettings: {
    adminPutraPhone: '',
    adminPutriPhone: '',
    adminSoalPutraPhone: '',
    adminSoalPutriPhone: ''
  },
  timestamps: {},
  hydrated: false
});

export const store: SiakadStoreState = createEmptyState();

type DataListener = () => void;
let listeners: DataListener[] = [];
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let isSyncing = false;
let isSyncActive = false;
let currentSyncRole: Role | null = null;
let lastSyncCompletedAt = 0;
let visibilityListenerAttached = false;

export const subscribeToData = (listener: DataListener) => {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
};

export const notifyListeners = () => {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (err) {
      console.error('Store listener error:', err);
    }
  });
};

export const resetStore = () => {
  stopRealtimeSync();
  const empty = createEmptyState();
  Object.assign(store, empty);
  currentSyncRole = null;
  lastSyncCompletedAt = 0;
  notifyListeners();
};

export const setSyncUserRole = (role: Role | null) => {
  currentSyncRole = role;
  if (isSyncActive) {
    scheduleNextSync();
  }
};

export const hasWarmLocalSnapshot = (): boolean => store.hydrated;

// --- PURE ENTITY MAPPERS ---
const deduplicateById = <T extends { id: string }>(items: T[]): T[] => {
  const map = new Map<string, T>();
  items.forEach((item) => {
    if (item && item.id) {
      map.set(item.id, item);
    }
  });
  return Array.from(map.values());
};

const parseBoolean = (val: unknown): boolean => {
  if (val === true || val === 1 || val === '1') return true;
  if (typeof val === 'string') {
    const s = val.trim().toUpperCase();
    return s === 'TRUE' || s === 'YES' || s === '1' || s === 'AKTIF' || s === 'OPEN';
  }
  return false;
};

const parseBoolFlag = (v: unknown, defaultVal = true): boolean => {
  if (v === undefined || v === null || v === '') return defaultVal;
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  if (s === 'false' || s === '0' || s === 'no') return false;
  if (s === 'true' || s === '1' || s === 'yes') return true;
  return defaultVal;
};

export const resolveCanonicalUserId = (rawId: unknown): string => {
  const s = safeString(rawId);
  if (!s || store.users.length === 0) return s;
  if (store.users.some((u) => u.id === s)) return s;
  const padded = `0${s}`;
  const foundPadded = store.users.find((u) => u.id === padded);
  return foundPadded ? foundPadded.id : s;
};

export const cleanUserData = (raw: any[]): User[] => {
  if (!Array.isArray(raw)) return [];
  return deduplicateById(
    raw
      .filter((u) => u && (u.id || u.name))
      .map((u) => {
        const parsedRole = parseExplicitRole(u.role);
        const normalizedGender =
          parsedRole === Role.ADMIN_PUTRI || parsedRole === Role.ADMIN_SOAL_PUTRI
            ? 'FEMALE'
            : parsedRole === Role.ADMIN_SOAL
              ? 'MALE'
              : normalizeGender(u.gender || u.Gender);
        return {
          id: safeString(u.id),
          name: safeString(u.name),
          role: parsedRole,
          status: (safeString(u.status).toUpperCase() || UserStatus.ACTIVE) as UserStatus,
          gender: normalizedGender,
          mustChangePassword: Boolean(u.mustChangePassword)
        };
      })
  );
};

export const cleanMasterSubjects = (raw: any[]): MasterSubject[] => {
  if (!Array.isArray(raw)) return [];
  return deduplicateById(
    raw
      .filter((s) => s && (s.id || s.name))
      .map((s) => ({
        id: safeString(s.id || s.name),
        name: safeString(s.name || s.id),
        sks: Number(s.sks) || 0
      }))
  );
};

export const cleanAcademicYears = (raw: any[]): AcademicYear[] => {
  if (!Array.isArray(raw)) return [];
  return deduplicateById(
    raw
      .filter((y) => y && y.id)
      .map((y) => ({
        id: safeString(y.id),
        name: safeString(y.name),
        isActive: parseBoolean(y.isActive),
        startDate: safeString(y.startDate),
        isSem1Active: parseBoolean(y.isSem1Active),
        isSem2Active: parseBoolean(y.isSem2Active)
      }))
  );
};

export const cleanClasses = (raw: any[]): Class[] => {
  if (!Array.isArray(raw)) return [];
  return deduplicateById(
    raw
      .filter((c) => c && c.id && safeString(c.id) !== '')
      .map((c) => ({
        id: safeString(c.id),
        academicYearId: safeString(c.academicYearId),
        name: safeString(c.name),
        gender: normalizeGender(c.gender || c.Gender)
      }))
  );
};

export const cleanClassSubjects = (raw: any[]): ClassSubject[] => {
  if (!Array.isArray(raw)) return [];
  return deduplicateById(
    raw
      .filter((cs) => cs && cs.id)
      .map((cs) => {
        const lec1 = resolveCanonicalUserId(cs.lecturerId);
        const rawLec2 = resolveCanonicalUserId(cs.lecturerIdSem2);
        const lec2 = rawLec2 && rawLec2.toLowerCase() !== lec1.toLowerCase() ? rawLec2 : undefined;
        return {
          id: safeString(cs.id),
          classId: safeString(cs.classId),
          masterSubjectId: safeString(cs.masterSubjectId),
          lecturerId: lec1,
          lecturerIdSem2: lec2,
          status: (safeString(cs.status).toUpperCase() || GradeStatus.DRAFT) as GradeStatus
        };
      })
  );
};

export const cleanSubjectStudentLecturers = (raw: any[]): SubjectStudentLecturer[] => {
  if (!Array.isArray(raw)) return [];
  return deduplicateById(
    raw
      .filter((r) => r && r.classSubjectId && r.enrollmentId && r.lecturerId)
      .map((r) => {
        const csId = safeString(r.classSubjectId);
        const enrId = safeString(r.enrollmentId);
        const lec1 = resolveCanonicalUserId(r.lecturerId);
        const rawLec2 = resolveCanonicalUserId(r.lecturerIdSem2);
        const lec2 = rawLec2 && rawLec2.toLowerCase() !== lec1.toLowerCase() ? rawLec2 : undefined;
        return {
          id: safeString(r.id) || `SSL_${csId}_${enrId}`,
          academicYearId: safeString(r.academicYearId),
          masterSubjectId: safeString(r.masterSubjectId),
          classSubjectId: csId,
          enrollmentId: enrId,
          studentId: resolveCanonicalUserId(r.studentId),
          lecturerId: lec1,
          lecturerIdSem2: lec2,
          updatedAt: safeString(r.updatedAt) || undefined
        };
      })
  );
};

export const cleanEnrollments = (raw: any[]): StudentEnrollment[] => {
  if (!Array.isArray(raw)) return [];
  return deduplicateById(
    raw
      .filter((e) => e && e.studentId && e.classId)
      .map((e, idx) => ({
        id: safeString(e.id) || `${safeString(e.classId)}_${safeString(e.studentId)}_${idx}`,
        studentId: resolveCanonicalUserId(e.studentId),
        classId: safeString(e.classId)
      }))
  );
};

export const cleanGrades = (raw: any[]): GradeRecord[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((g) => g && g.enrollmentId)
    .map((g) => {
      const s1Uts = Number(g.sem1_uts) || 0;
      const s1Uas = Number(g.sem1_uas) || 0;
      let s1Type: GradeInputType = safeString(g.sem1_input_type).toUpperCase() === 'DIRECT' ? 'DIRECT' : 'COMPONENT';
      let s1Sub =
        g.sem1_submitted === true ||
        String(g.sem1_submitted).toUpperCase() === 'TRUE' ||
        g.sem1_submitted === 1 ||
        s1Uts > 0 ||
        s1Uas > 0;
      let s2Uts = Number(g.sem2_uts) || 0;
      let s2Uas = Number(g.sem2_uas) || 0;
      let s2Type: GradeInputType = safeString(g.sem2_input_type).toUpperCase() === 'DIRECT' ? 'DIRECT' : 'COMPONENT';
      let s2Sub =
        g.sem2_submitted === true ||
        String(g.sem2_submitted).toUpperCase() === 'TRUE' ||
        g.sem2_submitted === 1 ||
        s2Uts > 0 ||
        s2Uas > 0;

      if (typeof g.sem2_uts === 'string' && (g.sem2_uts === 'COMPONENT' || g.sem2_uts === 'DIRECT')) {
        s1Type = g.sem2_uts as GradeInputType;
        s1Sub = g.sem2_uas === true || String(g.sem2_uas).toUpperCase() === 'TRUE' || g.sem2_uas === 1;
        s2Uts = Number(g['']) || 0;
        s2Uas = Number(g.sem2_uas_real) || 0;
        s2Type = 'COMPONENT';
        s2Sub = Boolean(g.sem2_submitted);
      } else if (
        (typeof g.sem2_uas === 'string' &&
          (g.sem2_uas.toUpperCase() === 'COMPONENT' || g.sem2_uas.toUpperCase() === 'DIRECT')) ||
        typeof g.sem1_input_type === 'boolean' ||
        safeString(g.sem1_input_type).toUpperCase() === 'TRUE' ||
        safeString(g.sem1_input_type).toUpperCase() === 'FALSE'
      ) {
        s1Type = safeString(g.sem2_uas).toUpperCase() === 'DIRECT' ? 'DIRECT' : 'COMPONENT';
        s1Sub =
          g.sem1_input_type === true ||
          String(g.sem1_input_type).toUpperCase() === 'TRUE' ||
          g.sem1_input_type === 1 ||
          s1Uts > 0 ||
          s1Uas > 0;
        s2Uts = Number(g.sem1_submitted) || 0;
        s2Uas = Number(g.sem2_uts) || 0;
        s2Type = safeString(g.sem2_uas).toUpperCase() === 'DIRECT' ? 'DIRECT' : 'COMPONENT';
        s2Sub =
          g.sem2_input_type === true ||
          String(g.sem2_input_type).toUpperCase() === 'TRUE' ||
          g.sem2_input_type === 1 ||
          s2Uts > 0 ||
          s2Uas > 0;
      }

      return {
        enrollmentId: safeString(g.enrollmentId),
        classSubjectId: safeString(g.classSubjectId),
        sem1_uts: s1Uts,
        sem1_uas: s1Uas,
        sem1_input_type: s1Type,
        sem1_submitted: s1Sub,
        sem2_uts: s2Uts,
        sem2_uas: s2Uas,
        sem2_input_type: s2Type,
        sem2_submitted: s2Sub
      };
    });
};

export const cleanGradeEditRequests = (raw: any[]): GradeEditRequest[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r) => r && (r.id || r.classSubjectId))
    .map((r) => ({
      id: safeString(r.id),
      classSubjectId: safeString(r.classSubjectId),
      lecturerId: resolveCanonicalUserId(r.lecturerId),
      academicYearId: safeString(r.academicYearId),
      semester: (Number(r.semester) === 2 ? 2 : 1) as 1 | 2,
      isRemidi:
        Boolean(r.isRemidi) ||
        String(r.id).includes('_REMIDI_') ||
        String(r.semester) === 'REMIDI' ||
        String(r.notes || '').includes('تكميلي') ||
        String(r.notes || '').includes('Remidi'),
      status: (safeString(r.status).toUpperCase() || 'PENDING') as EditRequestStatus,
      requestedAt: safeString(r.requestedAt) || new Date().toISOString(),
      respondedAt: safeString(r.respondedAt) || undefined,
      notes: safeString(r.notes) || undefined
    }));
};

export const normalizeExamInstructionValue = (val: unknown): string => {
  const s = safeString(val);
  if (!s || s === LEGACY_DEFAULT_EXAM_INSTRUCTION) {
    return DEFAULT_EXAM_INSTRUCTION;
  }
  return s;
};

export const normalizeExamSettingsObject = (raw: any): ExamSettings => ({
  academicYearId: safeString(raw?.academicYearId),
  isUasSem1Open: parseBoolFlag(raw?.isUasSem1Open, true),
  isUasSem2Open: parseBoolFlag(raw?.isUasSem2Open, true),
  isRemidiSem1Open: parseBoolFlag(raw?.isRemidiSem1Open, true),
  isRemidiSem2Open: parseBoolFlag(raw?.isRemidiSem2Open, true),
  googleDocTemplateId: safeString(raw?.googleDocTemplateId) || undefined,
  defaultDurationText: safeString(raw?.defaultDurationText) || DEFAULT_EXAM_DURATION,
  defaultInstructionText: normalizeExamInstructionValue(raw?.defaultInstructionText),
  updatedAt: safeString(raw?.updatedAt) || new Date().toISOString()
});

export const parseExamPaperFromRowOrObject = (raw: any): ExamPaperRecord | null => {
  if (!raw) return null;
  try {
    let source = raw;
    if (typeof raw.notes === 'string' && raw.notes.trim().startsWith('{')) {
      source = JSON.parse(raw.notes.trim());
    } else if (typeof raw.questionsJson === 'string' && raw.questionsJson.trim().startsWith('[')) {
      source = { ...raw, questions: JSON.parse(raw.questionsJson.trim()) };
    }

    const id = safeString(source.id || raw.id);
    const classSubjectId = safeString(source.classSubjectId || raw.classSubjectId);
    const academicYearId = safeString(source.academicYearId || raw.academicYearId);
    if (!id || !classSubjectId) return null;

    const periodRaw = safeString(source.period).toUpperCase();
    const period: ExamPeriodType =
      periodRaw === 'UAS_SEM1' ||
      periodRaw === 'UAS_SEM2' ||
      periodRaw === 'REMIDI_SEM1' ||
      periodRaw === 'REMIDI_SEM2'
        ? (periodRaw as ExamPeriodType)
        : Number(source.semester) === 2
          ? 'UAS_SEM2'
          : 'UAS_SEM1';

    const statusRaw = safeString(source.status).toUpperCase();
    const hasPreviousRevision = Boolean(
      safeString(source.previousRevisionNotes) ||
        safeString(source.resubmittedAt) ||
        (statusRaw === 'SUBMITTED' && safeString(source.revisionNotes))
    );
    const status: ExamPaperStatus =
      statusRaw === 'DRAFT' ||
      statusRaw === 'SUBMITTED' ||
      statusRaw === 'REVISION' ||
      statusRaw === 'RESUBMITTED' ||
      statusRaw === 'APPROVED'
        ? statusRaw === 'SUBMITTED' && hasPreviousRevision
          ? 'RESUBMITTED'
          : (statusRaw as ExamPaperStatus)
        : 'DRAFT';

    const questions: ExamQuestionItem[] = Array.isArray(source.questions)
      ? source.questions.map((q: any, idx: number) => ({
          id: safeString(q?.id) || `Q_${idx + 1}`,
          questionText: safeString(q?.questionText),
          poetryVerses: Array.isArray(q?.poetryVerses)
            ? q.poetryVerses
                .map((v: any, vIdx: number) => ({
                  id: safeString(v?.id) || `V_${vIdx + 1}`,
                  firstHemistich: safeString(v?.firstHemistich),
                  secondHemistich: safeString(v?.secondHemistich)
                }))
                .filter((v: ExamPoetryVerse) => v.firstHemistich.length > 0 || v.secondHemistich.length > 0)
            : [],
          subPoints: Array.isArray(q?.subPoints)
            ? q.subPoints.map((sp: any) => safeString(sp)).filter((sp: string) => sp.length > 0)
            : [],
          subPointStyle: q?.subPointStyle === 'NUMERIC' ? 'NUMERIC' : 'ABJAD'
        }))
      : [];

    const semester: 1 | 2 = period === 'UAS_SEM2' || period === 'REMIDI_SEM2' ? 2 : 1;
    const isRemidi = period === 'REMIDI_SEM1' || period === 'REMIDI_SEM2';
    const editReqStatusRaw = safeString(source.editRequestStatus).toUpperCase();
    const editRequestStatus: ExamEditRequestStatus | undefined =
      editReqStatusRaw === 'PENDING' ||
      editReqStatusRaw === 'APPROVED' ||
      editReqStatusRaw === 'REJECTED'
        ? (editReqStatusRaw as ExamEditRequestStatus)
        : undefined;

    return {
      id,
      academicYearId,
      classId: safeString(source.classId || raw.classId),
      className: safeString(source.className),
      classGender: normalizeGender(source.classGender),
      classSubjectId,
      subjectName: safeString(source.subjectName),
      subjectCode: safeString(source.subjectCode),
      lecturerId: resolveCanonicalUserId(source.lecturerId || raw.studentId),
      lecturerName: safeString(source.lecturerName),
      period,
      semester,
      isRemidi,
      status,
      isAdminDraft: source.isAdminDraft === true ? true : undefined,
      instructionText: normalizeExamInstructionValue(source.instructionText),
      durationText: safeString(source.durationText) || DEFAULT_EXAM_DURATION,
      questions,
      revisionNotes: safeString(source.revisionNotes) || undefined,
      previousRevisionNotes: safeString(source.previousRevisionNotes || source.revisionNotes) || undefined,
      editRequestStatus,
      editRequestReason: safeString(source.editRequestReason) || undefined,
      editRequestAt: safeString(source.editRequestAt) || undefined,
      editRequestBy: safeString(source.editRequestBy) || undefined,
      updatedAt: safeString(source.updatedAt || raw.updatedAt) || new Date().toISOString(),
      submittedAt: safeString(source.submittedAt) || undefined,
      resubmittedAt: safeString(source.resubmittedAt) || undefined,
      approvedAt: safeString(source.approvedAt) || undefined,
      isPrintedInEnvelope: Boolean(source.isPrintedInEnvelope),
      printedInEnvelopeAt: safeString(source.printedInEnvelopeAt) || undefined
    };
  } catch {
    return null;
  }
};

export const normalizeAdminWhatsAppSettings = (raw?: any): AdminWhatsAppSettings => ({
  adminPutraPhone: normalizeWhatsAppPhone(raw?.adminPutraPhone),
  adminPutriPhone: normalizeWhatsAppPhone(raw?.adminPutriPhone),
  adminSoalPutraPhone: normalizeWhatsAppPhone(raw?.adminSoalPutraPhone),
  adminSoalPutriPhone: normalizeWhatsAppPhone(raw?.adminSoalPutriPhone),
  updatedAt: raw?.updatedAt ? String(raw.updatedAt) : undefined
});

const parseAdminWhatsAppFromServer = (raw: any): AdminWhatsAppSettings | null => {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    if (raw.length === 0) return null;
    const obj: Record<string, string> = {};
    let latestUpdatedAt = '';
    raw.forEach((row: any) => {
      const key = safeString(row?.key);
      if (
        key === 'adminPutraPhone' ||
        key === 'adminPutriPhone' ||
        key === 'adminSoalPutraPhone' ||
        key === 'adminSoalPutriPhone'
      ) {
        obj[key] = safeString(row?.phone);
        const upd = safeString(row?.updatedAt);
        if (upd && (!latestUpdatedAt || upd > latestUpdatedAt)) {
          latestUpdatedAt = upd;
        }
      }
    });
    if (latestUpdatedAt) obj.updatedAt = latestUpdatedAt;
    return normalizeAdminWhatsAppSettings(obj);
  }
  if (typeof raw === 'object') {
    return normalizeAdminWhatsAppSettings(raw);
  }
  return null;
};

export const applyServerAdminWhatsApp = (raw: any): boolean => {
  const parsed = parseAdminWhatsAppFromServer(raw);
  if (!parsed) return false;
  if (JSON.stringify(store.adminWaSettings) !== JSON.stringify(parsed)) {
    store.adminWaSettings = parsed;
    return true;
  }
  return false;
};

export const applyServerRemidiData = (
  remidiSettingsRaw?: any[],
  remidiRecordsRaw?: any[],
  examSettingsRaw?: any[],
  examQuestionsRaw?: any[]
): boolean => {
  let changed = false;

  if (Array.isArray(remidiSettingsRaw)) {
    remidiSettingsRaw.forEach((s: any) => {
      if (s?.academicYearId) {
        const yId = String(s.academicYearId);
        const nextSetting: RemidiSettings = {
          academicYearId: yId,
          isInputOpen: s.isInputOpen === true || s.isInputOpen === 'TRUE' || s.isInputOpen === 'true',
          isPublished: s.isPublished === true || s.isPublished === 'TRUE' || s.isPublished === 'true'
        };
        if (JSON.stringify(store.remidiSettings[yId]) !== JSON.stringify(nextSetting)) {
          store.remidiSettings[yId] = nextSetting;
          changed = true;
        }
      }
    });
  }

  if (Array.isArray(examSettingsRaw)) {
    examSettingsRaw.forEach((es: any) => {
      if (es?.academicYearId) {
        const yId = String(es.academicYearId).trim();
        const parsed = normalizeExamSettingsObject(es);
        if (JSON.stringify(store.examSettings[yId]) !== JSON.stringify(parsed)) {
          store.examSettings[yId] = parsed;
          changed = true;
        }
      }
    });
  }

  if (Array.isArray(examQuestionsRaw)) {
    const paperMap = new Map(store.examPapers.map((p) => [p.id, p]));
    examQuestionsRaw.forEach((rawPaper: any) => {
      const parsed = parseExamPaperFromRowOrObject(rawPaper);
      if (parsed && parsed.id) {
        if (JSON.stringify(paperMap.get(parsed.id)) !== JSON.stringify(parsed)) {
          paperMap.set(parsed.id, parsed);
          changed = true;
        }
      }
    });
    store.examPapers = Array.from(paperMap.values());
  }

  if (Array.isArray(remidiRecordsRaw)) {
    const pureRemidiRows: any[] = [];
    const paperMap = new Map<string, ExamPaperRecord>();

    remidiRecordsRaw.forEach((r: any) => {
      const rowId = String(r?.id || '').trim();
      if (!rowId) return;

      if (rowId.startsWith('EXAMPAPER_')) {
        const parsed = parseExamPaperFromRowOrObject(r);
        if (parsed && parsed.id) {
          paperMap.set(parsed.id, parsed);
        }
      } else if (rowId.startsWith('EXAMSETTINGS_')) {
        try {
          const rawNotes = safeString(r.notes);
          if (rawNotes.startsWith('{')) {
            const parsed = normalizeExamSettingsObject(JSON.parse(rawNotes));
            if (parsed.academicYearId) {
              if (JSON.stringify(store.examSettings[parsed.academicYearId]) !== JSON.stringify(parsed)) {
                store.examSettings[parsed.academicYearId] = parsed;
                changed = true;
              }
            }
          }
        } catch {
          // ignore malformed setting row
        }
      } else if (rowId !== 'ADMIN_WA_SETTINGS_GLOBAL') {
        pureRemidiRows.push(r);
      }
    });

    const nextPapers = Array.from(paperMap.values());
    if (JSON.stringify(store.examPapers) !== JSON.stringify(nextPapers)) {
      store.examPapers = nextPapers;
      changed = true;
    }

    const userMap = new Map(store.users.map((u) => [u.id, u]));
    const classMap = new Map(store.classes.map((c) => [c.id, c]));
    const csMap = new Map(store.classSubjects.map((cs) => [cs.id, cs]));
    const masterMap = new Map(store.masterSubjects.map((m) => [m.id, m]));
    const existingMap = new Map(store.remidiRecords.map((r) => [r.id, r]));

    pureRemidiRows.forEach((srv: any) => {
      const rid = safeString(srv.id);
      if (!rid) return;
      const prev = existingMap.get(rid);
      const studentId = resolveCanonicalUserId(srv.studentId);
      const student = userMap.get(studentId);
      const cls = classMap.get(safeString(srv.classId));
      const csIdStr = safeString(srv.classSubjectId);
      const cs = csMap.get(csIdStr);
      const master = cs ? masterMap.get(cs.masterSubjectId) : undefined;
      const semNum: 1 | 2 = Number(srv.semester) === 2 ? 2 : 1;
      const sslMatch = store.subjectStudentLecturers.find(
        (ssl) => ssl.classSubjectId === csIdStr && ssl.studentId === studentId
      );
      const resolvedLecId = sslMatch
        ? (semNum === 2 && sslMatch.lecturerIdSem2 ? sslMatch.lecturerIdSem2 : sslMatch.lecturerId)
        : cs
          ? (semNum === 2 && cs.lecturerIdSem2 ? cs.lecturerIdSem2 : cs.lecturerId)
          : prev?.lecturerId || '';
      const lecturer = resolvedLecId ? userMap.get(resolvedLecId) : undefined;

      const merged: RemidiRecord = {
        id: rid,
        academicYearId: safeString(srv.academicYearId),
        classId: safeString(srv.classId),
        className: cls?.name || prev?.className || '',
        classSubjectId: csIdStr,
        subjectName: master?.name || prev?.subjectName || 'مقرر دراسي',
        subjectCode: master?.id || cs?.masterSubjectId || prev?.subjectCode || '',
        studentId,
        studentName: student?.name || prev?.studentName || studentId,
        gender: student ? normalizeGender(student.gender) : prev?.gender || 'MALE',
        lecturerId: resolvedLecId,
        lecturerName: lecturer?.name || prev?.lecturerName || '',
        semester: semNum,
        initialScore: Number(srv.initialScore) || prev?.initialScore || 0,
        remidiScore:
          srv.remidiScore !== undefined && srv.remidiScore !== '' && srv.remidiScore !== null
            ? Number(srv.remidiScore)
            : prev?.remidiScore,
        isEligible: srv.isEligible === true || srv.isEligible === 'TRUE' || srv.isEligible === 'true',
        submitted:
          srv.submitted === true ||
          srv.submitted === 'TRUE' ||
          srv.submitted === 'true' ||
          (srv.remidiScore !== undefined && srv.remidiScore !== '' && srv.remidiScore !== null),
        notes: safeString(srv.notes) || prev?.notes,
        updatedAt: safeString(srv.updatedAt) || prev?.updatedAt
      };
      existingMap.set(rid, merged);
    });

    const nextRemidi = Array.from(existingMap.values());
    if (JSON.stringify(store.remidiRecords) !== JSON.stringify(nextRemidi)) {
      store.remidiRecords = nextRemidi;
      changed = true;
    }
  }

  return changed;
};

export const applyFullDataset = (data: any) => {
  if (data.users) store.users = cleanUserData(data.users);
  if (data.academic_years) store.academicYears = cleanAcademicYears(data.academic_years);
  if (data.master_subjects) store.masterSubjects = cleanMasterSubjects(data.master_subjects);
  if (data.classes) store.classes = cleanClasses(data.classes);
  if (data.class_subjects) store.classSubjects = cleanClassSubjects(data.class_subjects);
  if (data.subject_student_lecturers) {
    store.subjectStudentLecturers = cleanSubjectStudentLecturers(data.subject_student_lecturers);
  }
  if (data.student_enrollments) store.enrollments = cleanEnrollments(data.student_enrollments);
  if (data.grades) store.grades = cleanGrades(data.grades);
  if (data.grade_edit_requests) store.gradeEditRequests = cleanGradeEditRequests(data.grade_edit_requests);
  applyServerRemidiData(data.remidi_settings, data.remidi_records, data.exam_settings, data.exam_questions);
  if (data.admin_whatsapp) applyServerAdminWhatsApp(data.admin_whatsapp);
  if (data.metadata) store.timestamps = { ...data.metadata };
  store.hydrated = true;
  lastSyncCompletedAt = Date.now();
  notifyListeners();
};

export const fetchInitialData = async (): Promise<boolean> => {
  try {
    const data = await apiGet({ action: 'GET_ALL', fast: '1' }, 2);
    applyFullDataset(data);
    if (data._cached) {
      setTimeout(() => {
        performSync();
      }, 900);
    }
    return true;
  } catch (err) {
    console.warn('fetchInitialData error:', err);
    return false;
  }
};

const getAdaptiveSyncDelay = (): number => {
  if (!currentSyncRole || currentSyncRole === Role.STUDENT) {
    return 20000 + Math.floor(Math.random() * 8000);
  }
  return 10000 + Math.floor(Math.random() * 4000);
};

const scheduleNextSync = () => {
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (!isSyncActive) return;

  syncTimer = setTimeout(async () => {
    await performSync();
    if (isSyncActive) {
      scheduleNextSync();
    }
  }, getAdaptiveSyncDelay());
};

export const performSync = async () => {
  if (isSyncing) return;
  if (getPendingWriteCount() > 0 || Date.now() - getLastWriteCompletedAt() < 4000) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  isSyncing = true;
  try {
    const metaResp = await apiGet<{ metadata?: Record<string, number> }>({ action: 'METADATA', force: '1' }, 1);
    const serverTimestamps = metaResp?.metadata;
    let anyChanged = false;

    if (serverTimestamps && getPendingWriteCount() === 0) {
      const syncEntity = async (key: string, applyFn: (items: any[]) => void) => {
        const srvTime = Number(serverTimestamps[key]) || 0;
        const locTime = Number(store.timestamps[key]) || 0;
        if (srvTime > locTime) {
          const json = await apiGet<Record<string, any[]>>({ action: 'GET_ENTITY', entity: key, force: '1' }, 1);
          if (json && json[key]) {
            applyFn(json[key]);
            store.timestamps[key] = srvTime;
            return true;
          }
        }
        return false;
      };

      const checks = await Promise.all([
        syncEntity('academic_years', (d) => (store.academicYears = cleanAcademicYears(d))),
        syncEntity('users', (d) => (store.users = cleanUserData(d))),
        syncEntity('master_subjects', (d) => (store.masterSubjects = cleanMasterSubjects(d))),
        syncEntity('classes', (d) => (store.classes = cleanClasses(d))),
        syncEntity('class_subjects', (d) => (store.classSubjects = cleanClassSubjects(d))),
        syncEntity('subject_student_lecturers', (d) => (store.subjectStudentLecturers = cleanSubjectStudentLecturers(d))),
        syncEntity('student_enrollments', (d) => (store.enrollments = cleanEnrollments(d))),
        syncEntity('grades', (d) => (store.grades = cleanGrades(d))),
        syncEntity('grade_edit_requests', (d) => (store.gradeEditRequests = cleanGradeEditRequests(d))),
        syncEntity('remidi_settings', (d) => applyServerRemidiData(d, undefined)),
        syncEntity('remidi_records', (d) => applyServerRemidiData(undefined, d)),
        syncEntity('admin_whatsapp', (d) => applyServerAdminWhatsApp(d))
      ]);
      anyChanged = checks.some(Boolean);
    }

    lastSyncCompletedAt = Date.now();
    if (anyChanged) {
      notifyListeners();
    }
  } catch {
    // Silent skip on transient background sync errors
  } finally {
    isSyncing = false;
  }
};

const handleVisibilityOrOnlineChange = () => {
  if (!isSyncActive) return;
  if (typeof document !== 'undefined' && !document.hidden) {
    if (Date.now() - lastSyncCompletedAt > 5000) {
      performSync();
    }
    scheduleNextSync();
  }
};

export const startRealtimeSync = () => {
  isSyncActive = true;
  if (typeof window !== 'undefined' && !visibilityListenerAttached) {
    document.addEventListener('visibilitychange', handleVisibilityOrOnlineChange);
    window.addEventListener('online', handleVisibilityOrOnlineChange);
    visibilityListenerAttached = true;
  }
  scheduleNextSync();
};

export const stopRealtimeSync = () => {
  isSyncActive = false;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
};

export const reloadSpecificData = async (entities: string[]): Promise<void> => {
  if (entities.length >= 3) {
    const data = await apiGet({ action: 'GET_ALL', force: '1' }, 2);
    applyFullDataset(data);
    return;
  }

  await Promise.all(
    entities.map(async (entity) => {
      const json = await apiGet<Record<string, any[]>>({ action: 'GET_ENTITY', entity, force: '1' }, 2);
      switch (entity) {
        case 'users':
          if (json.users) store.users = cleanUserData(json.users);
          break;
        case 'academic_years':
          if (json.academic_years) store.academicYears = cleanAcademicYears(json.academic_years);
          break;
        case 'master_subjects':
          if (json.master_subjects) store.masterSubjects = cleanMasterSubjects(json.master_subjects);
          break;
        case 'classes':
          if (json.classes) store.classes = cleanClasses(json.classes);
          break;
        case 'class_subjects':
          if (json.class_subjects) store.classSubjects = cleanClassSubjects(json.class_subjects);
          break;
        case 'subject_student_lecturers':
          if (json.subject_student_lecturers) {
            store.subjectStudentLecturers = cleanSubjectStudentLecturers(json.subject_student_lecturers);
          }
          break;
        case 'student_enrollments':
          if (json.student_enrollments) store.enrollments = cleanEnrollments(json.student_enrollments);
          break;
        case 'grades':
          if (json.grades) store.grades = cleanGrades(json.grades);
          break;
        case 'grade_edit_requests':
          if (json.grade_edit_requests) store.gradeEditRequests = cleanGradeEditRequests(json.grade_edit_requests);
          break;
        case 'remidi_settings':
          if (json.remidi_settings) applyServerRemidiData(json.remidi_settings, undefined);
          break;
        case 'remidi_records':
          if (json.remidi_records) applyServerRemidiData(undefined, json.remidi_records);
          break;
        case 'admin_whatsapp':
          if (json.admin_whatsapp) applyServerAdminWhatsApp(json.admin_whatsapp);
          break;
      }
      store.timestamps[entity] = Date.now();
    })
  );

  notifyListeners();
};
