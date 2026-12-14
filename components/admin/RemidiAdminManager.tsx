import React, { useState, useEffect, useMemo } from 'react';
import {
  User, AcademicYear, StudentEnrollment, Role, GradeStatus, MasterSubject,
  SubjectView, UserStatus, Class, ClassSubject, ClassRecapRow, ClassRemidiRecapRow,
  StudentGradeView, GradeEditRequest, RemidiRecord, RemidiSettings,
  StudentAcademicHistory, AdminWhatsAppSettings
} from '../../types';
import {
  getAcademicYears, getAdminData, assignStudentToClass, bulkAssignStudentsToClass,
  createSubjectAssignment, bulkCreateSubjectAssignments, getSubjectsByYear,
  getEnrollmentsByYear, getClassEnrollments, toggleSemesterStatus,
  getSemesterUninputtedSubjectsByClass, SemesterCompletenessReport, subscribeToData,
  createClass, getClassesByYear, getClassRecap, getClassRemidiRecap, getMasterSubjects,
  bulkCreateUsers, bulkCreateMasterSubjects, removeSubjectAssignment, removeStudentFromClass,
  publishClassGrades, updateSubjectStatus, reloadSpecificData, normalizeGender,
  getStudentGrades, getAllStudentGrades, getKhsEnrolledStudents, getStudentAcademicHistory,
  getAcademicPredicate, compareAcademicYearsAsc, generatePdf, publishAllGradesInYear,
  unpublishAllGradesInYear, getGradeEditRequests, respondGradeEditRequest, updateUser,
  updateMasterSubject, deleteGradeEditRequest, getRemidiSettings, toggleRemidiInputStatus,
  toggleRemidiPublishStatus, syncAndGetRemidiCandidates, toggleRemidiEligibility,
  bulkSetRemidiEligibility, saveRemidiScore, getAdminWhatsAppSettings,
  saveAdminWhatsAppSettings, normalizeWhatsAppPhone
} from '../../services/dataService';
import { showSuccess, showError, confirmDelete, confirmAction } from '../../utils/swal';

