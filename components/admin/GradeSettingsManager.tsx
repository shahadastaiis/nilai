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

export const GradeSettingsManager = ({ yearId, refreshKey, isFemaleAdmin }: { yearId: string, refreshKey: number, isFemaleAdmin?: boolean }) => {
    const [year, setYear] = useState<AcademicYear | null>(null);
    const [publishing, setPublishing] = useState(false);
    const [unpublishing, setUnpublishing] = useState(false);
    const [togglingSem, setTogglingSem] = useState<1 | 2 | null>(null);

    const [requests, setRequests] = useState<GradeEditRequest[]>([]);
    const [allLecturers, setAllLecturers] = useState<User[]>([]);
    const [subjects, setSubjects] = useState<SubjectView[]>([]);
    const [requestFilter, setRequestFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED'>('PENDING');
    const [semesterFilter, setSemesterFilter] = useState<'ALL' | '1' | '2' | 'REMIDI'>('ALL');
    const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

    const [sem1Report, setSem1Report] = useState<SemesterCompletenessReport | null>(null);
    const [sem2Report, setSem2Report] = useState<SemesterCompletenessReport | null>(null);
    const [activeCompletenessSem, setActiveCompletenessSem] = useState<1 | 2>(1);

    const loadData = async () => {
        const [yrs, reqs, adminD, subs, clsList] = await Promise.all([
            getAcademicYears(),
            getGradeEditRequests(yearId),
            getAdminData(),
            getSubjectsByYear(yearId),
            getClassesByYear(yearId)
        ]);

        const y = yrs.find(x => x.id === yearId);
        setYear(y || null);
        if (isFemaleAdmin) {
            const femaleClassIds = clsList.filter(c => c.gender === 'FEMALE').map(c => c.id);
            const femaleSubs = subs.filter(s => femaleClassIds.includes(s.classId));
            const femaleSubIds = femaleSubs.map(s => s.id);
            setRequests(reqs.filter(r => femaleSubIds.includes(r.classSubjectId)));
            setSubjects(femaleSubs);
        } else {
            setRequests(reqs);
            setSubjects(subs);
        }
        setAllLecturers(adminD.lecturers);

        const rep1 = getSemesterUninputtedSubjectsByClass(yearId, 1, isFemaleAdmin);
        const rep2 = getSemesterUninputtedSubjectsByClass(yearId, 2, isFemaleAdmin);
        setSem1Report(rep1);
        setSem2Report(rep2);
    };

    useEffect(() => {
        loadData();
    }, [yearId, refreshKey, isFemaleAdmin]);

    const handleToggle = async (sem: 1 | 2, currentVal: boolean) => {
        const nextVal = !currentVal;
        const semName = sem === 1 ? 'الفصل الأول' : 'الفصل الثاني';
        const report = sem === 1 ? sem1Report : sem2Report;

        if (!nextVal && report) {
            setActiveCompletenessSem(sem);
        }

        const actionTitle = nextVal ? `فتح رصد ${semName}` : `إغلاق رصد ${semName}`;
        const actionText = nextVal 
            ? (report && report.inputtedSubjectsCount > 0
                ? `هل تريد إعادة فتح ${semName}؟ بما أن الدرجات قد رُصدت مسبقاً، فسيتمكن المحاضرون من تعديل الدرجات فقط عبر تقديم طلب تعديل للإدارة.`
                : `هل تريد فتح رصد الدرجات لـ ${semName} ليتمكن المحاضرون من إدخال الدرجات؟`)
            : (report && !report.isComplete && report.missingSubjectsCount > 0
                ? `لا يزال هناك (${report.missingSubjectsCount}) مقرر دراسي لم يكتمل رصده بعد. هل تريد إغلاق رصد الدرجات لـ ${semName} على أي حال؟`
                : `هل تريد إغلاق رصد الدرجات لـ ${semName}؟`);

        const confirmed = await confirmAction(
            actionTitle,
            actionText,
            nextVal ? 'فتح الرصد' : 'إغلاق الرصد',
            !nextVal
        );

        if (!confirmed) return;

        setTogglingSem(sem);
        try {
            await toggleSemesterStatus(yearId, sem, nextVal);
            await loadData();
            showSuccess(`تم ${nextVal ? 'فتح' : 'إغلاق'} رصد ${semName}`);
        } catch (e: any) {
            showError(e.message || 'فشل تحديث الحالة');
        } finally {
            setTogglingSem(null);
        }
    };

    const handlePublishAll = async () => {
        if (!await confirmAction('نشر النتائج للطلاب؟', 'سيتم إعلان جميع الدرجات للطلاب في هذا العام الدراسي.', 'نشر', true)) return;
        
        setPublishing(true);
        try {
            await publishAllGradesInYear(yearId);
            await loadData();
            showSuccess('تم نشر جميع النتائج للطلاب');
        } catch(e) {
            showError('حدث خطأ أثناء النشر');
        } finally {
            setPublishing(false);
        }
    };

    const handleUnpublishAll = async () => {
        if (!await confirmAction('إلغاء نشر النتائج؟', 'سيتم حجب الدرجات عن الطلاب وإعادتها لوضع المسودة.', 'إلغاء النشر', true)) return;
        
        setUnpublishing(true);
        try {
            await unpublishAllGradesInYear(yearId);
            await loadData();
            showSuccess('تم إلغاء نشر النتائج');
        } catch(e) {
            showError('حدث خطأ أثناء إلغاء النشر');
        } finally {
            setUnpublishing(false);
        }
    };

    const handleApprove = async (req: GradeEditRequest) => {
        const sub = subjects.find(s => s.id === req.classSubjectId);
        const lecturer = allLecturers.find(l => l.id === req.lecturerId);
        
        const confirmed = await confirmAction(
            'قبول طلب التعديل؟',
            `هل توافق على فتح تعديل درجات مقرر "${sub?.subjectName || ''}" للمحاضر "${lecturer?.name || req.lecturerId}"؟`,
            'قبول'
        );

        if (!confirmed) return;

        setActionLoadingId(req.id);
        try {
            await respondGradeEditRequest(req.id, 'APPROVED');
            showSuccess('تم قبول الطلب');
            await loadData();
        } catch (e: any) {
            showError(e.message || 'فشل قبول الطلب');
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleReject = async (req: GradeEditRequest) => {
        const sub = subjects.find(s => s.id === req.classSubjectId);

        const confirmed = await confirmAction(
            'رفض طلب التعديل؟',
            `هل أنت متأكد من رفض طلب تعديل مقرر "${sub?.subjectName || ''}"؟`,
            'رفض',
            true
        );

        if (!confirmed) return;

        setActionLoadingId(req.id);
        try {
            await respondGradeEditRequest(req.id, 'REJECTED');
            showSuccess('تم رفض الطلب');
            await loadData();
        } catch (e: any) {
            showError(e.message || 'فشل رفض الطلب');
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleDeleteRequest = async (req: GradeEditRequest) => {
        const confirmed = await confirmDelete('حذف الطلب؟', 'هل أنت متأكد من حذف هذا الطلب نهائياً؟');
        if (!confirmed) return;
        setActionLoadingId(req.id);
        try {
            await deleteGradeEditRequest(req.id);
            showSuccess('تم حذف الطلب');
            await loadData();
        } catch (e: any) {
            showError(e.message || 'فشل حذف الطلب');
        } finally {
            setActionLoadingId(null);
        }
    };

    const pendingCount = requests.filter(r => r.status === 'PENDING').length;

    const filteredRequests = useMemo(() => {
        let res = requests;
        if (requestFilter !== 'ALL') {
            res = res.filter(r => r.status === requestFilter);
        }
        if (semesterFilter === '1') {
            res = res.filter(r => !r.isRemidi && r.semester === 1);
        } else if (semesterFilter === '2') {
            res = res.filter(r => !r.isRemidi && r.semester === 2);
        } else if (semesterFilter === 'REMIDI') {
            res = res.filter(r => Boolean(r.isRemidi));
        }
        return res;
    }, [requests, requestFilter, semesterFilter]);

    const isPublished = useMemo(() => {
        if (subjects.length === 0) return false;
        return subjects.some(s => s.status === GradeStatus.PUBLISHED);
    }, [subjects]);

    if (!year) return <div className="p-8 text-center text-slate-400 font-bold">جاري تحميل الإعدادات...</div>;

    const activeReport = activeCompletenessSem === 1 ? sem1Report : sem2Report;

    return (
        <div className="space-y-5">
            {/* 1. SEMESTER ACCESS & PUBLISH */}
            <div className="grid md:grid-cols-3 gap-4">
                <div className={`p-5 rounded-2xl border transition-all flex flex-col justify-between ${year.isSem1Active ? 'bg-emerald-50/50 border-emerald-200' : 'bg-white border-slate-200/80'}`}>
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <span className="font-extrabold text-sm text-slate-900">الفصل الدراسي الأول</span>
                            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${year.isSem1Active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                                {year.isSem1Active ? 'مفتوح' : 'مغلق'}
                            </span>
                        </div>
                        <p className="text-xs text-slate-500 mb-2">
                            {year.isSem1Active ? 'الرصد متاح للمحاضرين' : 'الرصد مقفل حالياً'}
                        </p>
                        {sem1Report && (
                            <div className={`mb-3.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold flex items-center justify-between ${
                                sem1Report.isComplete
                                    ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800'
                                    : 'bg-amber-50 border-amber-200/80 text-amber-900'
                            }`}>
                                <span>حالة رصد المقررات:</span>
                                <span className="font-extrabold tabular-nums">
                                    {sem1Report.inputtedSubjectsCount} / {sem1Report.totalSubjectsCount} مكتمل
                                </span>
                            </div>
                        )}
                    </div>
                    <button
                        onClick={() => handleToggle(1, year.isSem1Active)}
                        disabled={togglingSem === 1}
                        className={`w-full py-2.5 px-4 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                            year.isSem1Active 
                            ? (sem1Report?.isComplete
                                ? 'bg-red-600 hover:bg-red-700 text-white'
                                : 'bg-amber-600 hover:bg-amber-700 text-white')
                            : 'bg-[#064E3B] hover:bg-emerald-800 text-white'
                        } disabled:opacity-50`}
                    >
                        {togglingSem === 1
                            ? 'جاري التنفيذ...'
                            : year.isSem1Active
                                ? (sem1Report && !sem1Report.isComplete
                                    ? `إغلاق الرصد (متبقي ${sem1Report.missingSubjectsCount} مقرر)`
                                    : 'إغلاق الرصد')
                                : 'فتح الرصد'}
                    </button>
                </div>

                <div className={`p-5 rounded-2xl border transition-all flex flex-col justify-between ${year.isSem2Active ? 'bg-emerald-50/50 border-emerald-200' : 'bg-white border-slate-200/80'}`}>
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <span className="font-extrabold text-sm text-slate-900">الفصل الدراسي الثاني</span>
                            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${year.isSem2Active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                                {year.isSem2Active ? 'مفتوح' : 'مغلق'}
                            </span>
                        </div>
                        <p className="text-xs text-slate-500 mb-2">
                            {year.isSem2Active ? 'الرصد متاح للمحاضرين' : 'الرصد مقفل حالياً'}
                        </p>
                        {sem2Report && (
                            <div className={`mb-3.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold flex items-center justify-between ${
                                sem2Report.isComplete
                                    ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800'
                                    : 'bg-amber-50 border-amber-200/80 text-amber-900'
                            }`}>
                                <span>حالة رصد المقررات:</span>
                                <span className="font-extrabold tabular-nums">
                                    {sem2Report.inputtedSubjectsCount} / {sem2Report.totalSubjectsCount} مكتمل
                                </span>
                            </div>
                        )}
                    </div>
                    <button
                        onClick={() => handleToggle(2, year.isSem2Active)}
                        disabled={togglingSem === 2}
                        className={`w-full py-2.5 px-4 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                            year.isSem2Active 
                            ? (sem2Report?.isComplete
                                ? 'bg-red-600 hover:bg-red-700 text-white'
                                : 'bg-amber-600 hover:bg-amber-700 text-white')
                            : 'bg-[#064E3B] hover:bg-emerald-800 text-white'
                        } disabled:opacity-50`}
                    >
                        {togglingSem === 2
                            ? 'جاري التنفيذ...'
                            : year.isSem2Active
                                ? (sem2Report && !sem2Report.isComplete
                                    ? `إغلاق الرصد (متبقي ${sem2Report.missingSubjectsCount} مقرر)`
                                    : 'إغلاق الرصد')
                                : 'فتح الرصد'}
                    </button>
                </div>

                <div className={`p-5 rounded-2xl border transition-all flex flex-col justify-between ${isPublished ? 'bg-red-50/40 border-red-200' : 'bg-emerald-50/40 border-emerald-200'}`}>
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <span className="font-extrabold text-sm text-slate-900">نشر النتائج للطلاب</span>
                            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${isPublished ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'}`}>
                                {isPublished ? 'منشورة' : 'غير منشورة'}
                            </span>
                        </div>
                        <p className="text-xs text-slate-500 mb-4">
                            {isPublished ? 'النتائج معلنة في حسابات الطلاب' : 'النتائج محجوبة عن الطلاب حالياً'}
                        </p>
                    </div>
                    {isPublished ? (
                        <button 
                            onClick={handleUnpublishAll} 
                            disabled={publishing || unpublishing}
                            className="w-full bg-red-600 hover:bg-red-700 text-white py-2.5 px-4 rounded-xl font-extrabold text-xs transition-all disabled:opacity-50"
                        >
                            {unpublishing ? 'جاري الإلغاء...' : 'إلغاء النشر'}
                        </button>
                    ) : (
                        <button 
                            onClick={handlePublishAll} 
                            disabled={publishing || unpublishing}
                            className="w-full bg-[#064E3B] hover:bg-emerald-800 text-white py-2.5 px-4 rounded-xl font-extrabold text-xs transition-all disabled:opacity-50"
                        >
                            {publishing ? 'جاري النشر...' : 'نشر'}
                        </button>
                    )}
                </div>
            </div>

            {/* 1B. PRE-CLOSURE COMPLETENESS WARNING CLASSIFIED BY CLASS IN COLUMNS */}
            <div id="completeness-warning-section" className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                    <div>
                        <div className="flex items-center gap-2">
                            <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                                التحقق من اكتمال رصد المقررات قبل إغلاق الرصد
                            </h3>
                            {activeReport && !activeReport.isComplete && (
                                <span className="bg-amber-500 text-white text-[10px] px-2.5 py-0.5 rounded-full font-extrabold tabular-nums">
                                    متبقي {activeReport.missingSubjectsCount} مقرر
                                </span>
                            )}
                            {activeReport && activeReport.isComplete && (
                                <span className="bg-emerald-600 text-white text-[10px] px-2.5 py-0.5 rounded-full font-extrabold">
                                    مكتمل 100%
                                </span>
                            )}
                        </div>
                        <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
                            لا يمكن إغلاق رصد الفصل الدراسي إلا بعد التأكد من إدخال درجات جميع المقررات في كافة الفصول الدراسية.
                        </p>
                    </div>

                    <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-extrabold gap-1 shrink-0 self-start sm:self-auto">
                        <button
                            onClick={() => setActiveCompletenessSem(1)}
                            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                                activeCompletenessSem === 1 ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                            }`}
                        >
                            <span>الفصل الأول</span>
                            {sem1Report && (
                                <span className={`px-1.5 py-0.2 rounded text-[10px] tabular-nums ${
                                    sem1Report.isComplete ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                                }`}>
                                    {sem1Report.missingSubjectsCount === 0 ? 'مكتمل' : `متبقي ${sem1Report.missingSubjectsCount}`}
                                </span>
                            )}
                        </button>
                        <button
                            onClick={() => setActiveCompletenessSem(2)}
                            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                                activeCompletenessSem === 2 ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                            }`}
                        >
                            <span>الفصل الثاني</span>
                            {sem2Report && (
                                <span className={`px-1.5 py-0.2 rounded text-[10px] tabular-nums ${
                                    sem2Report.isComplete ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                                }`}>
                                    {sem2Report.missingSubjectsCount === 0 ? 'مكتمل' : `متبقي ${sem2Report.missingSubjectsCount}`}
                                </span>
                            )}
                        </button>
                    </div>
                </div>

                {activeReport && activeReport.totalSubjectsCount === 0 ? (
                    <div className="p-6 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200 text-slate-400 font-bold text-xs">
                        لا توجد مقررات مسندة لفصول بها طلاب في هذا العام الدراسي.
                    </div>
                ) : activeReport && activeReport.isComplete ? (
                    <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-4 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                                </svg>
                            </div>
                            <div>
                                <h4 className="text-xs sm:text-sm font-extrabold text-emerald-950">
                                    جميع المقررات الدراسية في {activeCompletenessSem === 1 ? 'الفصل الأول' : 'الفصل الثاني'} تم رصد درجاتها بالكامل ({activeReport.inputtedSubjectsCount} من {activeReport.totalSubjectsCount})
                                </h4>
                                <p className="text-[11px] text-emerald-800 mt-0.5">
                                    يمكن للإدارة الآن إغلاق رصد الدرجات لهذا الفصل الدراسي بأمان.
                                </p>
                            </div>
                        </div>
                    </div>
                ) : activeReport ? (
                    <div className="space-y-3">
                        <div className="bg-amber-50 border border-amber-200/90 rounded-xl p-3 text-amber-950 text-xs flex items-start gap-2.5">
                            <svg className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                            </svg>
                            <div>
                                <span className="font-extrabold block">
                                    تنبيه: يوجد ({activeReport.missingSubjectsCount}) مقرر دراسي لم يتم إدخال درجاته في {activeCompletenessSem === 1 ? 'الفصل الأول' : 'الفصل الثاني'}!
                                </span>
                                <span className="text-[11px] text-amber-800 block mt-0.5">
                                    فيما يلي قائمة المقررات غير المرصودة وأسماء المحاضرين مصنفة في أعمدة حسب كل فصل دراسي:
                                </span>
                            </div>
                        </div>

                        {/* Multi-Column Table Where Each Column Is a Class */}
                        <div className="overflow-x-auto pb-2">
                            <div className="inline-grid grid-flow-col auto-cols-[minmax(240px,1fr)] gap-3 min-w-full">
                                {activeReport.uninputtedByClass.map((col) => (
                                    <div
                                        key={col.classObj.id}
                                        className="bg-slate-50/70 rounded-xl border border-slate-200/90 overflow-hidden flex flex-col"
                                    >
                                        {/* Column Header: Class Name */}
                                        <div className="bg-[#064E3B] text-white px-3.5 py-2.5 flex items-center justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className="font-extrabold text-xs sm:text-sm truncate">
                                                    {col.classObj.name}
                                                </div>
                                                <div className="text-[10px] text-emerald-100 flex items-center gap-1.5 mt-0.5">
                                                    <span>{col.classObj.gender === 'FEMALE' ? 'بنات' : 'بنين'}</span>
                                                    <span>•</span>
                                                    <span className="tabular-nums">{col.studentCount} طالب</span>
                                                </div>
                                            </div>
                                            <span className="bg-amber-500 text-white text-[10px] font-extrabold px-2 py-0.5 rounded-md shrink-0 tabular-nums">
                                                متبقي {col.missingSubjects.length}
                                            </span>
                                        </div>

                                        {/* Column Body: List of Uninputted Subjects & Assigned Lecturers */}
                                        <div className="p-2.5 space-y-2 flex-1 divide-y divide-slate-100">
                                            {col.missingSubjects.map((sub, sIdx) => (
                                                <div
                                                    key={sub.classSubjectId}
                                                    className="bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-2xs space-y-1"
                                                >
                                                    <div className="flex items-start justify-between gap-1.5">
                                                        <span className="font-extrabold text-xs text-slate-900 leading-snug">
                                                            {sIdx + 1}. {sub.subjectName}
                                                        </span>
                                                        <span className="text-[9px] font-mono text-slate-400 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-100 shrink-0 tabular-nums">
                                                            {sub.gradedCount}/{sub.totalStudents}
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center gap-1.5 text-[11px] text-amber-900 bg-amber-50/70 px-2 py-1 rounded-md border border-amber-200/60">
                                                        <svg className="w-3.5 h-3.5 text-amber-700 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                                                        </svg>
                                                        <span className="font-bold truncate" title={sub.lecturerName}>
                                                            {sub.lecturerName}
                                                        </span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                ) : null}
            </div>

            {/* 2. GRADE EDIT REQUEST MANAGEMENT */}
            <div className="bg-white border border-slate-200/80 rounded-2xl p-4 sm:p-5 shadow-2xs">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4 sm:mb-5">
                    <div className="flex items-center gap-2.5">
                        <h3 className="text-base font-extrabold text-slate-900">طلبات تعديل الدرجات</h3>
                        {pendingCount > 0 && (
                            <span className="bg-amber-500 text-white text-[11px] px-2.5 py-0.5 rounded-full font-extrabold tabular-nums">
                                {pendingCount} جديد
                            </span>
                        )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                        <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-extrabold gap-1 overflow-x-auto max-w-full no-scrollbar">
                            <button onClick={() => setSemesterFilter('ALL')} className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${semesterFilter === 'ALL' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'}`}>الكل</button>
                            <button onClick={() => setSemesterFilter('1')} className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${semesterFilter === '1' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500'}`}>الأول</button>
                            <button onClick={() => setSemesterFilter('2')} className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${semesterFilter === '2' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500'}`}>الثاني</button>
                            <button onClick={() => setSemesterFilter('REMIDI')} className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${semesterFilter === 'REMIDI' ? 'bg-white text-amber-800 shadow-2xs' : 'text-slate-500'}`}>التكميلي</button>
                        </div>

                        <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-extrabold gap-1 overflow-x-auto max-w-full no-scrollbar">
                            <button onClick={() => setRequestFilter('PENDING')} className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${requestFilter === 'PENDING' ? 'bg-white text-amber-800 shadow-2xs' : 'text-slate-500'}`}>المعلقة ({pendingCount})</button>
                            <button onClick={() => setRequestFilter('APPROVED')} className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${requestFilter === 'APPROVED' ? 'bg-white text-emerald-800 shadow-2xs' : 'text-slate-500'}`}>المقبولة</button>
                            <button onClick={() => setRequestFilter('REJECTED')} className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${requestFilter === 'REJECTED' ? 'bg-white text-red-800 shadow-2xs' : 'text-slate-500'}`}>المرفوضة</button>
                            <button onClick={() => setRequestFilter('COMPLETED')} className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${requestFilter === 'COMPLETED' ? 'bg-white text-slate-800 shadow-2xs' : 'text-slate-500'}`}>المكتملة</button>
                            <button onClick={() => setRequestFilter('ALL')} className={`px-2.5 py-1 rounded-lg transition-all whitespace-nowrap ${requestFilter === 'ALL' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'}`}>الجميع</button>
                        </div>
                    </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200/70">
                    <table className="w-full min-w-[640px] text-right text-xs">
                        <thead className="bg-slate-50/80 text-slate-500 font-extrabold border-b border-slate-200/70">
                            <tr>
                                <th className="p-3 w-10 text-center">#</th>
                                <th className="p-3">المحاضر</th>
                                <th className="p-3">المقرر والفصل</th>
                                <th className="p-3 text-center">النطاق</th>
                                <th className="p-3 text-center">التاريخ</th>
                                <th className="p-3 text-center">الحالة</th>
                                <th className="p-3 text-center">الإجراء</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {filteredRequests.map((req, idx) => {
                                const sub = subjects.find(s => s.id === req.classSubjectId);
                                const lecturer = allLecturers.find(l => l.id === req.lecturerId);
                                const isLoading = actionLoadingId === req.id;

                                return (
                                    <tr key={req.id} className="hover:bg-slate-50/60 transition-colors">
                                        <td className="p-3 text-center text-slate-400 font-mono tabular-nums">{idx + 1}</td>
                                        <td className="p-3">
                                            <div className="font-bold text-slate-900">{lecturer?.name || req.lecturerId}</div>
                                            <div className="text-[10px] text-slate-400 font-mono tabular-nums">{req.lecturerId}</div>
                                        </td>
                                        <td className="p-3">
                                            <div className="font-bold text-[#064E3B]">{sub?.subjectName || req.classSubjectId}</div>
                                            <div className="text-[10px] text-slate-500">{sub?.className || '—'}</div>
                                            {req.notes && <div className="text-[10px] text-amber-800 mt-0.5 bg-amber-50 px-1.5 py-0.5 rounded inline-block">{req.notes}</div>}
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className={`font-bold px-2 py-0.5 rounded-md text-[10px] ${
                                                req.isRemidi ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-slate-100 text-slate-700'
                                            }`}>
                                                {req.isRemidi ? 'التكميلي' : (req.semester === 1 ? 'الفصل الأول' : 'الفصل الثاني')}
                                            </span>
                                        </td>
                                        <td className="p-3 text-center text-slate-500 text-[11px] tabular-nums">
                                            {new Date(req.requestedAt).toLocaleDateString('ar-SA', { day: '2-digit', month: 'short', year: 'numeric' })}
                                        </td>
                                        <td className="p-3 text-center">
                                            <span className={`px-2.5 py-0.5 rounded-md text-[10px] font-extrabold inline-flex items-center gap-1 ${
                                                req.status === 'PENDING' ? 'bg-amber-50 text-amber-800 border border-amber-200' :
                                                req.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' :
                                                req.status === 'REJECTED' ? 'bg-red-50 text-red-800 border border-red-200' :
                                                'bg-slate-100 text-slate-700'
                                            }`}>
                                                {req.status === 'PENDING' ? 'قيد المراجعة' :
                                                 req.status === 'APPROVED' ? 'مقبول' :
                                                 req.status === 'REJECTED' ? 'مرفوض' :
                                                 'مكتمل'}
                                            </span>
                                        </td>
                                        <td className="p-3 text-center">
                                            <div className="flex items-center justify-center gap-1.5">
                                                {req.status === 'PENDING' && (
                                                    <>
                                                        <button 
                                                            onClick={() => handleApprove(req)}
                                                            disabled={isLoading}
                                                            className="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-lg font-extrabold text-[11px] transition-all disabled:opacity-50"
                                                        >
                                                            قبول
                                                        </button>
                                                        <button 
                                                            onClick={() => handleReject(req)}
                                                            disabled={isLoading}
                                                            className="bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 px-2.5 py-1 rounded-lg font-extrabold text-[11px] transition-all disabled:opacity-50"
                                                        >
                                                            رفض
                                                        </button>
                                                    </>
                                                )}
                                                <button 
                                                    onClick={() => handleDeleteRequest(req)}
                                                    disabled={isLoading}
                                                    className="p-1.5 bg-slate-50 hover:bg-red-50 text-slate-400 hover:text-red-600 rounded-lg transition-colors border border-slate-200/80"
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

                            {filteredRequests.length === 0 && (
                                <tr>
                                    <td colSpan={7} className="p-8 text-center text-slate-400 font-bold text-xs">
                                        لا توجد طلبات تعديل في هذا القسم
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

