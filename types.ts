
import React from 'react';

export enum Role {
  STUDENT = 'STUDENT',
  LECTURER = 'LECTURER',
  ADMIN = 'ADMIN',
  ADMIN_PUTRI = 'ADMIN_PUTRI',
  ADMIN_SOAL = 'ADMIN_SOAL',
  ADMIN_SOAL_PUTRI = 'ADMIN_SOAL_PUTRI'
}

export enum GradeStatus {
  DRAFT = 'DRAFT',         // Lecturer can edit
  SUBMITTED = 'SUBMITTED', // Locked for Lecturer, waiting Admin
  PUBLISHED = 'PUBLISHED'  // Visible to Student
}

export enum UserStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE', // Soft Deleted
  ALUMNI = 'ALUMNI',
  DROP_OUT = 'DROP_OUT'
}

// --- NAVIGATION TYPES ---
export type NavGroup = 'dashboard' | 'master' | 'academic' | 'settings';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  group: NavGroup;
}

// --- MASTER DATA ---
export interface User {
  id: string; // NIY or NIM (Unique Key)
  password?: string; // Only used transiently when creating/resetting users; never returned by server
  name: string;
  role: Role;
  gender: 'MALE' | 'FEMALE';
  status: UserStatus;
  mustChangePassword?: boolean;
}

export interface MasterSubject {
  id: string; // e.g. "ARB101" (Primary Key / Code)
  name: string; // e.g. "Bahasa Arab I"
  sks: number; // Credit Points
}

// --- PERIOD DATA ---
export interface AcademicYear {
  id: string;
  name: string; // e.g., "1446/1447"
  isActive: boolean;
  startDate: string; // ISO Date for sorting (Newest logic)
  isSem1Active: boolean;
  isSem2Active: boolean;
}

export interface Class {
  id: string;
  academicYearId: string;
  name: string; // e.g. "Mustawa 1 - A"
  gender: 'MALE' | 'FEMALE'; // Added gender segregation
}

// --- MAPPING / TRANSACTIONAL DATA ---

// 1. Student Enrollment (Student -> Class)
export interface StudentEnrollment {
  id: string;
  studentId: string;
  classId: string; // Links to Class (which links to Year)
}

// 2. Class Subject Assignment (Lecturer -> Subject -> Class)
export interface ClassSubject {
  id: string;
  classId: string;
  masterSubjectId: string; // Link to MasterSubject
  lecturerId: string;
  lecturerIdSem2?: string; // Optional override lecturer for Semester 2 only
  status: GradeStatus;
}

// 2b. Optional Student-Level Multi-Lecturer Group Assignment (Halaqah / Kelompok Pengampu)
export interface SubjectStudentLecturer {
  id: string; // SSL_{classSubjectId}_{enrollmentId}
  academicYearId: string;
  masterSubjectId: string;
  classSubjectId: string;
  enrollmentId: string;
  studentId: string;
  lecturerId: string;
  lecturerIdSem2?: string; // Optional Semester 2 override for this group lecturer
  updatedAt?: string;
}

// 3. Helper View for UI (Joined Data)
export interface SubjectView {
  id: string; // ClassSubject ID (or GROUP_{yearId}_{masterSubjectId}_{gender} for multi-lecturer groups)
  masterSubjectId?: string;
  subjectName: string;
  subjectCode: string;
  sks: number;
  className: string;
  classId: string; // Added for strict filtering
  lecturerId: string;
  lecturerIdSem2?: string;
  academicYearId: string; // Helper for filtering
  status: GradeStatus;
  isGroupView?: boolean;
  groupClassSubjectIds?: string[];
  allowedSemesters?: (1 | 2)[];
  isMultiLecturerGroup?: boolean;
  groupStudentCount?: number;
}

export type GradeInputType = 'COMPONENT' | 'DIRECT';

export type EditRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED';

export interface GradeEditRequest {
  id: string;
  classSubjectId: string;
  lecturerId: string;
  academicYearId: string;
  semester: 1 | 2;
  isRemidi?: boolean; // Permohonan edit khusus nilai remidi
  status: EditRequestStatus;
  requestedAt: string;
  respondedAt?: string;
  notes?: string;
}

