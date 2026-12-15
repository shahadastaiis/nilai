import {
  AdminWhatsAppSettings,
  ClassRemidiRecapRow,
  ClassSubject,
  GradeRecord,
  MasterSubject,
  RemidiRecord,
  RemidiSettings
} from '../types';
import { apiPost, enqueueMutation } from './apiClient';
import { getEffectiveStudentLecturer, respondGradeEditRequest } from './academicService';
import { normalizeGender } from './roleHelpers';
import { normalizeAdminWhatsAppSettings, notifyListeners, store } from './store';

export const DEFAULT_ADMIN_WA_PHONE = '6282116031348';

export const getAdminWhatsAppSettings = (): AdminWhatsAppSettings => ({
  ...store.adminWaSettings
});

export const saveAdminWhatsAppSettings = async (
  settings: AdminWhatsAppSettings
): Promise<AdminWhatsAppSettings> => {
  const normalized = normalizeAdminWhatsAppSettings({
    ...settings,
    updatedAt: new Date().toISOString()
  });

  const previous = store.adminWaSettings;
  store.adminWaSettings = normalized;
  try {
    await apiPost('SAVE_ADMIN_WHATSAPP', normalized, 2);
  } catch (err) {
    store.adminWaSettings = previous;
    throw err;
  }

  store.timestamps.admin_whatsapp = Date.now();
  notifyListeners();
  return normalized;
};

export const resolveAdminWhatsAppNumber = (
  scope: 'GRADE' | 'EXAM',
  gender: 'MALE' | 'FEMALE'
): string => {
  const s = store.adminWaSettings;
  if (scope === 'EXAM') {
    if (gender === 'FEMALE') {
      return (
        s.adminSoalPutriPhone ||
        s.adminSoalPutraPhone ||
        s.adminPutriPhone ||
        s.adminPutraPhone ||
        DEFAULT_ADMIN_WA_PHONE
      );
    }
    return s.adminSoalPutraPhone || s.adminPutraPhone || DEFAULT_ADMIN_WA_PHONE;
  }

  if (gender === 'FEMALE') {
    return s.adminPutriPhone || s.adminPutraPhone || DEFAULT_ADMIN_WA_PHONE;
  }
  return s.adminPutraPhone || DEFAULT_ADMIN_WA_PHONE;
};

export const getRemidiSettings = (yearId: string): RemidiSettings => {
  if (!yearId) {
    return { academicYearId: '', isInputOpen: false, isPublished: false };
  }
  if (!store.remidiSettings[yearId]) {
    store.remidiSettings[yearId] = {
      academicYearId: yearId,
      isInputOpen: false,
      isPublished: false
    };
  }
  return store.remidiSettings[yearId];
};

export const toggleRemidiInputStatus = async (yearId: string, isOpen: boolean): Promise<void> => {
  const s = getRemidiSettings(yearId);
  s.isInputOpen = isOpen;
  notifyListeners();
  await enqueueMutation('SAVE_REMIDI_SETTINGS', s);
  if (!isOpen) {
    const openRemidiReqs = store.gradeEditRequests.filter(
      (r) => r.academicYearId === yearId && Boolean(r.isRemidi) && r.status === 'APPROVED'
    );
    for (const req of openRemidiReqs) {
      try {
        await respondGradeEditRequest(req.id, 'COMPLETED');
      } catch (err) {
        console.warn('Could not close approved remidi edit request on lock:', err);
      }
    }
  }
};

export const toggleRemidiPublishStatus = async (yearId: string, isPublished: boolean): Promise<void> => {
  const s = getRemidiSettings(yearId);
  s.isPublished = isPublished;
  notifyListeners();
  await enqueueMutation('SAVE_REMIDI_SETTINGS', s);
};

