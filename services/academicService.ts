import {
  AcademicHistorySubjectCell,
  AcademicHistorySubjectRow,
  AcademicHistoryYearColumn,
  AcademicYear,
  Class,
  ClassRecapRow,
  ClassSubject,
  EditRequestStatus,
  GradeEditRequest,
  GradeRecord,
  GradeStatus,
  MasterSubject,
  Role,
  StudentAcademicHistory,
  StudentEnrollment,
  StudentGradeView,
  SubjectStudentLecturer,
  SubjectView,
  User,
  UserStatus
} from '../types';
import { apiGet, enqueueMutation } from './apiClient';
import { normalizeGender, safeString } from './roleHelpers';
import { notifyListeners, store } from './store';

export const MULTI_LECTURER_LABEL = 'مجموعة المدرسين';

export const getEffectiveClassSubjectLecturer = (cs: ClassSubject, semester: 1 | 2): string => {
  if (semester === 2 && cs.lecturerIdSem2 && safeString(cs.lecturerIdSem2) !== '') {
    return safeString(cs.lecturerIdSem2);
  }
  return safeString(cs.lecturerId);
};

export const isMultiLecturerClassSubject = (classSubjectId: string): boolean => {
  const cleanId = safeString(classSubjectId);
  if (!cleanId) return false;
  return store.subjectStudentLecturers.some((ssl) => ssl.classSubjectId === cleanId);
};

export const getEffectiveStudentLecturer = (
  cs: ClassSubject,
  enrollmentId: string,
  studentId: string,
  semester: 1 | 2
): string => {
  const ssl = store.subjectStudentLecturers.find(
    (x) =>
      x.classSubjectId === cs.id &&
      (x.enrollmentId === enrollmentId || (studentId && x.studentId === studentId))
  );
  if (ssl) {
    if (semester === 2 && ssl.lecturerIdSem2 && safeString(ssl.lecturerIdSem2) !== '') {
      return safeString(ssl.lecturerIdSem2);
    }
    return safeString(ssl.lecturerId);
  }
  return getEffectiveClassSubjectLecturer(cs, semester);
};

export const getSubjectStudentLecturers = (
  yearId?: string,
  masterSubjectId?: string
): SubjectStudentLecturer[] => {
  return store.subjectStudentLecturers.filter((r) => {
    if (yearId && r.academicYearId !== yearId) return false;
    if (masterSubjectId && r.masterSubjectId !== masterSubjectId) return false;
    return true;
  });
};

export const generateId = () => Math.random().toString(36).slice(2, 11);

export const getClassLevelCode = (className: string): string => {
  const map: Record<string, string> = {
    'التمهيدية الأولى': 'T1',
    'التمهيدية الثانية': 'T2',
    'السنة الأولى': 'S1',
    'السنة الثانية': 'S2',
    'السنة الثالثة': 'S3',
    'السنة الرابعة': 'S4'
  };
  const trimmed = safeString(className);
  return map[trimmed] || trimmed.replace(/\s+/g, '_');
};

export const getGenderCode = (gender: unknown): 'M' | 'F' =>
  normalizeGender(gender) === 'FEMALE' ? 'F' : 'M';

export const generateClassId = (academicYearId: string, className: string, gender: unknown): string => {
  const yearCode = safeString(academicYearId).replace(/[\/\\]/g, '-');
  const levelCode = getClassLevelCode(className);
  const genderCode = getGenderCode(gender);
  return `${yearCode}_${levelCode}_${genderCode}`;
};

export const generateClassSubjectId = (classId: string, masterSubjectId: string): string =>
  `${safeString(classId)}_${safeString(masterSubjectId)}`;

export const generateEnrollmentId = (classId: string, studentId: string): string =>
  `${safeString(classId)}_${safeString(studentId)}`;

export const generateGradeEditRequestId = (
  classSubjectId: string,
  semester: 1 | 2,
  isRemidi?: boolean
): string => {
  const tag = isRemidi ? 'REMIDI' : `SEM${semester}`;
  return `REQ_${safeString(classSubjectId)}_${tag}_${Date.now()}`;
};

const postData = async (action: string, payload: unknown): Promise<void> => {
  await enqueueMutation(action, payload);
};

// --- READERS ---
export const getAcademicYears = async (): Promise<AcademicYear[]> => [...store.academicYears];

export const getAdminData = async () => ({
  students: store.users.filter((u) => u.role === Role.STUDENT && (!u.status || u.status === UserStatus.ACTIVE)),
  lecturers: store.users.filter((u) => u.role === Role.LECTURER && (!u.status || u.status === UserStatus.ACTIVE)),
  classes: store.classes
});

export const getMasterSubjects = async () => store.masterSubjects;

export const getClassesByYear = async (yearId: string) =>
  store.classes.filter((c) => c.academicYearId === yearId);

const joinClassSubject = (cs: ClassSubject): SubjectView => {
  const master = store.masterSubjects.find((m) => m.id === cs.masterSubjectId);
  const cls = store.classes.find((c) => c.id === cs.classId);
  return {
    id: cs.id,
    masterSubjectId: cs.masterSubjectId,
    subjectName: master ? master.name : 'Unknown Subject',
    subjectCode: master ? master.id : '???',
    sks: master ? master.sks : 0,
    className: cls ? cls.name : 'Unknown Class',
    classId: cs.classId,
    lecturerId: cs.lecturerId,
    lecturerIdSem2: cs.lecturerIdSem2,
    academicYearId: cls ? cls.academicYearId : '',
    status: cs.status,
    isMultiLecturerGroup: isMultiLecturerClassSubject(cs.id)
  };
};

export const getSubjectsByYear = async (yearId: string) => {
  const classesInYear = store.classes.filter((c) => c.academicYearId === yearId).map((c) => c.id);
  const subs = store.classSubjects.filter((cs) => classesInYear.includes(cs.classId));
  return subs.map(joinClassSubject);
};

export const getEnrollmentsByYear = async (yearId: string) => {
  const classesInYear = store.classes.filter((c) => c.academicYearId === yearId).map((c) => c.id);
  return store.enrollments.filter((e) => classesInYear.includes(e.classId));
};

export const getClassEnrollments = async (classId: string) =>
  store.enrollments.filter((e) => e.classId === classId);

// --- WRITERS ---
export const saveGrades = async (newGrades: GradeRecord[]): Promise<void> => {
  for (const rec of newGrades) {
    const idx = store.grades.findIndex(
      (g) => g.enrollmentId === rec.enrollmentId && g.classSubjectId === rec.classSubjectId
    );
    if (idx !== -1) {
      store.grades[idx] = { ...store.grades[idx], ...rec };
    } else {
      store.grades.push({ ...rec });
    }
  }
  notifyListeners();
  await postData('SAVE_GRADES', newGrades);
};

export const getGradeEditRequests = async (yearId?: string): Promise<GradeEditRequest[]> => {
  if (yearId) {
    return store.gradeEditRequests.filter((r) => r.academicYearId === yearId);
  }
  return [...store.gradeEditRequests];
};

export const getSubjectEditRequests = (
  classSubjectIdOrList: string | string[],
  lecturerId?: string
): GradeEditRequest[] => {
  const csIds = Array.isArray(classSubjectIdOrList) ? classSubjectIdOrList : [classSubjectIdOrList];
  const csSet = new Set(csIds.filter(Boolean));
  return store.gradeEditRequests.filter((r) => {
    if (!csSet.has(r.classSubjectId)) return false;
    if (lecturerId && r.lecturerId !== lecturerId) return false;
    return true;
  });
};