export interface GradeRecord {
  enrollmentId: string; // Links Student to Class
  classSubjectId: string; // Links Subject to Class
  sem1_uts: number; // Max 20
  sem1_uas: number; // Max 80
  sem1_input_type?: GradeInputType; // Method used for Sem 1
  sem1_submitted?: boolean; // True once lecturer has saved initial grades
  sem2_uts: number; // Max 20
  sem2_uas: number; // Max 80
  sem2_input_type?: GradeInputType; // Method used for Sem 2
  sem2_submitted?: boolean; // True once lecturer has saved initial grades
}

export interface StudentGradeView {
  classSubjectId?: string;
  masterSubjectId?: string;
  subjectName: string;
  subjectCode: string;
  sks: number;
  lecturerName: string;
  sem1_total: number;
  sem2_total: number;
  final_average: number;
  hasSem1?: boolean;
  hasSem2?: boolean;
  hasGrade?: boolean;
  yearId?: string;
  yearName?: string; // For Transcript
  classId?: string;
  className?: string;
  isRepeat?: boolean; // If true, this is an old grade that was repeated
  status: GradeStatus; // Added status field
}

export interface AcademicHistoryYearColumn {
  enrollmentId: string;
  academicYearId: string;
  academicYearName: string;
  startDate: string;
  classId: string;
  className: string;
  classGender: 'MALE' | 'FEMALE';
  classLevelCode: string;
  attemptNumber: number;
  totalAttemptsForClass: number;
  isRepeatedLater: boolean; // Tahun pertama saat belum lulus & mengulang di tahun berikutnya
  isRepeatAttempt: boolean; // Tahun saat mahasiswa mengulang kelas yang sama
  repeatedInYearName?: string; // Nama tahun akademik berikutnya tempat mahasiswa mengulang
  yearAverage: number | null;
}

export interface AcademicHistorySubjectCell {
  enrollmentId: string;
  academicYearId: string;
  classSubjectId?: string;
  enrolledInSubject: boolean;
  hasGrade: boolean;
  sem1Score: number | null;
  sem2Score: number | null;
  finalScore: number | null;
  status?: GradeStatus;
  isCountedInAverage: boolean;
  isExcludedDueToRepeat: boolean;
}

export interface AcademicHistorySubjectRow {
  subjectKey: string;
  masterSubjectId: string;
  subjectCode: string;
  subjectName: string;
  sks: number;
  cellsByEnrollmentId: { [enrollmentId: string]: AcademicHistorySubjectCell };
  averageScore: number | null;
  countedYearsCount: number;
  predicate: string;
}

export interface StudentAcademicHistory {
  student: User;
  totalAcademicYears: number;
  uniqueClassesCount: number;
  repeatCount: number;
  yearColumns: AcademicHistoryYearColumn[];
  subjectRows: AcademicHistorySubjectRow[];
  overallAverage: number | null;
  overallPredicate: string;
}

export interface GradeDetail {
  sem1: number;
  sem2: number;
  avg: number;
}

export interface ClassRecapRow {
  student: User;
  grades: { [subjectId: string]: GradeDetail };
  totalScore: number;
  finalAverage: number;
}

export interface ClassRemidiRecapRow extends ClassRecapRow {
  hasRemidi: boolean;
  remidiDetails: {
    [subjectId: string]: {
      isRemidiSem1?: boolean;
      initialSem1?: number;
      pureRemidiSem1?: number;
      isRemidiSem2?: boolean;
      initialSem2?: number;
      pureRemidiSem2?: number;
    };
  };
}

// --- REMIDI / TAKMILI MODULE TYPES ---
export interface RemidiRecord {
  id: string; // Composite key, e.g. REM_{yearId}_{classSubjectId}_{studentId}_{sem}
  academicYearId: string;
  classId: string;
  className: string;
  classSubjectId: string;
  subjectName: string;
  subjectCode: string;
  studentId: string;
  studentName: string;
  gender: 'MALE' | 'FEMALE';
  lecturerId: string;
  lecturerName: string;
  semester: 1 | 2;
  initialScore: number; // Nilai merah (< 60)
  remidiScore?: number; // Nilai ujian remidi (0 - 100)
  studentDisplayScore?: number; // Nilai yang tampil di mahasiswa (maksimal 60 jika lulus)
  isEligible: boolean; // Dicentang / disetujui Admin untuk ikut remidi
  submitted?: boolean; // True jika nilai remidi sudah disimpan / dikunci oleh dosen
  notes?: string;
  updatedAt?: string;
}