export const syncAndGetRemidiCandidates = (
  yearId: string,
  semesterFilter: 'SEM1' | 'SEM2' | 'BOTH' = 'BOTH'
): RemidiRecord[] => {
  if (!yearId) return [];

  const classesInYear = store.classes.filter((c) => c.academicYearId === yearId);
  const classIds = new Set(classesInYear.map((c) => c.id));
  const enrollmentsInYear = store.enrollments.filter((e) => classIds.has(e.classId));
  const classSubjectsInYear = store.classSubjects.filter((cs) => classIds.has(cs.classId));

  const classMap = new Map(classesInYear.map((c) => [c.id, c]));
  const userMap = new Map(store.users.map((u) => [u.id, u]));
  const masterSubMap = new Map(store.masterSubjects.map((m) => [m.id, m]));
  const existingRecordMap = new Map(store.remidiRecords.map((r) => [r.id, r]));

  const gradeMap = new Map<string, GradeRecord>();
  store.grades.forEach((g) => {
    gradeMap.set(`${g.enrollmentId}_${g.classSubjectId}`, g);
  });

  const classSubjectsByClassId = new Map<string, ClassSubject[]>();
  classSubjectsInYear.forEach((cs) => {
    const list = classSubjectsByClassId.get(cs.classId) || [];
    list.push(cs);
    classSubjectsByClassId.set(cs.classId, list);
  });

  const generatedRecords: RemidiRecord[] = [];

  enrollmentsInYear.forEach((enr) => {
    const student = userMap.get(enr.studentId);
    if (!student) return;
    const cls = classMap.get(enr.classId);
    if (!cls) return;

    const subjectsInThisClass = classSubjectsByClassId.get(enr.classId) || [];
    subjectsInThisClass.forEach((cs) => {
      const mSub = masterSubMap.get(cs.masterSubjectId);
      const grade = gradeMap.get(`${enr.id}_${cs.id}`);

      const sem1Score = (Number(grade?.sem1_uts) || 0) + (Number(grade?.sem1_uas) || 0);
      const sem2Score = (Number(grade?.sem2_uts) || 0) + (Number(grade?.sem2_uas) || 0);

      const subjectName = mSub?.name || 'مقرر دراسي';
      const subjectCode = mSub?.id || cs.masterSubjectId;

      const lecId1 = getEffectiveStudentLecturer(cs, enr.id, student.id, 1);
      const lec1 = userMap.get(lecId1);
      const lecturerName1 = lec1?.name || 'المدرس';

      const lecId2 = getEffectiveStudentLecturer(cs, enr.id, student.id, 2);
      const lec2 = userMap.get(lecId2);
      const lecturerName2 = lec2?.name || 'المدرس';

      const id1 = `REM_${yearId}_${cs.id}_${enr.studentId}_1`;
      const prev1 = existingRecordMap.get(id1);
      const hasSem1Grading = Boolean(grade?.sem1_submitted) || Number(grade?.sem1_uts) > 0 || Number(grade?.sem1_uas) > 0;

      if ((hasSem1Grading && sem1Score < 60) || (prev1 && (prev1.isEligible || prev1.remidiScore !== undefined))) {
        const record1: RemidiRecord = {
          id: id1,
          academicYearId: yearId,
          classId: cls.id,
          className: cls.name,
          classSubjectId: cs.id,
          subjectName,
          subjectCode,
          studentId: student.id,
          studentName: student.name,
          gender: normalizeGender(student.gender),
          lecturerId: lecId1,
          lecturerName: lecturerName1,
          semester: 1,
          initialScore: sem1Score,
          remidiScore: prev1?.remidiScore,
          submitted: prev1 ? (prev1.submitted !== undefined ? prev1.submitted : prev1.remidiScore !== undefined) : false,
          isEligible: prev1 ? prev1.isEligible : false,
          notes: prev1?.notes,
          updatedAt: prev1?.updatedAt
        };
        generatedRecords.push(record1);
        existingRecordMap.set(id1, record1);
      }

      const id2 = `REM_${yearId}_${cs.id}_${enr.studentId}_2`;
      const prev2 = existingRecordMap.get(id2);
      const hasSem2Grading = Boolean(grade?.sem2_submitted) || Number(grade?.sem2_uts) > 0 || Number(grade?.sem2_uas) > 0;

      if ((hasSem2Grading && sem2Score < 60) || (prev2 && (prev2.isEligible || prev2.remidiScore !== undefined))) {
        const record2: RemidiRecord = {
          id: id2,
          academicYearId: yearId,
          classId: cls.id,
          className: cls.name,
          classSubjectId: cs.id,
          subjectName,
          subjectCode,
          studentId: student.id,
          studentName: student.name,
          gender: normalizeGender(student.gender),
          lecturerId: lecId2,
          lecturerName: lecturerName2,
          semester: 2,
          initialScore: sem2Score,
          remidiScore: prev2?.remidiScore,
          submitted: prev2 ? (prev2.submitted !== undefined ? prev2.submitted : prev2.remidiScore !== undefined) : false,
          isEligible: prev2 ? prev2.isEligible : false,
          notes: prev2?.notes,
          updatedAt: prev2?.updatedAt
        };
        generatedRecords.push(record2);
        existingRecordMap.set(id2, record2);
      }
    });
  });

  store.remidiRecords = Array.from(existingRecordMap.values());

  return generatedRecords.filter((r) => {
    if (r.academicYearId !== yearId) return false;
    if (semesterFilter === 'SEM1') return r.semester === 1;
    if (semesterFilter === 'SEM2') return r.semester === 2;
    return true;
  });
};