export const submitGradeEditRequest = async (
  classSubjectId: string,
  lecturerId: string,
  academicYearId: string,
  semester: 1 | 2,
  notes?: string,
  isRemidi?: boolean
): Promise<GradeEditRequest> => {
  const existing = store.gradeEditRequests.find(
    (r) =>
      r.classSubjectId === classSubjectId &&
      r.lecturerId === lecturerId &&
      Boolean(r.isRemidi) === Boolean(isRemidi) &&
      (isRemidi || r.semester === semester) &&
      r.status === 'PENDING'
  );
  if (existing) return existing;

  const newRequest: GradeEditRequest = {
    id: generateGradeEditRequestId(classSubjectId, semester, isRemidi),
    classSubjectId,
    lecturerId,
    academicYearId,
    semester,
    isRemidi: Boolean(isRemidi),
    status: 'PENDING',
    requestedAt: new Date().toISOString(),
    notes: notes || (isRemidi ? 'طلب إذن تعديل درجات التكميلي' : 'Permohonan edit nilai')
  };

  store.gradeEditRequests.unshift(newRequest);
  notifyListeners();
  await postData('SUBMIT_EDIT_REQUEST', newRequest);
  return newRequest;
};

export const respondGradeEditRequest = async (
  requestId: string,
  status: 'APPROVED' | 'REJECTED' | 'COMPLETED'
): Promise<void> => {
  const nowIso = new Date().toISOString();
  const req = store.gradeEditRequests.find((r) => r.id === requestId);
  if (req) {
    req.status = status as EditRequestStatus;
    req.respondedAt = nowIso;
  }
  notifyListeners();
  await postData('RESPOND_EDIT_REQUEST', { id: requestId, status, respondedAt: nowIso });
};

export const deleteGradeEditRequest = async (requestId: string): Promise<void> => {
  store.gradeEditRequests = store.gradeEditRequests.filter((r) => r.id !== requestId);
  notifyListeners();
  await postData('DELETE_GENERIC', { sheet: 'grade_edit_requests', id: requestId });
};

export const saveSubjectSemesterGrades = async (
  classSubjectId: string,
  semester: 1 | 2,
  lecturerId: string,
  newGrades: GradeRecord[]
): Promise<void> => {
  const mergedRecords: GradeRecord[] = newGrades.map((ng) => {
    const existing = store.grades.find(
      (g) => g.enrollmentId === ng.enrollmentId && g.classSubjectId === ng.classSubjectId
    );
    if (semester === 1) {
      return {
        enrollmentId: ng.enrollmentId,
        classSubjectId: ng.classSubjectId,
        sem1_uts: Number(ng.sem1_uts) || 0,
        sem1_uas: Number(ng.sem1_uas) || 0,
        sem1_input_type: ng.sem1_input_type || 'COMPONENT',
        sem1_submitted: true,
        sem2_uts: existing ? Number(existing.sem2_uts) || 0 : 0,
        sem2_uas: existing ? Number(existing.sem2_uas) || 0 : 0,
        sem2_input_type: existing?.sem2_input_type || 'COMPONENT',
        sem2_submitted: Boolean(existing?.sem2_submitted)
      };
    }
    return {
      enrollmentId: ng.enrollmentId,
      classSubjectId: ng.classSubjectId,
      sem1_uts: existing ? Number(existing.sem1_uts) || 0 : 0,
      sem1_uas: existing ? Number(existing.sem1_uas) || 0 : 0,
      sem1_input_type: existing?.sem1_input_type || 'COMPONENT',
      sem1_submitted: Boolean(existing?.sem1_submitted),
      sem2_uts: Number(ng.sem2_uts) || 0,
      sem2_uas: Number(ng.sem2_uas) || 0,
      sem2_input_type: ng.sem2_input_type || 'COMPONENT',
      sem2_submitted: true
    };
  });

  const involvedCsIds = new Set<string>([classSubjectId]);
  for (const rec of mergedRecords) {
    involvedCsIds.add(rec.classSubjectId);
    const idx = store.grades.findIndex(
      (g) => g.enrollmentId === rec.enrollmentId && g.classSubjectId === rec.classSubjectId
    );
    if (idx !== -1) store.grades[idx] = rec;
    else store.grades.push(rec);
  }

  const activeReqs = store.gradeEditRequests.filter(
    (r) =>
      involvedCsIds.has(r.classSubjectId) &&
      (!lecturerId || r.lecturerId === lecturerId) &&
      !r.isRemidi &&
      r.semester === semester &&
      r.status === 'APPROVED'
  );
  const nowIso = new Date().toISOString();
  for (const activeReq of activeReqs) {
    activeReq.status = 'COMPLETED' as EditRequestStatus;
    activeReq.respondedAt = nowIso;
  }

  notifyListeners();
  await postData('SAVE_GRADES', mergedRecords);
  for (const activeReq of activeReqs) {
    await postData('RESPOND_EDIT_REQUEST', {
      id: activeReq.id,
      status: 'COMPLETED',
      respondedAt: nowIso
    });
  }
};

export const updateSubjectStatus = async (classSubjectId: string, status: GradeStatus) => {
  const sub = store.classSubjects.find((s) => s.id === classSubjectId);
  if (sub) {
    sub.status = status;
    notifyListeners();
    await postData('UPDATE_STATUS', { id: classSubjectId, status });
  }
};

export const publishClassGrades = async (classId: string) => {
  const subjects = store.classSubjects.filter((cs) => cs.classId === classId);
  const subjectIds = subjects.map((s) => s.id);
  if (subjectIds.length === 0) return;

  subjects.forEach((s) => (s.status = GradeStatus.PUBLISHED));
  notifyListeners();
  await postData('BULK_UPDATE_STATUS', { ids: subjectIds, status: GradeStatus.PUBLISHED });
};

export const publishAllGradesInYear = async (yearId: string) => {
  const classesInYear = store.classes.filter((c) => c.academicYearId === yearId).map((c) => c.id);
  const subjects = store.classSubjects.filter((cs) => classesInYear.includes(cs.classId));
  const subjectIds = subjects.map((s) => s.id);
  subjects.forEach((s) => (s.status = GradeStatus.PUBLISHED));
  notifyListeners();
  await postData('BULK_UPDATE_STATUS', { ids: subjectIds, status: GradeStatus.PUBLISHED });
};

export const unpublishAllGradesInYear = async (yearId: string) => {
  const classesInYear = store.classes.filter((c) => c.academicYearId === yearId).map((c) => c.id);
  const subjects = store.classSubjects.filter((cs) => classesInYear.includes(cs.classId));
  const subjectIds = subjects.map((s) => s.id);
  subjects.forEach((s) => (s.status = GradeStatus.DRAFT));
  notifyListeners();
  await postData('BULK_UPDATE_STATUS', { ids: subjectIds, status: GradeStatus.DRAFT });
};

export const bulkCreateUsers = async (newUsers: User[]): Promise<void> => {
  const sanitizedForMem = newUsers.map(({ password: _p, ...rest }) => ({
    ...rest,
    mustChangePassword: true
  }));
  store.users.push(...sanitizedForMem);
  notifyListeners();
  await postData('BULK_CREATE_USERS', newUsers);
};