export interface RemidiSettings {
  academicYearId: string;
  isInputOpen: boolean; // Akses buka-tutup bagi dosen untuk menginput nilai remidi
  isPublished: boolean; // Publikasi nilai remidi ke mahasiswa
}

// --- EXAM QUESTION & AUTO-FIT 1-PAGE A4 PDF MODULE TYPES ---
export type ExamPeriodType = 'UAS_SEM1' | 'UAS_SEM2' | 'REMIDI_SEM1' | 'REMIDI_SEM2';

export type ExamPaperStatus = 'DRAFT' | 'SUBMITTED' | 'REVISION' | 'RESUBMITTED' | 'APPROVED';

export interface ExamPoetryVerse {
  id: string;
  firstHemistich: string;  // الشطر الأول (الصدر)
  secondHemistich: string; // الشطر الثاني (العجز)
}

export interface ExamQuestionItem {
  id: string;
  questionText: string;             // نص السؤال الرئيسي
  poetryVerses?: ExamPoetryVerse[]; // الأبيات الشعرية (اختياري)
  subPoints?: string[];             // النقاط الفرعية أ، ب، ج... (اختياري)
  subPointStyle?: 'ABJAD' | 'NUMERIC';
}

export type ExamEditRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface ExamPaperRecord {
  id: string; // EXAMPAPER_{academicYearId}_{classSubjectId}_{period}
  academicYearId: string;
  classId: string;
  className: string;
  classGender: 'MALE' | 'FEMALE';
  classSubjectId: string;
  subjectName: string;
  subjectCode: string;
  lecturerId: string;
  lecturerName: string;
  isMultiLecturerGroup?: boolean;
  displayLecturerName?: string; // Prints 'مجموعة المدرسين' on exam papers for multi-lecturer subjects
  period: ExamPeriodType;
  semester: 1 | 2;
  isRemidi: boolean;
  status: ExamPaperStatus;
  isAdminDraft?: boolean;         // مسودة أنشأها مسؤول الأسئلة مباشرة (ليست مسودة خاصة بالمدرس)
  instructionText: string; // {{PETUNJUK}}
  durationText?: string;   // {{WAKTU}}
  questions: ExamQuestionItem[];
  revisionNotes?: string;         // ملاحظات المراجعة الحالية من الرئيس / اللجنة
  previousRevisionNotes?: string; // ملاحظات المراجعة السابقة (للمقارنة بعد تعديل المدرس)
  editRequestStatus?: ExamEditRequestStatus; // حالة طلب المدرس لفتح قفل تعديل الأسئلة
  editRequestReason?: string;                // سبب طلب التعديل من المدرس
  editRequestAt?: string;                    // تاريخ طلب فتح التعديل
  editRequestBy?: string;                    // اسم المدرس مقدم الطلب
  updatedAt: string;
  submittedAt?: string;
  resubmittedAt?: string;         // تاريخ إعادة الإرسال بعد التعديل
  approvedAt?: string;
  isPrintedInEnvelope?: boolean;  // تمت الطباعة والحفظ في المظروف السري
  printedInEnvelopeAt?: string;
}

export interface ExamSettings {
  academicYearId: string;
  isUasSem1Open: boolean;
  isUasSem2Open: boolean;
  isRemidiSem1Open: boolean;
  isRemidiSem2Open: boolean;
  googleDocTemplateId?: string;
  defaultDurationText?: string;
  defaultInstructionText?: string;
  updatedAt?: string;
}

export interface AdminWhatsAppSettings {
  adminPutraPhone: string;
  adminPutriPhone: string;
  adminSoalPutraPhone: string;
  adminSoalPutriPhone: string;
  updatedAt?: string;
}