export const toggleRemidiEligibility = async (recordId: string, isEligible: boolean): Promise<void> => {
  const target = store.remidiRecords.find((r) => r.id === recordId);
  if (target) {
    target.isEligible = isEligible;
    target.updatedAt = new Date().toISOString();
    notifyListeners();
    await enqueueMutation('SAVE_REMIDI_RECORDS', [target]);
  }
};

export const bulkSetRemidiEligibility = async (recordIds: string[], isEligible: boolean): Promise<void> => {
  const idSet = new Set(recordIds);
  const updatedList: RemidiRecord[] = [];
  store.remidiRecords.forEach((r) => {
    if (idSet.has(r.id)) {
      r.isEligible = isEligible;
      r.updatedAt = new Date().toISOString();
      updatedList.push(r);
    }
  });
  notifyListeners();
  if (updatedList.length > 0) {
    await enqueueMutation('SAVE_REMIDI_RECORDS', updatedList);
  }
};

export const saveRemidiScore = async (recordId: string, remidiScore: number, notes?: string): Promise<void> => {
  const target = store.remidiRecords.find((r) => r.id === recordId);
  if (target) {
    target.remidiScore = Math.max(0, Math.min(100, remidiScore));
    if (notes !== undefined) target.notes = notes;
    target.updatedAt = new Date().toISOString();
    notifyListeners();
    await enqueueMutation('SAVE_REMIDI_RECORDS', [target]);
  }
};

export const bulkSaveRemidiScores = async (
  scores: Array<{ recordId: string; remidiScore: number; notes?: string }>,
  classSubjectIdOrList?: string | string[],
  lecturerId?: string
): Promise<void> => {
  const map = new Map(scores.map((s) => [s.recordId, s]));
  const updatedList: RemidiRecord[] = [];
  store.remidiRecords.forEach((r) => {
    const update = map.get(r.id);
    if (update) {
      r.remidiScore = Math.max(0, Math.min(100, update.remidiScore));
      r.submitted = true;
      if (update.notes !== undefined) r.notes = update.notes;
      r.updatedAt = new Date().toISOString();
      updatedList.push(r);
    }
  });
  notifyListeners();
  if (updatedList.length > 0) {
    await enqueueMutation('SAVE_REMIDI_RECORDS', updatedList);
  }

  const csIdSet = new Set<string>();
  if (Array.isArray(classSubjectIdOrList)) {
    classSubjectIdOrList.forEach((id) => {
      if (id) csIdSet.add(id);
    });
  } else if (classSubjectIdOrList) {
    csIdSet.add(classSubjectIdOrList);
  }
  updatedList.forEach((u) => {
    if (u.classSubjectId) csIdSet.add(u.classSubjectId);
  });

  if (csIdSet.size > 0) {
    const activeReqs = store.gradeEditRequests.filter(
      (r) =>
        csIdSet.has(r.classSubjectId) &&
        (!lecturerId || r.lecturerId === lecturerId) &&
        Boolean(r.isRemidi) &&
        r.status === 'APPROVED'
    );
    for (const activeReq of activeReqs) {
      try {
        await respondGradeEditRequest(activeReq.id, 'COMPLETED');
      } catch (err) {
        console.warn('Could not mark remidi edit request completed:', err);
      }
    }
  }
};

export const getLecturerRemidiRecords = (
  lecturerId: string,
  yearId: string,
  classSubjectIdOrList?: string | string[]
): RemidiRecord[] => {
  syncAndGetRemidiCandidates(yearId, 'BOTH');
  const csFilterSet = Array.isArray(classSubjectIdOrList)
    ? new Set(classSubjectIdOrList.filter(Boolean))
    : classSubjectIdOrList
      ? new Set([classSubjectIdOrList])
      : null;

  return store.remidiRecords.filter((r) => {
    if (r.academicYearId !== yearId) return false;
    if (r.lecturerId !== lecturerId) return false;
    if (!r.isEligible) return false;
    if (csFilterSet && !csFilterSet.has(r.classSubjectId)) return false;
    return true;
  });
};