export const updateUser = async (user: User): Promise<void> => {
  const index = store.users.findIndex((u) => u.id === user.id);
  if (index !== -1) {
    const newResetPass = safeString(user.password);
    const updatedClean: User = {
      ...store.users[index],
      id: user.id,
      name: user.name,
      role: user.role,
      status: user.status,
      gender: normalizeGender(user.gender),
      mustChangePassword: newResetPass ? true : store.users[index].mustChangePassword
    };
    store.users[index] = updatedClean;
    notifyListeners();
    await postData('UPDATE_USER', updatedClean);
    if (newResetPass) {
      await postData('CHANGE_PASSWORD', { id: user.id, newPassword: newResetPass, password: newResetPass });
    }
  }
};

export const bulkCreateMasterSubjects = async (newSubjects: MasterSubject[]): Promise<void> => {
  store.masterSubjects.push(...newSubjects);
  notifyListeners();
  await postData('CREATE_GENERIC', { sheet: 'master_subjects', data: newSubjects });
};

export const updateMasterSubject = async (subject: MasterSubject): Promise<void> => {
  const index = store.masterSubjects.findIndex((s) => s.id === subject.id);
  if (index !== -1) {
    store.masterSubjects[index] = {
      ...store.masterSubjects[index],
      ...subject,
      sks: Number(subject.sks) || 0
    };
    notifyListeners();
    await postData('UPDATE_MASTER_SUBJECT', store.masterSubjects[index]);
  }
};

export const createClass = async (name: string, yearId: string, gender: 'MALE' | 'FEMALE') => {
  const safeGender = normalizeGender(gender);
  const existing = store.classes.find(
    (c) => c.academicYearId === yearId && c.name === name && normalizeGender(c.gender) === safeGender
  );
  if (existing) return existing;

  const id = generateClassId(yearId, name, safeGender);
  const newClass: Class = { id, name, academicYearId: yearId, gender: safeGender };
  store.classes.push(newClass);
  notifyListeners();
  await postData('CREATE_GENERIC', { sheet: 'classes', data: [newClass] });
  return newClass;
};

export const createSubjectAssignment = async (
  masterSubjectId: string,
  lecturerId: string,
  classId: string,
  lecturerIdSem2?: string
) => {
  const newId = generateClassSubjectId(classId, masterSubjectId);
  const exists = store.classSubjects.find(
    (cs) => cs.id === newId || (cs.classId === classId && cs.masterSubjectId === masterSubjectId)
  );
  if (exists) throw new Error('Subject already assigned to this class');

  const cleanSem2 = safeString(lecturerIdSem2);
  const newSub: ClassSubject = {
    id: newId,
    masterSubjectId,
    lecturerId,
    lecturerIdSem2: cleanSem2 && cleanSem2 !== lecturerId ? cleanSem2 : undefined,
    classId,
    status: GradeStatus.DRAFT
  };
  store.classSubjects.push(newSub);
  notifyListeners();
  await postData('CREATE_GENERIC', { sheet: 'class_subjects', data: [newSub] });
};

export const updateClassSubject = async (
  id: string,
  updates: { lecturerId?: string; lecturerIdSem2?: string }
): Promise<void> => {
  const target = store.classSubjects.find((cs) => cs.id === id);
  if (!target) throw new Error('لم يتم العثور على المقرر');

  const nextLec1 = updates.lecturerId !== undefined && safeString(updates.lecturerId) !== ''
    ? safeString(updates.lecturerId)
    : target.lecturerId;
  const rawLec2 = updates.lecturerIdSem2 !== undefined ? safeString(updates.lecturerIdSem2) : safeString(target.lecturerIdSem2);
  const nextLec2 = rawLec2 && rawLec2.toLowerCase() !== nextLec1.toLowerCase() ? rawLec2 : undefined;

  target.lecturerId = nextLec1;
  target.lecturerIdSem2 = nextLec2;
  notifyListeners();

  await postData('UPDATE_CLASS_SUBJECT', {
    id: target.id,
    lecturerId: nextLec1,
    lecturerIdSem2: nextLec2 || ''
  });
};

export const saveSubjectStudentLecturers = async (payload: {
  academicYearId: string;
  masterSubjectId: string;
  classSubjectIds: string[];
  assignments: Array<{
    academicYearId: string;
    masterSubjectId: string;
    classSubjectId: string;
    enrollmentId: string;
    studentId: string;
    lecturerId: string;
    lecturerIdSem2?: string;
  }>;
}): Promise<void> => {
  const csIdSet = new Set(payload.classSubjectIds.map((c) => safeString(c)).filter(Boolean));
  const nowIso = new Date().toISOString();
  const normalized: SubjectStudentLecturer[] = payload.assignments
    .filter((a) => safeString(a.classSubjectId) && safeString(a.enrollmentId) && safeString(a.lecturerId))
    .map((a) => {
      const csId = safeString(a.classSubjectId);
      const enrId = safeString(a.enrollmentId);
      const lec1 = safeString(a.lecturerId);
      const rawLec2 = safeString(a.lecturerIdSem2);
      const lec2 = rawLec2 && rawLec2.toLowerCase() !== lec1.toLowerCase() ? rawLec2 : undefined;
      csIdSet.add(csId);
      return {
        id: `SSL_${csId}_${enrId}`,
        academicYearId: safeString(a.academicYearId || payload.academicYearId),
        masterSubjectId: safeString(a.masterSubjectId || payload.masterSubjectId),
        classSubjectId: csId,
        enrollmentId: enrId,
        studentId: safeString(a.studentId),
        lecturerId: lec1,
        lecturerIdSem2: lec2,
        updatedAt: nowIso
      };
    });

  store.subjectStudentLecturers = [
    ...store.subjectStudentLecturers.filter((r) => !csIdSet.has(r.classSubjectId)),
    ...normalized
  ];
  notifyListeners();

  await postData('SAVE_SUBJECT_STUDENT_LECTURERS', {
    academicYearId: payload.academicYearId,
    masterSubjectId: payload.masterSubjectId,
    classSubjectIds: Array.from(csIdSet),
    assignments: normalized
  });
};

export const bulkCreateSubjectAssignments = async (
  assignments: { masterSubjectId: string; lecturerId: string; classId: string; lecturerIdSem2?: string }[]
) => {
  if (assignments.length === 0) return;

  const validAssignments: ClassSubject[] = [];
  for (const a of assignments) {
    const id = generateClassSubjectId(a.classId, a.masterSubjectId);
    const exists = store.classSubjects.find(
      (cs) => cs.id === id || (cs.classId === a.classId && cs.masterSubjectId === a.masterSubjectId)
    );
    if (!exists) {
      const cleanSem2 = safeString(a.lecturerIdSem2);
      validAssignments.push({
        id,
        masterSubjectId: a.masterSubjectId,
        lecturerId: a.lecturerId,
        lecturerIdSem2: cleanSem2 && cleanSem2 !== a.lecturerId ? cleanSem2 : undefined,
        classId: a.classId,
        status: GradeStatus.DRAFT
      });
    }
  }
  if (validAssignments.length === 0) return;

  store.classSubjects.push(...validAssignments);
  notifyListeners();
  await postData('CREATE_GENERIC', { sheet: 'class_subjects', data: validAssignments });
};

export const assignStudentToClass = async (studentId: string, classId: string) => {
  await bulkAssignStudentsToClass([studentId], classId);
};