// ============================================================================
// REMIDI / TAKMILI (الاختبار التكميلي) ADMIN MANAGER
// ============================================================================
export const RemidiAdminManager = ({ yearId, refreshKey, isFemaleAdmin }: { yearId: string, refreshKey: number, isFemaleAdmin?: boolean }) => {
    const [semesterFilter, setSemesterFilter] = useState<'SEM1' | 'SEM2' | 'BOTH'>('BOTH');
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedClassId, setSelectedClassId] = useState('');
    const [selectedSubjectKey, setSelectedSubjectKey] = useState('');
    const [classes, setClasses] = useState<Class[]>([]);
    const [candidates, setCandidates] = useState<RemidiRecord[]>([]);
    const [settings, setSettings] = useState<RemidiSettings>({ academicYearId: yearId, isInputOpen: false, isPublished: false });
    
    // Checkbox draft state for approval
    const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
    const [isSavingApproval, setIsSavingApproval] = useState(false);

    const [togglingInput, setTogglingInput] = useState(false);
    const [togglingPublish, setTogglingPublish] = useState(false);
    const [scoreInputs, setScoreInputs] = useState<{ [id: string]: string }>({});
    const [savingScoreId, setSavingScoreId] = useState<string | null>(null);

    // Edit requests for Remidi
    const [editRequests, setEditRequests] = useState<GradeEditRequest[]>([]);
    const [allLecturers, setAllLecturers] = useState<User[]>([]);
    const [subjects, setSubjects] = useState<SubjectView[]>([]);
    const [requestFilter, setRequestFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED'>('ALL');
    const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

    // Load classes and candidates
    useEffect(() => {
        if (!yearId) return;
        getClassesByYear(yearId).then(clsList => {
            const filtered = isFemaleAdmin ? clsList.filter(c => c.gender === 'FEMALE') : clsList;
            setClasses(filtered);
            if (filtered.length > 0 && (!selectedClassId || !filtered.some(c => c.id === selectedClassId))) {
                setSelectedClassId(filtered[0].id);
            }
        });
        loadData();
    }, [yearId, refreshKey, semesterFilter, isFemaleAdmin]);

    const loadData = async () => {
        if (!yearId) return;
        const records = syncAndGetRemidiCandidates(yearId, semesterFilter);
        const filteredRecords = isFemaleAdmin ? records.filter(r => r.gender === 'FEMALE') : records;
        setCandidates(filteredRecords);
        const s = getRemidiSettings(yearId);
        setSettings({ ...s });
        setScoreInputs({});

        const reqs = await getGradeEditRequests(yearId);
        let filteredReqs = reqs.filter(r => Boolean(r.isRemidi));
        if (isFemaleAdmin) {
            const classesInYear = await getClassesByYear(yearId);
            const femaleClassIds = classesInYear.filter(c => c.gender === 'FEMALE').map(c => c.id);
            const subs = await getSubjectsByYear(yearId);
            filteredReqs = filteredReqs.filter(r => {
                const sub = subs.find(s => s.id === r.classSubjectId);
                return femaleClassIds.includes(sub?.classId || '');
            });
        }
        setEditRequests(filteredReqs);

        const adminData = await getAdminData();
        setAllLecturers(adminData.lecturers);

        const subs = await getSubjectsByYear(yearId);
        setSubjects(subs);
    };

    const handleApprove = async (req: GradeEditRequest) => {
        const sub = subjects.find(s => s.id === req.classSubjectId);
        const lecturer = allLecturers.find(l => l.id === req.lecturerId);
        
        const confirmed = await confirmAction(
            'قبول طلب تعديل التكميلي؟',
            `هل توافق على منح المحاضر "${lecturer?.name || req.lecturerId}" إذن تعديل درجات التكميلي لمقرر "${sub?.subjectName || 'المقرر'}" (${sub?.className || ''})؟`,
            'قبول الطلب'
        );

        if (!confirmed) return;

        setActionLoadingId(req.id);
        try {
            await respondGradeEditRequest(req.id, 'APPROVED');
            showSuccess('تم قبول طلب التعديل');
            loadData();
        } catch (e: any) {
            showError(e.message || 'فشل قبول الطلب');
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleReject = async (req: GradeEditRequest) => {
        const sub = subjects.find(s => s.id === req.classSubjectId);
        const confirmed = await confirmAction(
            'رفض طلب تعديل التكميلي؟',
            `هل أنت متأكد من رفض طلب تعديل درجات التكميلي لمقرر "${sub?.subjectName || 'المقرر'}"؟`,
            'رفض الطلب',
            true
        );

        if (!confirmed) return;

        setActionLoadingId(req.id);
        try {
            await respondGradeEditRequest(req.id, 'REJECTED');
            showSuccess('تم رفض الطلب');
            loadData();
        } catch (e: any) {
            showError(e.message || 'فشل رفض الطلب');
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleDeleteRequest = async (req: GradeEditRequest) => {
        const confirmed = await confirmDelete('حذف طلب التعديل؟', 'هل أنت متأكد من حذف هذا الطلب نهائياً؟');
        if (!confirmed) return;
        setActionLoadingId(req.id);
        try {
            await deleteGradeEditRequest(req.id);
            showSuccess('تم حذف الطلب');
            loadData();
        } catch (e: any) {
            showError(e.message || 'فشل حذف الطلب');
        } finally {
            setActionLoadingId(null);
        }
    };

    const pendingRemidiRequestsCount = editRequests.filter(r => r.status === 'PENDING').length;

    const filteredRemidiRequests = useMemo(() => {
        if (requestFilter === 'ALL') return editRequests;
        return editRequests.filter(r => r.status === requestFilter);
    }, [editRequests, requestFilter]);

    // Calculate count of failing students per class
    const classFailingCounts = useMemo(() => {
        const counts: { [classId: string]: number } = {};
        candidates.forEach(c => {
            counts[c.classId] = (counts[c.classId] || 0) + 1;
        });
        return counts;
    }, [candidates]);

    // Subjects in the selected class that have failing students
    const subjectsInSelectedClass = useMemo(() => {
        if (!selectedClassId) return [];

        const map = new Map<string, {
            classSubjectId: string;
            subjectName: string;
            subjectCode: string;
            lecturerName: string;
            semester: 1 | 2;
            totalStudents: number;
            eligibleCount: number;
        }>();

        candidates.forEach(c => {
            if (c.classId !== selectedClassId) return;
            const key = `${c.classSubjectId}_${c.semester}`;
            const existing = map.get(key);
            if (existing) {
                existing.totalStudents++;
                if (c.isEligible) existing.eligibleCount++;
            } else {
                map.set(key, {
                    classSubjectId: c.classSubjectId,
                    subjectName: c.subjectName,
                    subjectCode: c.subjectCode,
                    lecturerName: c.lecturerName,
                    semester: c.semester as 1 | 2,
                    totalStudents: 1,
                    eligibleCount: c.isEligible ? 1 : 0
                });
            }
        });

        return Array.from(map.values());
    }, [candidates, selectedClassId]);

    // Auto-select first subject in class when class changes or subjects update
    useEffect(() => {
        if (subjectsInSelectedClass.length > 0) {
            const exists = subjectsInSelectedClass.some(s => `${s.classSubjectId}_${s.semester}` === selectedSubjectKey);
            if (!exists) {
                setSelectedSubjectKey(`${subjectsInSelectedClass[0].classSubjectId}_${subjectsInSelectedClass[0].semester}`);
            }
        } else {
            setSelectedSubjectKey('');
        }
    }, [selectedClassId, subjectsInSelectedClass]);

    // Students in the selected subject
    const studentsInSelectedSubject = useMemo(() => {
        if (!selectedClassId || !selectedSubjectKey) return [];
        return candidates.filter(c => {
            if (c.classId !== selectedClassId) return false;
            if (`${c.classSubjectId}_${c.semester}` !== selectedSubjectKey) return false;
            if (searchTerm.trim()) {
                const term = searchTerm.toLowerCase();
                const matchName = c.studentName.toLowerCase().includes(term);
                const matchId = c.studentId.includes(term);
                if (!matchName && !matchId) return false;
            }
            return true;
        });
    }, [candidates, selectedClassId, selectedSubjectKey, searchTerm]);

    // Initialize checkboxes for the currently selected subject with students who are already approved
    useEffect(() => {
        if (!selectedSubjectKey) {
            setSelectedStudentIds(new Set());
            return;
        }
        const currentList = candidates.filter(c => 
            c.classId === selectedClassId && 
            `${c.classSubjectId}_${c.semester}` === selectedSubjectKey
        );
        const initialEligible = new Set(currentList.filter(s => s.isEligible).map(s => s.id));
        setSelectedStudentIds(initialEligible);
    }, [selectedSubjectKey, selectedClassId]);

    // Toggle individual checkbox
    const handleToggleStudentSelection = (recordId: string) => {
        setSelectedStudentIds(prev => {
            const next = new Set(prev);
            if (next.has(recordId)) {
                next.delete(recordId);
            } else {
                next.add(recordId);
            }
            return next;
        });
    };

    // Check all students in the selected subject
    const handleCheckAll = () => {
        const allIds = new Set(studentsInSelectedSubject.map(s => s.id));
        setSelectedStudentIds(allIds);
    };

    // Uncheck all students in the selected subject
    const handleUncheckAll = () => {
        setSelectedStudentIds(new Set());
    };

    // Submit Approval to state and backend
    const handleApproveAndSave = async () => {
        if (studentsInSelectedSubject.length === 0) return;

        setIsSavingApproval(true);
        try {
            const allIds = studentsInSelectedSubject.map(s => s.id);
            const toApprove = allIds.filter(id => selectedStudentIds.has(id));
            const toDisapprove = allIds.filter(id => !selectedStudentIds.has(id));

            if (toApprove.length > 0) {
                await bulkSetRemidiEligibility(toApprove, true);
            }
            if (toDisapprove.length > 0) {
                await bulkSetRemidiEligibility(toDisapprove, false);
            }

            setCandidates(prev => prev.map(c => {
                if (toApprove.includes(c.id)) return { ...c, isEligible: true };
                if (toDisapprove.includes(c.id)) return { ...c, isEligible: false };
                return c;
            }));

            showSuccess(`تم اعتماد (${toApprove.length}) طالب للتكميلي`);
        } catch (e) {
            showError('فشل حفظ الاعتماد');
        } finally {
            setIsSavingApproval(false);
        }
    };

    // Toggle Input Period Access
    const handleToggleInputPeriod = async () => {
        const nextState = !settings.isInputOpen;
        const confirmed = await confirmAction(
            nextState ? 'فتح رصد التكميلي' : 'إغلاق رصد التكميلي',
            nextState 
                ? 'هل تريد فتح رصد وتعديل درجات الاختبار التكميلي للمحاضرين؟' 
                : 'هل تريد إغلاق رصد درجات التكميلي؟ لن يتمكن المحاضرون من التعديل بعدها.'
        );
        if (!confirmed) return;

        setTogglingInput(true);
        try {
            await toggleRemidiInputStatus(yearId, nextState);
            setSettings(prev => ({ ...prev, isInputOpen: nextState }));
            showSuccess(nextState ? 'تم فتح رصد درجات التكميلي' : 'تم إغلاق رصد درجات التكميلي');
        } catch (e) {
            showError('فشل تعديل حالة الرصد');
        } finally {
            setTogglingInput(false);
        }
    };

    // Toggle Publish Status
    const handleTogglePublish = async () => {
        const nextState = !settings.isPublished;
        const confirmed = await confirmAction(
            nextState ? 'نشر نتائج التكميلي' : 'إلغاء نشر نتائج التكميلي',
            nextState 
                ? 'هل أنت متأكد من نشر درجات التكميلي؟ وفقاً للائحة: الطلاب المجتازون (60 فأعلى) ستظهر درجاتهم في حساباتهم كـ (60)، والدرجات دون 60 تبقى كما هي.' 
                : 'هل أنت متأكد من إلغاء نشر درجات التكميلي؟ ستصبح النتائج مخفية عن الطلاب.'
        );
        if (!confirmed) return;

        setTogglingPublish(true);
        try {
            await toggleRemidiPublishStatus(yearId, nextState);
            setSettings(prev => ({ ...prev, isPublished: nextState }));
            showSuccess(nextState ? 'تم نشر نتائج التكميلي للطلاب' : 'تم إلغاء نشر نتائج التكميلي');
        } catch (e) {
            showError('فشل تغيير حالة النشر');
        } finally {
            setTogglingPublish(false);
        }
    };

    // Direct Score Input by Admin
    const handleScoreInputChange = (id: string, val: string) => {
        if (val === '' || /^[0-9]*$/.test(val)) {
            setScoreInputs(prev => ({ ...prev, [id]: val }));
        }
    };

    const handleCommitScore = async (record: RemidiRecord) => {
        const raw = scoreInputs[record.id];
        if (raw === undefined || raw === '') return;

        let num = parseInt(raw, 10);
        if (isNaN(num)) num = 0;
        if (num > 100) num = 100;
        if (num < 0) num = 0;

        setSavingScoreId(record.id);
        try {
            await saveRemidiScore(record.id, num);
            setCandidates(prev => prev.map(c => c.id === record.id ? { ...c, remidiScore: num } : c));
            setScoreInputs(prev => ({ ...prev, [record.id]: String(num) }));
            showSuccess(`تم حفظ الدرجة (${num}) للطالب ${record.studentName}`);
        } catch (e) {
            showError('فشل حفظ الدرجة');
        } finally {
            setSavingScoreId(null);
        }
    };

    const selectedClassObj = useMemo(() => classes.find(c => c.id === selectedClassId), [classes, selectedClassId]);
    const selectedSubjectObj = useMemo(() => subjectsInSelectedClass.find(s => `${s.classSubjectId}_${s.semester}` === selectedSubjectKey), [subjectsInSelectedClass, selectedSubjectKey]);

    return (
        <div className="space-y-6">
            {/* Top Control Cards: Input Access & Publish Status */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* 1. Input Period Control (Lecturers) */}
                <div className={`p-5 rounded-2xl border transition-all shadow-sm flex flex-col justify-between ${settings.isInputOpen ? 'bg-emerald-50/60 border-emerald-200' : 'bg-white border-gray-200/80'}`}>
                    <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="text-xs font-extrabold text-gray-700 flex items-center gap-1.5">
                                <svg className="w-4 h-4 text-emerald-700" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                                فترة رصد التكميلي (المحاضرون)
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-md text-[10px] font-extrabold ${settings.isInputOpen ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-gray-100 text-gray-600 border border-gray-200'}`}>
                                {settings.isInputOpen ? 'مفتوحة' : 'مغلقة'}
                            </span>
                        </div>
                        <p className="text-xs text-gray-500 leading-relaxed mb-4">
                            {settings.isInputOpen 
                                ? 'يمكن للمحاضرين حالياً رصد وتعديل درجات التكميلي للطلاب المعتمدين.' 
                                : 'رصد درجات التكميلي مقفل حالياً على المحاضرين.'}
                        </p>
                    </div>

                    <button
                        onClick={handleToggleInputPeriod}
                        disabled={togglingInput}
                        className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-sm whitespace-nowrap ${
                            settings.isInputOpen 
                                ? 'bg-red-600 hover:bg-red-700 text-white' 
                                : 'bg-[#064E3B] hover:bg-emerald-800 text-white'
                        } disabled:opacity-50`}
                    >
                        {togglingInput ? (
                            <>
                                <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                <span>جاري التحديث...</span>
                            </>
                        ) : settings.isInputOpen ? (
                            <>
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
                                <span>إغلاق الرصد</span>
                            </>
                        ) : (
                            <>
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" /></svg>
                                <span>فتح الرصد</span>
                            </>
                        )}
                    </button>
                </div>

                {/* 2. Publication Control (Students) */}
                <div className={`p-5 rounded-2xl border transition-all shadow-sm flex flex-col justify-between ${settings.isPublished ? 'bg-emerald-50/60 border-emerald-200' : 'bg-white border-gray-200/80'}`}>
                    <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="text-xs font-extrabold text-gray-700 flex items-center gap-1.5">
                                <svg className="w-4 h-4 text-emerald-700" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                                نشر نتائج التكميلي (الطلاب)
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-md text-[10px] font-extrabold ${settings.isPublished ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-gray-100 text-gray-600 border border-gray-200'}`}>
                                {settings.isPublished ? 'منشورة' : 'محجوبة'}
                            </span>
                        </div>
                        <p className="text-xs text-gray-500 leading-relaxed mb-4">
                            {settings.isPublished 
                                ? 'النتائج معلنة حالياً في حسابات الطلاب (مع تطبيق سقف 60 للمجتازين).' 
                                : 'نتائج التكميلي محجوبة عن الطلاب حالياً حتى يتم اعتماد نشرها.'}
                        </p>
                    </div>

                    <button
                        onClick={handleTogglePublish}
                        disabled={togglingPublish}
                        className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-sm whitespace-nowrap ${
                            settings.isPublished 
                                ? 'bg-red-600 hover:bg-red-700 text-white' 
                                : 'bg-[#064E3B] hover:bg-emerald-800 text-white'
                        } disabled:opacity-50`}
                    >
                        {togglingPublish ? (
                            <>
                                <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                <span>جاري التحديث...</span>
                            </>
                        ) : settings.isPublished ? (
                            <>
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
                                <span>إلغاء النشر</span>
                            </>
                        ) : (
                            <>
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                                <span>نشر</span>
                            </>
                        )}
                    </button>
                </div>
            </div>

            {/* FILTER & SELECTION CARD */}
            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-gray-200/80 shadow-sm space-y-4">
                
                {/* Header Bar: Semester Filter & Stats */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-gray-100">
                    <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto no-scrollbar">
                        <span className="text-xs font-bold text-gray-500 whitespace-nowrap">الفصل الدراسي:</span>
                        <div className="flex bg-gray-100 p-1 rounded-xl text-xs font-bold gap-1">
                            <button
                                onClick={() => setSemesterFilter('BOTH')}
                                className={`px-3 py-1.5 rounded-lg transition-all whitespace-nowrap ${semesterFilter === 'BOTH' ? 'bg-[#064E3B] text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                            >
                                الشامل
                            </button>
                            <button
                                onClick={() => setSemesterFilter('SEM1')}
                                className={`px-3 py-1.5 rounded-lg transition-all whitespace-nowrap ${semesterFilter === 'SEM1' ? 'bg-[#064E3B] text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                            >
                                الفصل الأول
                            </button>
                            <button
                                onClick={() => setSemesterFilter('SEM2')}
                                className={`px-3 py-1.5 rounded-lg transition-all whitespace-nowrap ${semesterFilter === 'SEM2' ? 'bg-[#064E3B] text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                            >
                                الفصل الثاني
                            </button>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                        <span className="bg-red-50 text-red-700 border border-red-100 px-3 py-1 rounded-lg font-bold whitespace-nowrap">
                            الراسبون: <span className="font-mono tabular-nums">{candidates.length}</span>
                        </span>
                        <span className="bg-emerald-50 text-emerald-800 border border-emerald-100 px-3 py-1 rounded-lg font-bold whitespace-nowrap">
                            المعتمدون: <span className="font-mono tabular-nums">{candidates.filter(c => c.isEligible).length}</span>
                        </span>
                    </div>
                </div>

                {/* Dropdowns Row: Class & Subject */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    
                    {/* 1. Class Dropdown */}
                    <div className="space-y-1.5">
                        <label className="text-xs font-bold text-gray-700 flex items-center justify-between">
                            <span className="flex items-center gap-1.5">
                                <span className="w-5 h-5 rounded-md bg-[#064E3B] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">1</span>
                                <span>الفصل الدراسي:</span>
                            </span>
                            {selectedClassId && (
                                <span className="text-[11px] font-bold text-red-600 bg-red-50 border border-red-100 px-2 py-0.5 rounded-md tabular-nums">
                                    {classFailingCounts[selectedClassId] || 0} طالب
                                </span>
                            )}
                        </label>
                        <div className="relative">
                            <select
                                value={selectedClassId}
                                onChange={e => setSelectedClassId(e.target.value)}
                                className="w-full bg-gray-50 hover:bg-gray-100/80 border border-gray-200 rounded-xl px-4 py-2.5 text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-600 transition-all cursor-pointer shadow-sm appearance-none pr-4 pl-10"
                            >
                                <option value="">-- اختر الفصل --</option>
                                {classes.map(c => {
                                    const count = classFailingCounts[c.id] || 0;
                                    return (
                                        <option key={c.id} value={c.id}>
                                            {c.name} ({c.gender === 'MALE' ? 'بنين' : 'بنات'}) — [{count} طالب]
                                        </option>
                                    );
                                })}
                            </select>
                            <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400">
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                            </div>
                        </div>
                    </div>

                    {/* 2. Subject Dropdown */}
                    <div className="space-y-1.5">
                        <label className="text-xs font-bold text-gray-700 flex items-center justify-between">
                            <span className="flex items-center gap-1.5">
                                <span className="w-5 h-5 rounded-md bg-[#064E3B] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">2</span>
                                <span>المقرر الدراسي:</span>
                            </span>
                            {selectedSubjectObj && (
                                <span className="text-[11px] font-bold text-[#064E3B] bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-md tabular-nums">
                                    {selectedSubjectObj.totalStudents} راسب ({selectedSubjectObj.eligibleCount} معتمد)
                                </span>
                            )}
                        </label>
                        <div className="relative">
                            <select
                                value={selectedSubjectKey}
                                onChange={e => setSelectedSubjectKey(e.target.value)}
                                disabled={!selectedClassId || subjectsInSelectedClass.length === 0}
                                className="w-full bg-gray-50 hover:bg-gray-100/80 border border-gray-200 rounded-xl px-4 py-2.5 text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-600 transition-all cursor-pointer shadow-sm appearance-none pr-4 pl-10 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {!selectedClassId ? (
                                    <option value="">-- اختر الفصل أولاً --</option>
                                ) : subjectsInSelectedClass.length === 0 ? (
                                    <option value="">لا توجد مقررات بها رسوب في هذا الفصل</option>
                                ) : (
                                    subjectsInSelectedClass.map(sub => {
                                        const key = `${sub.classSubjectId}_${sub.semester}`;
                                        return (
                                            <option key={key} value={key}>
                                                {sub.subjectName} (ف{sub.semester}) — [{sub.totalStudents} راسب | {sub.eligibleCount} معتمد] • {sub.lecturerName}
                                            </option>
                                        );
                                    })
                                )}
                            </select>
                            <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400">
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Quick Subject Selector */}
                {selectedClassId && subjectsInSelectedClass.length > 0 && (
                    <div className="pt-2 border-t border-gray-100">
                        <div className="flex items-center justify-between mb-2">
                            <span className="text-[11px] font-bold text-gray-500">
                                مقررات الفصل ({selectedClassObj?.name}):
                            </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {subjectsInSelectedClass.map(sub => {
                                const key = `${sub.classSubjectId}_${sub.semester}`;
                                const isSelected = selectedSubjectKey === key;
                                return (
                                    <button
                                        key={key}
                                        onClick={() => setSelectedSubjectKey(key)}
                                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 border shadow-sm ${
                                            isSelected
                                                ? 'bg-[#064E3B] text-white border-[#064E3B]'
                                                : 'bg-gray-50 hover:bg-gray-100 text-gray-700 border-gray-200 hover:border-emerald-300'
                                        }`}
                                    >
                                        <span>{sub.subjectName}</span>
                                        <span className={`text-[10px] px-1.5 py-0.5 rounded ${
                                            isSelected ? 'bg-emerald-800 text-emerald-100' : 'bg-gray-200 text-gray-600'
                                        }`}>
                                            ف{sub.semester}
                                        </span>
                                        <span className={`text-[10px] font-mono tabular-nums px-2 py-0.5 rounded-md font-bold ${
                                            isSelected ? 'bg-red-500 text-white' : 'bg-red-100 text-red-700'
                                        }`}>
                                            {sub.totalStudents}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* If selected class has 0 failing subjects */}
                {selectedClassId && subjectsInSelectedClass.length === 0 && (
                    <div className="p-6 text-center text-gray-400 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                        <svg className="w-10 h-10 text-emerald-500 mx-auto mb-1.5 opacity-80" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <p className="font-bold text-sm text-gray-700">لا توجد حالات رسوب في ({selectedClassObj?.name})</p>
                        <p className="text-xs text-gray-400 mt-0.5">جميع طلاب هذا الفصل مجتازون في كافة المقررات</p>
                    </div>
                )}
            </div>

            {/* STUDENTS LIST & APPROVAL */}
            {selectedSubjectKey && selectedSubjectObj && (
                <div className="bg-white border border-gray-200/80 rounded-2xl shadow-sm overflow-hidden">
                    
                    {/* Header: Subject Details & Quick Actions */}
                    <div className="p-5 bg-gray-50/70 border-b border-gray-100 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                        <div className="flex items-center gap-2.5">
                            <span className="w-6 h-6 rounded-md bg-[#064E3B] text-white font-bold text-xs flex items-center justify-center shadow-sm tabular-nums">3</span>
                            <div>
                                <h3 className="font-extrabold text-gray-900 text-sm flex items-center gap-2">
                                    <span>الطلاب غير المجتازين: {selectedSubjectObj.subjectName}</span>
                                    <span className="px-2 py-0.5 rounded bg-gray-200 text-gray-700 text-[10px] font-bold">
                                        فصل {selectedSubjectObj.semester}
                                    </span>
                                </h3>
                                <div className="text-xs text-gray-500 flex items-center gap-3 mt-1">
                                    <span>الفصل: <strong>{selectedClassObj?.name}</strong></span>
                                    <span>•</span>
                                    <span>المحاضر: <strong>{selectedSubjectObj.lecturerName}</strong></span>
                                    <span>•</span>
                                    <span>العدد: <strong className="text-red-600 font-mono tabular-nums">{studentsInSelectedSubject.length}</strong></span>
                                </div>
                            </div>
                        </div>

                        {/* Search & Bulk Check Controls */}
                        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                            <div className="relative w-full sm:w-52">
                                <input
                                    type="text"
                                    placeholder="بحث بالاسم أو الرقم..."
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                    className="w-full pl-7 pr-8 py-1.5 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-800 outline-none focus:ring-1 focus:ring-emerald-500 shadow-sm"
                                />
                                <svg className="w-3.5 h-3.5 text-gray-400 absolute right-2.5 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                </svg>
                            </div>

                            <div className="flex items-center gap-1.5">
                                <button
                                    onClick={handleCheckAll}
                                    disabled={studentsInSelectedSubject.length === 0}
                                    className="px-3 py-1.5 rounded-xl bg-emerald-100 hover:bg-emerald-200 text-[#064E3B] text-xs font-bold transition-all disabled:opacity-50 flex items-center gap-1 shadow-sm whitespace-nowrap"
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
                                    <span>تحديد الكل</span>
                                </button>
                                <button
                                    onClick={handleUncheckAll}
                                    disabled={selectedStudentIds.size === 0}
                                    className="px-3 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold transition-all disabled:opacity-50 shadow-sm whitespace-nowrap"
                                >
                                    <span>إلغاء</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Table of Students */}
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[580px] text-right text-xs">
                            <thead className="bg-gray-50/80 text-gray-500 font-bold border-b border-gray-100">
                                <tr>
                                    <th className="p-3 w-12 text-center">
                                        <input
                                            type="checkbox"
                                            checked={studentsInSelectedSubject.length > 0 && studentsInSelectedSubject.every(s => selectedStudentIds.has(s.id))}
                                            onChange={() => {
                                                if (studentsInSelectedSubject.every(s => selectedStudentIds.has(s.id))) {
                                                    handleUncheckAll();
                                                } else {
                                                    handleCheckAll();
                                                }
                                            }}
                                            className="w-4 h-4 text-emerald-600 rounded border-gray-300 focus:ring-emerald-500 cursor-pointer"
                                        />
                                    </th>
                                    <th className="p-3">الطالب</th>
                                    <th className="p-3">الفصل</th>
                                    <th className="p-3 text-center">الدرجة السابقة</th>
                                    <th className="p-3 text-center min-w-[140px]">درجة التكميلي</th>
                                    <th className="p-3 text-center">الحالة</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {studentsInSelectedSubject.map((item) => {
                                    const isChecked = selectedStudentIds.has(item.id);
                                    const isSaving = savingScoreId === item.id;
                                    const isPassedRemidi = item.remidiScore !== undefined && item.remidiScore >= 60;
                                    const currentScore = scoreInputs[item.id] !== undefined ? scoreInputs[item.id] : (item.remidiScore !== undefined ? String(item.remidiScore) : '');

                                    return (
                                        <tr key={item.id} className={`hover:bg-gray-50/70 transition-colors ${isChecked ? 'bg-emerald-50/20' : ''}`}>
                                            {/* Checkbox per student */}
                                            <td className="p-3 text-center">
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    onChange={() => handleToggleStudentSelection(item.id)}
                                                    className="w-4 h-4 text-emerald-600 rounded border-gray-300 focus:ring-emerald-500 cursor-pointer"
                                                />
                                            </td>

                                            {/* Student Info */}
                                            <td className="p-3">
                                                <div className="font-bold text-gray-900">{item.studentName}</div>
                                                <div className="text-[10px] text-gray-400 font-mono tabular-nums flex items-center gap-2 mt-0.5">
                                                    <span>{item.studentId}</span>
                                                    <span>•</span>
                                                    <span className="font-sans">{item.gender === 'FEMALE' ? 'طالبة' : 'طالب'}</span>
                                                </div>
                                            </td>

                                            {/* Class */}
                                            <td className="p-3 font-medium text-gray-700">
                                                {item.className}
                                            </td>

                                            {/* Initial Failing Score */}
                                            <td className="p-3 text-center">
                                                <span className="inline-flex items-center gap-1 bg-red-50 text-red-600 border border-red-200 px-2.5 py-0.5 rounded-md font-bold text-xs tabular-nums">
                                                    {item.initialScore}
                                                </span>
                                            </td>

                                            {/* Remidi Score Input / Editor (Admin Direct Edit) */}
                                            <td className="p-3 text-center">
                                                <div className="flex items-center justify-center gap-1.5">
                                                    <input
                                                        type="text"
                                                        inputMode="numeric"
                                                        pattern="[0-9]*"
                                                        placeholder="-"
                                                        value={currentScore}
                                                        onChange={e => handleScoreInputChange(item.id, e.target.value)}
                                                        onKeyDown={e => {
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                handleCommitScore(item);
                                                            }
                                                        }}
                                                        className={`w-14 h-8 text-center border rounded-lg font-bold text-xs outline-none transition-all shadow-sm tabular-nums ${
                                                            item.remidiScore !== undefined 
                                                                ? (isPassedRemidi ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-red-300 bg-red-50 text-red-800') 
                                                                : 'border-gray-200 bg-white text-gray-700 focus:border-emerald-500'
                                                        }`}
                                                    />
                                                    <button
                                                        onClick={() => handleCommitScore(item)}
                                                        disabled={isSaving}
                                                        className="p-1.5 bg-gray-100 hover:bg-[#064E3B] hover:text-white text-gray-600 rounded-lg transition-colors border border-gray-200"
                                                        title="حفظ"
                                                    >
                                                        {isSaving ? (
                                                            <svg className="animate-spin w-3.5 h-3.5" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                                        ) : (
                                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
                                                        )}
                                                    </button>
                                                </div>
                                            </td>

                                            {/* Status Badge */}
                                            <td className="p-3 text-center">
                                                {item.isEligible ? (
                                                    <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-md text-[10px] font-bold">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
                                                        معتمد
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1 bg-gray-100 text-gray-500 px-2.5 py-0.5 rounded-md text-[10px] font-medium">
                                                        غير معتمد
                                                    </span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}

                                {studentsInSelectedSubject.length === 0 && (
                                    <tr>
                                        <td colSpan={6} className="p-8 text-center text-gray-400 font-bold">
                                            لا توجد نتائج مطابقة
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Footer Action Bar */}
                    <div className="p-4 bg-gray-50 border-t border-gray-100 flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="text-xs text-gray-600 flex items-center gap-2">
                            <span className="font-bold text-gray-800">
                                المحددون: <span className="font-mono tabular-nums text-emerald-700 text-sm font-extrabold">{selectedStudentIds.size}</span> من <span className="font-mono tabular-nums text-gray-700">{studentsInSelectedSubject.length}</span>
                            </span>
                        </div>

                        <button
                            onClick={handleApproveAndSave}
                            disabled={isSavingApproval || studentsInSelectedSubject.length === 0}
                            className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#064E3B] hover:bg-emerald-800 text-white font-bold text-xs transition-all shadow-sm disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap"
                        >
                            {isSavingApproval ? (
                                <>
                                    <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                    <span>جاري الحفظ...</span>
                                </>
                            ) : (
                                <>
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
                                    <span>اعتماد</span>
                                </>
                            )}
                        </button>
                    </div>

                </div>
            )}

            {/* REMIDI GRADE EDIT REQUESTS */}
            <div className="bg-white border border-gray-200/80 rounded-2xl p-4 sm:p-6 shadow-sm mt-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold border border-amber-100 shrink-0">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10" /></svg>
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h3 className="text-base font-extrabold text-gray-800">طلبات تعديل التكميلي</h3>
                                {pendingRemidiRequestsCount > 0 && (
                                    <span className="bg-amber-500 text-white text-[10px] px-2 py-0.5 rounded-md font-bold tabular-nums">
                                        {pendingRemidiRequestsCount} جديد
                                    </span>
                                )}
                            </div>
                            <p className="text-xs text-gray-500">مراجعة طلبات المحاضرين لتعديل درجات التكميلي المقفلة</p>
                        </div>
                    </div>

                    {/* Status Filter */}
                    <div className="flex bg-gray-100 p-1 rounded-xl text-xs font-bold gap-1 overflow-x-auto max-w-full no-scrollbar self-start sm:self-auto">
                        <button 
                            onClick={() => setRequestFilter('PENDING')}
                            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 whitespace-nowrap ${requestFilter === 'PENDING' ? 'bg-white text-amber-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                        >
                            <span>بالانتظار</span>
                            {pendingRemidiRequestsCount > 0 && (
                                <span className="bg-amber-500 text-white text-[9px] w-4 h-4 rounded-full flex items-center justify-center font-bold tabular-nums">
                                    {pendingRemidiRequestsCount}
                                </span>
                            )}
                        </button>
                        <button 
                            onClick={() => setRequestFilter('APPROVED')}
                            className={`px-3 py-1.5 rounded-lg transition-all whitespace-nowrap ${requestFilter === 'APPROVED' ? 'bg-white text-emerald-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                        >
                            مقبول
                        </button>
                        <button 
                            onClick={() => setRequestFilter('REJECTED')}
                            className={`px-3 py-1.5 rounded-lg transition-all whitespace-nowrap ${requestFilter === 'REJECTED' ? 'bg-white text-red-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                        >
                            مرفوض
                        </button>
                        <button 
                            onClick={() => setRequestFilter('COMPLETED')}
                            className={`px-3 py-1.5 rounded-lg transition-all whitespace-nowrap ${requestFilter === 'COMPLETED' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                        >
                            مكتمل
                        </button>
                        <button 
                            onClick={() => setRequestFilter('ALL')}
                            className={`px-3 py-1.5 rounded-lg transition-all whitespace-nowrap ${requestFilter === 'ALL' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                        >
                            الكل (<span className="tabular-nums">{editRequests.length}</span>)
                        </button>
                    </div>
                </div>

                {/* Remidi Edit Requests Table */}
                <div className="overflow-x-auto rounded-xl border border-gray-100">
                    <table className="w-full min-w-[640px] text-right text-xs">
                        <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-100">
                            <tr>
                                <th className="p-3 w-10 text-center">#</th>
                                <th className="p-3">المحاضر</th>
                                <th className="p-3">المقرر والفصل</th>
                                <th className="p-3 text-center">النوع</th>
                                <th className="p-3 text-center">التاريخ</th>
                                <th className="p-3 text-center">الحالة</th>
                                <th className="p-3 text-center min-w-[140px]">الإجراء</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                            {filteredRemidiRequests.map((req, idx) => {
                                const sub = subjects.find(s => s.id === req.classSubjectId);
                                const lecturer = allLecturers.find(l => l.id === req.lecturerId);
                                const isLoading = actionLoadingId === req.id;

                                return (
                                    <tr key={req.id} className="hover:bg-gray-50/70 transition-colors">
                                        <td className="p-3 text-center text-gray-400 font-mono tabular-nums text-[11px]">{idx + 1}</td>
                                        <td className="p-3">
                                            <div className="font-bold text-gray-800">{lecturer?.name || req.lecturerId}</div>
                                            <div className="text-[10px] text-gray-400 font-mono tabular-nums">{req.lecturerId}</div>
                                        </td>
                                        <td className="p-3">
                                            <div className="font-bold text-[#064E3B]">{sub?.subjectName || req.classSubjectId}</div>
                                            <div className="text-[10px] text-gray-500">{sub?.className || 'فصل غير محدد'}</div>
                                            {req.notes && <div className="text-[10px] text-amber-700 mt-0.5 bg-amber-50/70 px-1.5 py-0.5 rounded inline-block">السبب: {req.notes}</div>}
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className="font-bold px-2 py-0.5 rounded text-[11px] bg-amber-50 text-amber-800 border border-amber-200">
                                                تكميلي
                                            </span>
                                        </td>
                                        <td className="p-3 text-center text-gray-500 text-[10px] font-mono tabular-nums">
                                            {new Date(req.requestedAt).toLocaleDateString('ar-SA', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className={`px-2.5 py-1 rounded-md text-[10px] font-bold inline-flex items-center gap-1 ${
                                                req.status === 'PENDING' ? 'bg-amber-100 text-amber-800' :
                                                req.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' :
                                                req.status === 'REJECTED' ? 'bg-red-100 text-red-800' :
                                                'bg-gray-100 text-gray-700'
                                            }`}>
                                                {req.status === 'PENDING' && <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>}
                                                {req.status === 'PENDING' ? 'بالانتظار' :
                                                 req.status === 'APPROVED' ? 'مقبول' :
                                                 req.status === 'REJECTED' ? 'مرفوض' :
                                                 'مكتمل'}
                                            </span>
                                        </td>
                                        <td className="p-3 text-center">
                                            <div className="flex items-center justify-center gap-1.5">
                                                {req.status === 'PENDING' ? (
                                                    <>
                                                        <button 
                                                            onClick={() => handleApprove(req)}
                                                            disabled={isLoading}
                                                            className="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg font-bold text-[11px] shadow-sm flex items-center gap-1 transition-all disabled:opacity-50 whitespace-nowrap"
                                                        >
                                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
                                                            <span>قبول</span>
                                                        </button>
                                                        <button 
                                                            onClick={() => handleReject(req)}
                                                            disabled={isLoading}
                                                            className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 px-2.5 py-1.5 rounded-lg font-bold text-[11px] flex items-center gap-1 transition-all disabled:opacity-50 whitespace-nowrap"
                                                        >
                                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" /></svg>
                                                            <span>رفض</span>
                                                        </button>
                                                    </>
                                                ) : req.status === 'APPROVED' ? (
                                                    <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 px-2 py-1 rounded">
                                                        مفتوح للتعديل
                                                    </span>
                                                ) : req.status === 'REJECTED' ? (
                                                    <span className="text-[10px] text-red-600 font-bold bg-red-50 px-2 py-1 rounded">
                                                        مرفوض
                                                    </span>
                                                ) : (
                                                    <span className="text-[10px] text-gray-500 font-medium bg-gray-50 px-2 py-1 rounded">
                                                        مكتمل
                                                    </span>
                                                )}

                                                <button 
                                                    onClick={() => handleDeleteRequest(req)}
                                                    disabled={isLoading}
                                                    className="p-1.5 bg-gray-100 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded-lg transition-colors border border-gray-200"
                                                    title="حذف"
                                                >
                                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                    </svg>
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}

                            {filteredRemidiRequests.length === 0 && (
                                <tr>
                                    <td colSpan={7} className="p-8 text-center text-gray-400">
                                        <div className="flex flex-col items-center justify-center">
                                            <svg className="w-10 h-10 mb-2 opacity-30 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                            <p className="text-xs font-bold text-gray-500">لا توجد طلبات تعديل</p>
                                        </div>
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
};