export const getStudentRemidiData = (
  studentId: string,
  yearId: string
): {
  hasFailingGrades: boolean;
  eligibleRecords: RemidiRecord[];
  allRecords: RemidiRecord[];
  isPublished: boolean;
} => {
  const candidates = syncAndGetRemidiCandidates(yearId, 'BOTH');
  const settings = getRemidiSettings(yearId);
  const isPublished = Boolean(settings.isPublished);

  const attachStudentDisplayScore = (r: RemidiRecord): RemidiRecord => {
    let studentDisplayScore: number | undefined = undefined;
    if (isPublished && r.remidiScore !== undefined) {
      studentDisplayScore = r.remidiScore >= 60 ? 60 : r.remidiScore;
    }
    return { ...r, studentDisplayScore };
  };

  const studentRecords = candidates.filter((r) => r.studentId === studentId).map(attachStudentDisplayScore);
  const eligibleRecords = studentRecords.filter((r) => r.isEligible);

  return {
    hasFailingGrades: studentRecords.length > 0,
    eligibleRecords,
    allRecords: studentRecords,
    isPublished
  };
};

export const getClassRemidiRecap = async (
  classId: string,
  yearId: string
): Promise<{ subjects: MasterSubject[]; rows: ClassRemidiRecapRow[] }> => {
  const enrollments = store.enrollments.filter((e) => e.classId === classId);
  const classSubjects = store.classSubjects.filter((cs) => cs.classId === classId);
  const masterSubjects: MasterSubject[] = [];
  const csToMaster = new Map<string, string>();

  classSubjects.forEach((cs) => {
    const m = store.masterSubjects.find((x) => x.id === cs.masterSubjectId);
    if (m) {
      if (!masterSubjects.some((x) => x.id === m.id)) masterSubjects.push(m);
      csToMaster.set(cs.id, m.id);
    }
  });

  syncAndGetRemidiCandidates(yearId, 'BOTH');
  const remidiMap = new Map<string, RemidiRecord>();
  store.remidiRecords.forEach((r) => {
    if (r.academicYearId === yearId && r.classId === classId) {
      remidiMap.set(`${r.classSubjectId}_${r.studentId}_${r.semester}`, r);
    }
  });

  const rows = enrollments
    .map((enr) => {
      const student = store.users.find((u) => u.id === enr.studentId);
      if (!student) return null;

      const row: ClassRemidiRecapRow = {
        student,
        grades: {},
        totalScore: 0,
        finalAverage: 0,
        hasRemidi: false,
        remidiDetails: {}
      };
      let sum = 0;
      let count = 0;

      classSubjects.forEach((cs) => {
        const masterId = csToMaster.get(cs.id);
        if (!masterId) return;
        const g = store.grades.find((x) => x.enrollmentId === enr.id && x.classSubjectId === cs.id);
        const sem1Raw = g ? (Number(g.sem1_uts) || 0) + (Number(g.sem1_uas) || 0) : 0;
        const sem2Raw = g ? (Number(g.sem2_uts) || 0) + (Number(g.sem2_uas) || 0) : 0;

        const rem1 = remidiMap.get(`${cs.id}_${enr.studentId}_1`);
        const rem2 = remidiMap.get(`${cs.id}_${enr.studentId}_2`);
        const hasRem1 = Boolean(rem1 && rem1.isEligible && rem1.remidiScore !== undefined);
        const hasRem2 = Boolean(rem2 && rem2.isEligible && rem2.remidiScore !== undefined);
        if (hasRem1 || hasRem2) row.hasRemidi = true;

        const effectiveSem1 = hasRem1 ? Number(rem1!.remidiScore) : sem1Raw;
        const effectiveSem2 = hasRem2 ? Number(rem2!.remidiScore) : sem2Raw;
        const effectiveAvg = (effectiveSem1 + effectiveSem2) / 2;

        row.grades[masterId] = { sem1: effectiveSem1, sem2: effectiveSem2, avg: effectiveAvg };
        row.remidiDetails[masterId] = {
          isRemidiSem1: hasRem1,
          initialSem1: rem1?.initialScore,
          pureRemidiSem1: rem1?.remidiScore,
          isRemidiSem2: hasRem2,
          initialSem2: rem2?.initialScore,
          pureRemidiSem2: rem2?.remidiScore
        };
        sum += effectiveAvg;
        count++;
      });

      row.totalScore = sum;
      row.finalAverage = count > 0 ? sum / count : 0;
      return row;
    })
    .filter((r): r is ClassRemidiRecapRow => r !== null);

  rows.sort((a, b) => a.student.name.localeCompare(b.student.name));
  return { subjects: masterSubjects, rows };
};