export const bulkAssignStudentsToClass = async (studentIds: string[], classId: string) => {
  if (studentIds.length === 0) return;
  const targetClass = store.classes.find((c) => c.id === classId);
  if (!targetClass) throw new Error('Class not found');

  const yearClassIds = store.classes
    .filter((c) => c.academicYearId === targetClass.academicYearId)
    .map((c) => c.id);

  const newEnrollments: StudentEnrollment[] = [];
  for (const sId of studentIds) {
    const existing = store.enrollments.find((e) => e.studentId === sId && yearClassIds.includes(e.classId));
    if (!existing) {
      newEnrollments.push({ id: generateEnrollmentId(classId, sId), studentId: sId, classId });
    }
  }
  if (newEnrollments.length === 0) return;

  store.enrollments.push(...newEnrollments);
  notifyListeners();
  await postData('CREATE_GENERIC', { sheet: 'student_enrollments', data: newEnrollments });
};

export const removeSubjectAssignment = async (id: string) => {
  store.classSubjects = store.classSubjects.filter((cs) => cs.id !== id);
  notifyListeners();
  await postData('DELETE_GENERIC', { sheet: 'class_subjects', id });
};

export const removeStudentFromClass = async (studentId: string, classId: string) => {
  const target = store.enrollments.find((e) => e.studentId === studentId && e.classId === classId);
  if (target) {
    store.enrollments = store.enrollments.filter((e) => e.id !== target.id);
    notifyListeners();
    await postData('DELETE_GENERIC', { sheet: 'student_enrollments', id: target.id });
  }
};

export interface UninputtedSubjectItem {
  classSubjectId: string;
  subjectName: string;
  subjectCode: string;
  lecturerId: string;
  lecturerName: string;
  gradedCount: number;
  totalStudents: number;
}

export interface UninputtedClassColumn {
  classObj: Class;
  studentCount: number;
  totalSubjectsInClass: number;
  inputtedSubjectsInClass: number;
  missingSubjects: UninputtedSubjectItem[];
}

export interface SemesterCompletenessReport {
  semester: 1 | 2;
  totalSubjectsCount: number;
  inputtedSubjectsCount: number;
  missingSubjectsCount: number;
  emptyClassesCount: number;
  isComplete: boolean;
  allClassesColumns: UninputtedClassColumn[];
  uninputtedByClass: UninputtedClassColumn[];
}

export const getSemesterUninputtedSubjectsByClass = (
  yearId: string,
  semester: 1 | 2,
  isFemaleAdmin?: boolean
): SemesterCompletenessReport => {
  const classesInYear = store.classes.filter((c) => {
    if (c.academicYearId !== yearId) return false;
    if (isFemaleAdmin && normalizeGender(c.gender) !== 'FEMALE') return false;
    return true;
  });

  const userMap = new Map(store.users.map((u) => [u.id, u]));
  const masterMap = new Map(store.masterSubjects.map((m) => [m.id, m]));

  let totalSubjectsCount = 0;
  let inputtedSubjectsCount = 0;
  let missingSubjectsCount = 0;
  let emptyClassesCount = 0;
  const allClassesColumns: UninputtedClassColumn[] = [];
  const uninputtedByClass: UninputtedClassColumn[] = [];

  for (const cls of classesInYear) {
    const classEnrollments = store.enrollments.filter((e) => {
      if (e.classId !== cls.id) return false;
      const student = userMap.get(e.studentId);
      return Boolean(student && student.role === Role.STUDENT && (!student.status || student.status === UserStatus.ACTIVE));
    });
    const assignedSubjects = store.classSubjects.filter((cs) => cs.classId === cls.id);

    if (classEnrollments.length === 0) {
      if (assignedSubjects.length > 0) emptyClassesCount++;
      continue;
    }

    const missingSubjects: UninputtedSubjectItem[] = [];
    let inputtedInClass = 0;

    for (const cs of assignedSubjects) {
      totalSubjectsCount++;
      const master = masterMap.get(cs.masterSubjectId);
      const effLecId = getEffectiveClassSubjectLecturer(cs, semester);
      const lecturer = userMap.get(effLecId);
      const isGroupCs = isMultiLecturerClassSubject(cs.id);

      let gradedCount = 0;
      const missingLecNames = new Set<string>();
      for (const enr of classEnrollments) {
        const g = store.grades.find((gr) => gr.enrollmentId === enr.id && gr.classSubjectId === cs.id);
        const isSub = Boolean(
          g &&
            (semester === 1
              ? Boolean(g.sem1_submitted) || Number(g.sem1_uts || 0) + Number(g.sem1_uas || 0) > 0
              : Boolean(g.sem2_submitted) || Number(g.sem2_uts || 0) + Number(g.sem2_uas || 0) > 0)
        );
        if (isSub) {
          gradedCount++;
        } else if (isGroupCs) {
          const stuLecId = getEffectiveStudentLecturer(cs, enr.id, enr.studentId, semester);
          const stuLec = userMap.get(stuLecId);
          missingLecNames.add(stuLec ? stuLec.name : stuLecId);
        }
      }

      if (gradedCount >= classEnrollments.length) {
        inputtedSubjectsCount++;
        inputtedInClass++;
      } else {
        missingSubjectsCount++;
        const displayMissingLecturer = isGroupCs
          ? missingLecNames.size > 0
            ? `${MULTI_LECTURER_LABEL} (${Array.from(missingLecNames).join('، ')})`
            : MULTI_LECTURER_LABEL
          : lecturer
            ? lecturer.name
            : effLecId;
        missingSubjects.push({
          classSubjectId: cs.id,
          subjectName: master ? master.name : cs.masterSubjectId,
          subjectCode: master ? master.id : cs.masterSubjectId,
          lecturerId: effLecId,
          lecturerName: displayMissingLecturer,
          gradedCount,
          totalStudents: classEnrollments.length
        });
      }
    }

    const colData: UninputtedClassColumn = {
      classObj: cls,
      studentCount: classEnrollments.length,
      totalSubjectsInClass: assignedSubjects.length,
      inputtedSubjectsInClass: inputtedInClass,
      missingSubjects
    };
    allClassesColumns.push(colData);
    if (missingSubjects.length > 0) uninputtedByClass.push(colData);
  }

  return {
    semester,
    totalSubjectsCount,
    inputtedSubjectsCount,
    missingSubjectsCount,
    emptyClassesCount,
    isComplete: totalSubjectsCount > 0 && missingSubjectsCount === 0,
    allClassesColumns,
    uninputtedByClass
  };
};

export const toggleSemesterStatus = async (yearId: string, sem: 1 | 2, val: boolean) => {
  const y = store.academicYears.find((x) => x.id === yearId);
  if (y) {
    if (sem === 1) y.isSem1Active = val;
    else y.isSem2Active = val;
    notifyListeners();
    await postData('UPDATE_YEAR_STATUS', { id: yearId, sem, val });

    if (!val) {
      const openApprovedReqs = store.gradeEditRequests.filter(
        (r) =>
          r.academicYearId === yearId &&
          !r.isRemidi &&
          r.semester === sem &&
          r.status === 'APPROVED'
      );
      for (const req of openApprovedReqs) {
        try {
          await respondGradeEditRequest(req.id, 'COMPLETED');
        } catch (err) {
          console.warn('Could not close approved edit request on semester lock:', err);
        }
      }
    }
  }
};

export const getLecturerSubjects = async (lecturerId: string, yearId: string): Promise<SubjectView[]> => {
  const classesInYear = store.classes.filter((c) => c.academicYearId === yearId);
  const classMap = new Map(classesInYear.map((c) => [c.id, c]));
  const yearClassIds = new Set(classesInYear.map((c) => c.id));
  const csInYear = store.classSubjects.filter((cs) => yearClassIds.has(cs.classId));
  const csMap = new Map(csInYear.map((cs) => [cs.id, cs]));
  const masterMap = new Map(store.masterSubjects.map((m) => [m.id, m]));

  const results: SubjectView[] = [];
  const handledCsIdsByGroup = new Set<string>();

  // 1. Kumpulkan kelompok pengampu (subject_student_lecturers) milik dosen ini, digabung per (masterSubjectId, gender)
  const mySslInYear = store.subjectStudentLecturers.filter((ssl) => {
    if (!csMap.has(ssl.classSubjectId)) return false;
    return ssl.lecturerId === lecturerId || ssl.lecturerIdSem2 === lecturerId;
  });

  const groupsByKey = new Map<string, SubjectStudentLecturer[]>();
  mySslInYear.forEach((ssl) => {
    const cs = csMap.get(ssl.classSubjectId);
    const cls = cs ? classMap.get(cs.classId) : undefined;
    const gender = cls ? normalizeGender(cls.gender) : 'MALE';
    const key = `${ssl.masterSubjectId}__${gender}`;
    const list = groupsByKey.get(key) || [];
    list.push(ssl);
    groupsByKey.set(key, list);
  });

  groupsByKey.forEach((rows, key) => {
    const [masterSubjectId, gender] = key.split('__');
    const master = masterMap.get(masterSubjectId);
    const uniqueCsIds = Array.from(new Set(rows.map((r) => r.classSubjectId)));
    uniqueCsIds.forEach((id) => handledCsIdsByGroup.add(id));

    const involvedClasses: Class[] = [];
    const seenClassIds = new Set<string>();
    uniqueCsIds.forEach((csId) => {
      const cs = csMap.get(csId);
      const cls = cs ? classMap.get(cs.classId) : undefined;
      if (cls && !seenClassIds.has(cls.id)) {
        seenClassIds.add(cls.id);
        involvedClasses.push(cls);
      }
    });

    const canS1 = rows.some((r) => r.lecturerId === lecturerId);
    const canS2 = rows.some((r) => (r.lecturerIdSem2 || r.lecturerId) === lecturerId);
    const allowedSemesters: (1 | 2)[] = [];
    if (canS1) allowedSemesters.push(1);
    if (canS2) allowedSemesters.push(2);

    const uniqueStudents = new Set(rows.map((r) => r.enrollmentId));
    const allPublished = uniqueCsIds.every((id) => csMap.get(id)?.status === GradeStatus.PUBLISHED);
    const classLabel =
      involvedClasses.length > 1
        ? `${involvedClasses.map((c) => c.name).join(' + ')} (مجموعتي)`
        : involvedClasses.length === 1
          ? `${involvedClasses[0].name} — مجموعتي`
          : 'مجموعتي';

    results.push({
      id: `GROUP_${yearId}_${masterSubjectId}_${gender}`,
      masterSubjectId,
      subjectName: master ? master.name : masterSubjectId,
      subjectCode: master ? master.id : masterSubjectId,
      sks: master ? master.sks : 0,
      className: classLabel,
      classId: involvedClasses[0]?.id || '',
      lecturerId,
      academicYearId: yearId,
      status: allPublished ? GradeStatus.PUBLISHED : GradeStatus.DRAFT,
      isGroupView: true,
      groupClassSubjectIds: uniqueCsIds,
      allowedSemesters,
      isMultiLecturerGroup: true,
      groupStudentCount: uniqueStudents.size
    });
  });

  // 2. Mata kuliah reguler (termasuk yang diganti pengampunya pada Semester 2)
  csInYear.forEach((cs) => {
    const canS1 = getEffectiveClassSubjectLecturer(cs, 1) === lecturerId;
    const canS2 = getEffectiveClassSubjectLecturer(cs, 2) === lecturerId;
    if (!canS1 && !canS2) return;

    // Jika matkul ini sudah dibagi ke kelompok multi-dosen:
    if (isMultiLecturerClassSubject(cs.id)) {
      // Jika dosen ini sudah punya kartu kelompok untuk matkul ini, jangan duplikat
      if (handledCsIdsByGroup.has(cs.id)) return;
      // Cek apakah masih ada mahasiswa yang belum masuk kelompok mana pun
      const assignedEnrIds = new Set(
        store.subjectStudentLecturers.filter((x) => x.classSubjectId === cs.id).map((x) => x.enrollmentId)
      );
      const hasUnassigned = store.enrollments.some((e) => e.classId === cs.classId && !assignedEnrIds.has(e.id));
      if (!hasUnassigned) return;
    }

    const allowedSemesters: (1 | 2)[] = [];
    if (canS1) allowedSemesters.push(1);
    if (canS2) allowedSemesters.push(2);

    results.push({
      ...joinClassSubject(cs),
      allowedSemesters
    });
  });

  return results;
};

export interface ClassStudentGradeRow {
  student: User;
  grade: GradeRecord;
  className?: string;
  classSubjectId?: string;
  canEditSem1?: boolean;
  canEditSem2?: boolean;
}

const buildNormalizedGradeRecord = (enrollmentId: string, classSubjectId: string): GradeRecord => {
  const existing = store.grades.find(
    (g) => g.enrollmentId === enrollmentId && g.classSubjectId === classSubjectId
  );
  if (!existing) {
    return {
      enrollmentId,
      classSubjectId,
      sem1_uts: 0,
      sem1_uas: 0,
      sem1_input_type: 'COMPONENT',
      sem1_submitted: false,
      sem2_uts: 0,
      sem2_uas: 0,
      sem2_input_type: 'COMPONENT',
      sem2_submitted: false
    };
  }
  const hasLegacySem1 =
    Boolean(existing.sem1_submitted) || Number(existing.sem1_uts || 0) + Number(existing.sem1_uas || 0) > 0;
  const hasLegacySem2 =
    Boolean(existing.sem2_submitted) || Number(existing.sem2_uts || 0) + Number(existing.sem2_uas || 0) > 0;
  return {
    ...existing,
    sem1_input_type: existing.sem1_input_type || 'COMPONENT',
    sem2_input_type: existing.sem2_input_type || 'COMPONENT',
    sem1_submitted: hasLegacySem1,
    sem2_submitted: hasLegacySem2
  };
};

export const getClassStudents = async (
  subjectOrId: string | SubjectView,
  lecturerId?: string,
  semester?: 1 | 2
): Promise<ClassStudentGradeRow[]> => {
  const classMap = new Map(store.classes.map((c) => [c.id, c]));
  const userMap = new Map(store.users.map((u) => [u.id, u]));

  // Mode Kelompok Multi-Dosen (1 kelas terpecah atau lintas kelas seperti Tamhidi 1 + Tamhidi 2)
  if (typeof subjectOrId !== 'string' && subjectOrId.isGroupView && subjectOrId.groupClassSubjectIds) {
    const csIdSet = new Set(subjectOrId.groupClassSubjectIds);
    const targetLecId = lecturerId || subjectOrId.lecturerId;
    const rows: ClassStudentGradeRow[] = [];

    const matchingSsl = store.subjectStudentLecturers.filter((ssl) => {
      if (!csIdSet.has(ssl.classSubjectId)) return false;
      const canS1 = ssl.lecturerId === targetLecId;
      const canS2 = (ssl.lecturerIdSem2 || ssl.lecturerId) === targetLecId;
      if (semester === 1) return canS1;
      if (semester === 2) return canS2;
      return canS1 || canS2;
    });

    const seenKeys = new Set<string>();
    matchingSsl.forEach((ssl) => {
      const key = `${ssl.classSubjectId}__${ssl.enrollmentId}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);

      const enr = store.enrollments.find((e) => e.id === ssl.enrollmentId);
      const student = userMap.get(enr ? enr.studentId : ssl.studentId);
      if (!student) return;
      const cs = store.classSubjects.find((x) => x.id === ssl.classSubjectId);
      const cls = cs ? classMap.get(cs.classId) : enr ? classMap.get(enr.classId) : undefined;

      rows.push({
        student,
        grade: buildNormalizedGradeRecord(ssl.enrollmentId, ssl.classSubjectId),
        className: cls?.name,
        classSubjectId: ssl.classSubjectId,
        canEditSem1: ssl.lecturerId === targetLecId,
        canEditSem2: (ssl.lecturerIdSem2 || ssl.lecturerId) === targetLecId
      });
    });

    rows.sort((a, b) => {
      const cCmp = (a.className || '').localeCompare(b.className || '');
      if (cCmp !== 0) return cCmp;
      return a.student.name.localeCompare(b.student.name);
    });
    return rows;
  }

  const classSubjectId = typeof subjectOrId === 'string' ? subjectOrId : subjectOrId.id;
  const cs = store.classSubjects.find((x) => x.id === classSubjectId);
  if (!cs) return [];

  const cls = classMap.get(cs.classId);
  const isGroupCs = isMultiLecturerClassSubject(cs.id);
  const enrollments = store.enrollments.filter((e) => e.classId === cs.classId);

  return enrollments
    .map((enr): ClassStudentGradeRow | null => {
      const student = userMap.get(enr.studentId);
      if (!student) return null;

      if (lecturerId) {
        const canS1 = getEffectiveStudentLecturer(cs, enr.id, enr.studentId, 1) === lecturerId;
        const canS2 = getEffectiveStudentLecturer(cs, enr.id, enr.studentId, 2) === lecturerId;
        if (isGroupCs) {
          if (semester === 1 && !canS1) return null;
          if (semester === 2 && !canS2) return null;
          if (!semester && !canS1 && !canS2) return null;
        }
        return {
          student,
          grade: buildNormalizedGradeRecord(enr.id, classSubjectId),
          className: cls?.name || '',
          classSubjectId,
          canEditSem1: canS1,
          canEditSem2: canS2
        };
      }

      return {
        student,
        grade: buildNormalizedGradeRecord(enr.id, classSubjectId),
        className: cls?.name || '',
        classSubjectId,
        canEditSem1: true,
        canEditSem2: true
      };
    })
    .filter((x): x is ClassStudentGradeRow => x !== null);
};

export const getStudentGrades = async (
  studentId: string,
  yearId: string,
  classId?: string
): Promise<StudentGradeView[]> => {
  const classesInYear = store.classes.filter((c) => c.academicYearId === yearId && (!classId || c.id === classId));
  const yearClassIds = classesInYear.map((c) => c.id);
  const myEnrollments = store.enrollments.filter((e) => e.studentId === studentId && yearClassIds.includes(e.classId));
  const results: StudentGradeView[] = [];
  const isRemidiPublished = Boolean(store.remidiSettings[yearId]?.isPublished);
  const yearObj = store.academicYears.find((y) => y.id === yearId);

  for (const enr of myEnrollments) {
    const cls = store.classes.find((c) => c.id === enr.classId);
    const classSubjects = store.classSubjects.filter((cs) => cs.classId === enr.classId);
    for (const cs of classSubjects) {
      const master = store.masterSubjects.find((m) => m.id === cs.masterSubjectId);
      const lec1Id = getEffectiveStudentLecturer(cs, enr.id, studentId, 1);
      const lec2Id = getEffectiveStudentLecturer(cs, enr.id, studentId, 2);
      const lec1 = store.users.find((u) => u.id === lec1Id);
      const lec2 = store.users.find((u) => u.id === lec2Id);
      const lecturerName =
        lec1Id !== lec2Id && lec1 && lec2
          ? `${lec1.name} / ${lec2.name}`
          : lec1
            ? lec1.name
            : lec2
              ? lec2.name
              : 'Unknown';
      const grade = store.grades.find((g) => g.enrollmentId === enr.id && g.classSubjectId === cs.id);

      let s1 = grade ? grade.sem1_uts + grade.sem1_uas : 0;
      let s2 = grade ? grade.sem2_uts + grade.sem2_uas : 0;
      const hasSem1 = Boolean(grade && (grade.sem1_submitted || s1 > 0));
      const hasSem2 = Boolean(grade && (grade.sem2_submitted || s2 > 0));
      const hasGrade = Boolean(
        hasSem1 || hasSem2 || cs.status === GradeStatus.PUBLISHED || cs.status === GradeStatus.SUBMITTED
      );

      if (isRemidiPublished) {
        const rem1 = store.remidiRecords.find(
          (r) =>
            r.academicYearId === yearId &&
            r.classSubjectId === cs.id &&
            r.studentId === studentId &&
            r.semester === 1 &&
            r.isEligible &&
            r.remidiScore !== undefined
        );
        if (rem1 && rem1.remidiScore !== undefined) {
          s1 = rem1.remidiScore >= 60 ? 60 : rem1.remidiScore;
        }
        const rem2 = store.remidiRecords.find(
          (r) =>
            r.academicYearId === yearId &&
            r.classSubjectId === cs.id &&
            r.studentId === studentId &&
            r.semester === 2 &&
            r.isEligible &&
            r.remidiScore !== undefined
        );
        if (rem2 && rem2.remidiScore !== undefined) {
          s2 = rem2.remidiScore >= 60 ? 60 : rem2.remidiScore;
        }
      }

      results.push({
        classSubjectId: cs.id,
        masterSubjectId: cs.masterSubjectId,
        subjectName: master ? master.name : 'Unknown',
        subjectCode: master ? master.id : '???',
        sks: master ? master.sks : 0,
        lecturerName,
        sem1_total: s1,
        sem2_total: s2,
        final_average: hasSem1 && hasSem2 ? (s1 + s2) / 2 : hasSem1 ? s1 : hasSem2 ? s2 : 0,
        hasSem1,
        hasSem2,
        hasGrade,
        yearId,
        yearName: yearObj?.name,
        classId: cls?.id,
        className: cls?.name,
        status: cs.status
      });
    }
  }
  return results;
};

export const compareAcademicYearsAsc = (a?: AcademicYear, b?: AcademicYear): number => {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const tA = a.startDate ? Date.parse(a.startDate) : NaN;
  const tB = b.startDate ? Date.parse(b.startDate) : NaN;
  if (!isNaN(tA) && !isNaN(tB) && tA !== tB) return tA - tB;

  const extractFirstYearNum = (str: string): number => {
    const match = String(str || '').match(/\d{4}/);
    return match ? parseInt(match[0], 10) : NaN;
  };
  const numA = extractFirstYearNum(a.name || a.id);
  const numB = extractFirstYearNum(b.name || b.id);
  if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numA - numB;

  return String(a.name || a.id).localeCompare(String(b.name || b.id));
};

export const getAcademicPredicate = (score: number | null): string => {
  if (score === null || isNaN(score)) return '—';
  if (score >= 90) return 'ممتاز';
  if (score >= 80) return 'جيد جداً';
  if (score >= 70) return 'جيد';
  if (score >= 60) return 'مقبول';
  return 'راسب';
};

export const getKhsEnrolledStudents = async (
  yearId: string,
  classId?: string,
  isFemaleAdmin?: boolean
): Promise<
  {
    student: User;
    classObj: Class;
    enrollmentId: string;
    totalAcademicYearsCount: number;
    hasRepeatedClass: boolean;
  }[]
> => {
  const enrollmentsByStudent = new Map<string, StudentEnrollment[]>();
  store.enrollments.forEach((e) => {
    const arr = enrollmentsByStudent.get(e.studentId) || [];
    arr.push(e);
    enrollmentsByStudent.set(e.studentId, arr);
  });

  const classesInYear = store.classes.filter((c) => {
    if (yearId && c.academicYearId !== yearId) return false;
    if (classId && c.id !== classId) return false;
    if (isFemaleAdmin && normalizeGender(c.gender) !== 'FEMALE') return false;
    return true;
  });

  const classMap = new Map(classesInYear.map((c) => [c.id, c]));
  const allClassMap = new Map(store.classes.map((c) => [c.id, c]));
  const userMap = new Map(store.users.map((u) => [u.id, u]));

  const matchingEnrollments = store.enrollments.filter((e) => classMap.has(e.classId));
  const result: {
    student: User;
    classObj: Class;
    enrollmentId: string;
    totalAcademicYearsCount: number;
    hasRepeatedClass: boolean;
  }[] = [];

  const seenStudentIds = new Set<string>();
  for (const enr of matchingEnrollments) {
    if (seenStudentIds.has(enr.studentId)) continue;
    const student = userMap.get(enr.studentId);
    const cls = classMap.get(enr.classId);
    if (!student || !cls) continue;
    if (student.role !== Role.STUDENT) continue;
    if (student.status && student.status !== UserStatus.ACTIVE) continue;
    if (isFemaleAdmin && normalizeGender(student.gender) !== 'FEMALE') continue;

    seenStudentIds.add(enr.studentId);
    const allStudentEnrollments = enrollmentsByStudent.get(student.id) || [];
    const distinctYearIds = new Set<string>();
    const classLevelCounts = new Map<string, number>();

    allStudentEnrollments.forEach((se) => {
      const c = allClassMap.get(se.classId);
      if (c && c.academicYearId) {
        distinctYearIds.add(c.academicYearId);
        const lvlKey = getClassLevelCode(c.name).toUpperCase() || c.name.trim();
        classLevelCounts.set(lvlKey, (classLevelCounts.get(lvlKey) || 0) + 1);
      }
    });

    let hasRepeatedClass = false;
    classLevelCounts.forEach((cnt) => {
      if (cnt > 1) hasRepeatedClass = true;
    });

    result.push({
      student,
      classObj: cls,
      enrollmentId: enr.id,
      totalAcademicYearsCount: distinctYearIds.size || 1,
      hasRepeatedClass
    });
  }

  result.sort((a, b) => a.student.name.localeCompare(b.student.name));
  return result;
};

export const getStudentAcademicHistory = async (studentId: string): Promise<StudentAcademicHistory | null> => {
  const student = store.users.find((u) => u.id === studentId);
  if (!student) return null;

  const yearMap = new Map(store.academicYears.map((y) => [y.id, y]));
  const classMap = new Map(store.classes.map((c) => [c.id, c]));
  const masterSubMap = new Map(store.masterSubjects.map((m) => [m.id, m]));

  const rawEnrollments = store.enrollments.filter((e) => e.studentId === studentId);
  const validEnrItems: {
    enrollment: StudentEnrollment;
    classObj: Class;
    yearObj: AcademicYear;
    classLevelKey: string;
  }[] = [];

  for (const enr of rawEnrollments) {
    const cls = classMap.get(enr.classId);
    if (!cls) continue;
    const yr = yearMap.get(cls.academicYearId);
    if (!yr) continue;
    const classLevelKey = getClassLevelCode(cls.name).toUpperCase() || cls.name.trim();
    validEnrItems.push({ enrollment: enr, classObj: cls, yearObj: yr, classLevelKey });
  }

  validEnrItems.sort((a, b) => compareAcademicYearsAsc(a.yearObj, b.yearObj));

  const dedupedEnrItems: typeof validEnrItems = [];
  const seenYearClass = new Set<string>();
  for (const item of validEnrItems) {
    const key = `${item.yearObj.id}__${item.classObj.id}`;
    if (!seenYearClass.has(key)) {
      seenYearClass.add(key);
      dedupedEnrItems.push(item);
    }
  }

  const groupsByClassLevel = new Map<string, typeof dedupedEnrItems>();
  for (const item of dedupedEnrItems) {
    const list = groupsByClassLevel.get(item.classLevelKey) || [];
    list.push(item);
    groupsByClassLevel.set(item.classLevelKey, list);
  }

  let repeatCount = 0;
  const yearColumns: AcademicHistoryYearColumn[] = dedupedEnrItems.map((item) => {
    const sameClassList = groupsByClassLevel.get(item.classLevelKey) || [item];
    const indexInClassGroup = sameClassList.indexOf(item);
    const totalAttempts = sameClassList.length;
    const isRepeatedLater = indexInClassGroup >= 0 && indexInClassGroup < totalAttempts - 1;
    const isRepeatAttempt = indexInClassGroup > 0;
    const nextAttempt = isRepeatedLater ? sameClassList[indexInClassGroup + 1] : undefined;
    if (isRepeatAttempt) repeatCount++;

    return {
      enrollmentId: item.enrollment.id,
      academicYearId: item.yearObj.id,
      academicYearName: item.yearObj.name,
      startDate: item.yearObj.startDate,
      classId: item.classObj.id,
      className: item.classObj.name,
      classGender: normalizeGender(item.classObj.gender),
      classLevelCode: item.classLevelKey,
      attemptNumber: indexInClassGroup + 1,
      totalAttemptsForClass: totalAttempts,
      isRepeatedLater,
      isRepeatAttempt,
      repeatedInYearName: nextAttempt?.yearObj.name,
      yearAverage: null
    };
  });

  const subjectCatalogMap = new Map<
    string,
    { subjectKey: string; masterSubjectId: string; subjectCode: string; subjectName: string; sks: number }
  >();

  for (const col of yearColumns) {
    const classSubjects = store.classSubjects.filter((cs) => cs.classId === col.classId);
    for (const cs of classSubjects) {
      const master = masterSubMap.get(cs.masterSubjectId);
      const subjectName = master ? master.name.trim() : cs.masterSubjectId;
      const subjectCode = master ? master.id : cs.masterSubjectId;
      const subjectKey = subjectName.toLowerCase();
      if (!subjectCatalogMap.has(subjectKey)) {
        subjectCatalogMap.set(subjectKey, {
          subjectKey,
          masterSubjectId: cs.masterSubjectId,
          subjectCode,
          subjectName,
          sks: master ? master.sks : 0
        });
      }
    }
  }

  const subjectRows: AcademicHistorySubjectRow[] = [];
  const yearScoreAccumulators = new Map<string, { sum: number; count: number }>();
  yearColumns.forEach((col) => yearScoreAccumulators.set(col.enrollmentId, { sum: 0, count: 0 }));

  subjectCatalogMap.forEach((subMeta) => {
    const cellsByEnrollmentId: Record<string, AcademicHistorySubjectCell> = {};
    let countedSum = 0;
    let countedYearsCount = 0;

    for (const col of yearColumns) {
      const classSubjectsInCol = store.classSubjects.filter((cs) => cs.classId === col.classId);
      const matchingCs = classSubjectsInCol.find((cs) => {
        const m = masterSubMap.get(cs.masterSubjectId);
        const nameKey = (m ? m.name.trim() : cs.masterSubjectId).toLowerCase();
        return nameKey === subMeta.subjectKey || cs.masterSubjectId === subMeta.masterSubjectId;
      });

      if (!matchingCs) {
        cellsByEnrollmentId[col.enrollmentId] = {
          enrollmentId: col.enrollmentId,
          academicYearId: col.academicYearId,
          enrolledInSubject: false,
          hasGrade: false,
          sem1Score: null,
          sem2Score: null,
          finalScore: null,
          isCountedInAverage: false,
          isExcludedDueToRepeat: false
        };
        continue;
      }

      const grade = store.grades.find(
        (g) => g.enrollmentId === col.enrollmentId && g.classSubjectId === matchingCs.id
      );

      let s1 = grade ? (Number(grade.sem1_uts) || 0) + (Number(grade.sem1_uas) || 0) : 0;
      let s2 = grade ? (Number(grade.sem2_uts) || 0) + (Number(grade.sem2_uas) || 0) : 0;
      const hasSem1 = Boolean(grade && (grade.sem1_submitted || s1 > 0));
      const hasSem2 = Boolean(grade && (grade.sem2_submitted || s2 > 0));

      if (store.remidiSettings[col.academicYearId]?.isPublished) {
        const rem1 = store.remidiRecords.find(
          (r) =>
            r.academicYearId === col.academicYearId &&
            r.classSubjectId === matchingCs.id &&
            r.studentId === studentId &&
            r.semester === 1 &&
            r.isEligible &&
            r.remidiScore !== undefined
        );
        if (rem1 && rem1.remidiScore !== undefined) s1 = rem1.remidiScore >= 60 ? 60 : rem1.remidiScore;

        const rem2 = store.remidiRecords.find(
          (r) =>
            r.academicYearId === col.academicYearId &&
            r.classSubjectId === matchingCs.id &&
            r.studentId === studentId &&
            r.semester === 2 &&
            r.isEligible &&
            r.remidiScore !== undefined
        );
        if (rem2 && rem2.remidiScore !== undefined) s2 = rem2.remidiScore >= 60 ? 60 : rem2.remidiScore;
      }

      const hasGrade = Boolean(hasSem1 || hasSem2);
      let finalScore: number | null = null;
      if (hasGrade) {
        if (hasSem1 && hasSem2) finalScore = (s1 + s2) / 2;
        else if (hasSem1) finalScore = s1;
        else if (hasSem2) finalScore = s2;
      }

      const isExcludedDueToRepeat = Boolean(hasGrade && col.isRepeatedLater);
      const isCountedInAverage = Boolean(hasGrade && !col.isRepeatedLater && finalScore !== null);

      if (isCountedInAverage && finalScore !== null) {
        countedSum += finalScore;
        countedYearsCount++;
      }

      if (hasGrade && finalScore !== null) {
        const acc = yearScoreAccumulators.get(col.enrollmentId);
        if (acc) {
          acc.sum += finalScore;
          acc.count += 1;
        }
      }

      cellsByEnrollmentId[col.enrollmentId] = {
        enrollmentId: col.enrollmentId,
        academicYearId: col.academicYearId,
        classSubjectId: matchingCs.id,
        enrolledInSubject: true,
        hasGrade,
        sem1Score: hasSem1 ? s1 : null,
        sem2Score: hasSem2 ? s2 : null,
        finalScore,
        status: matchingCs.status,
        isCountedInAverage,
        isExcludedDueToRepeat
      };
    }

    const averageScore = countedYearsCount > 0 ? countedSum / countedYearsCount : null;
    subjectRows.push({
      subjectKey: subMeta.subjectKey,
      masterSubjectId: subMeta.masterSubjectId,
      subjectCode: subMeta.subjectCode,
      subjectName: subMeta.subjectName,
      sks: subMeta.sks,
      cellsByEnrollmentId,
      averageScore,
      countedYearsCount,
      predicate: getAcademicPredicate(averageScore)
    });
  });

  yearColumns.forEach((col) => {
    const acc = yearScoreAccumulators.get(col.enrollmentId);
    col.yearAverage = acc && acc.count > 0 ? acc.sum / acc.count : null;
  });

  const validSubjectAverages = subjectRows
    .map((r) => r.averageScore)
    .filter((v): v is number => v !== null && !isNaN(v));
  const overallAverage =
    validSubjectAverages.length > 0
      ? validSubjectAverages.reduce((acc, v) => acc + v, 0) / validSubjectAverages.length
      : null;

  return {
    student,
    totalAcademicYears: new Set(yearColumns.map((c) => c.academicYearId)).size,
    uniqueClassesCount: groupsByClassLevel.size,
    repeatCount,
    yearColumns,
    subjectRows,
    overallAverage,
    overallPredicate: getAcademicPredicate(overallAverage)
  };
};

export const getAllStudentGrades = async (studentId: string): Promise<StudentGradeView[]> => {
  const history = await getStudentAcademicHistory(studentId);
  if (!history) return [];
  const results: StudentGradeView[] = [];
  for (const col of history.yearColumns) {
    const gradesInYear = await getStudentGrades(studentId, col.academicYearId, col.classId);
    gradesInYear.forEach((g) => results.push({ ...g, isRepeat: col.isRepeatedLater }));
  }
  return results;
};

export const getClassRecap = async (
  classId: string
): Promise<{ subjects: MasterSubject[]; rows: ClassRecapRow[] }> => {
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

  const rows = enrollments
    .map((enr) => {
      const student = store.users.find((u) => u.id === enr.studentId);
      if (!student) return null;
      const row: ClassRecapRow = { student, grades: {}, totalScore: 0, finalAverage: 0 };
      let sum = 0;
      let count = 0;

      classSubjects.forEach((cs) => {
        const masterId = csToMaster.get(cs.id);
        if (!masterId) return;
        const g = store.grades.find((x) => x.enrollmentId === enr.id && x.classSubjectId === cs.id);
        const s1 = g ? g.sem1_uts + g.sem1_uas : 0;
        const s2 = g ? g.sem2_uts + g.sem2_uas : 0;
        const avg = (s1 + s2) / 2;
        row.grades[masterId] = { sem1: s1, sem2: s2, avg };
        sum += avg;
        count++;
      });

      row.totalScore = sum;
      row.finalAverage = count > 0 ? sum / count : 0;
      return row;
    })
    .filter((r): r is ClassRecapRow => r !== null);

  rows.sort((a, b) => a.student.name.localeCompare(b.student.name));
  return { subjects: masterSubjects, rows };
};

// --- PDF GENERATION (Routed exclusively through authenticated cPanel PHP gateway) ---
export const generatePdf = async (
  studentId: string,
  type: 'DEFAULT' | 'SEM1' | 'SEM2' | 'YEARLY' = 'DEFAULT',
  yearId?: string
): Promise<{ base64: string; filename: string }> => {
  const params: Record<string, string> = {
    action: 'GENERATE_PDF',
    studentId,
    pdfType: type
  };
  if (yearId) params.yearId = yearId;
  const json = await apiGet<{ base64: string; filename: string }>(params, 1);
  return { base64: json.base64, filename: json.filename };
};

export const generateLecturerSubjectPdf = async (
  classSubjectId: string,
  pdfType: 'SEM1' | 'SEM2' | 'YEARLY',
  yearId?: string
): Promise<{ base64: string; filename: string }> => {
  const params: Record<string, string> = {
    action: 'GENERATE_LECTURER_PDF',
    classSubjectId,
    pdfType,
    semester: pdfType === 'SEM2' ? '2' : '1'
  };
  if (yearId) params.yearId = yearId;
  const json = await apiGet<{ base64: string; filename: string }>(params, 1);
  return { base64: json.base64, filename: json.filename };
};
