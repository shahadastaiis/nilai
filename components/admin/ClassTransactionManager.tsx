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
  saveAdminWhatsAppSettings, normalizeWhatsAppPhone, updateClassSubject,
  MULTI_LECTURER_LABEL
} from '../../services/dataService';
import { showSuccess, showError, confirmDelete, confirmAction } from '../../utils/swal';
import { SubjectGroupManager } from './SubjectGroupManager';

export const ClassTransactionManager = ({ yearId, refreshKey, isFemaleAdmin }: { yearId: string, refreshKey: number, isFemaleAdmin?: boolean }) => {
    const [classes, setClasses] = useState<Class[]>([]);
    const [selectedClass, setSelectedClass] = useState<string>('');
    const PREDEFINED_CLASSES = ["التمهيدية الأولى", "التمهيدية الثانية", "السنة الأولى", "السنة الثانية", "السنة الثالثة", "السنة الرابعة"];
    const [allStudents, setAllStudents] = useState<User[]>([]);
    const [enrolledStudents, setEnrolledStudents] = useState<StudentEnrollment[]>([]);
    const [allSubjects, setAllSubjects] = useState<MasterSubject[]>([]);
    const [allLecturers, setAllLecturers] = useState<User[]>([]);
    const [assignedSubjects, setAssignedSubjects] = useState<SubjectView[]>([]);
    const [showStudentModal, setShowStudentModal] = useState(false);
    const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
    const [studentSearchTerm, setStudentSearchTerm] = useState('');
    const [showAssignmentModal, setShowAssignmentModal] = useState(false);
    const [assignmentRows, setAssignmentRows] = useState<{id: number, subjectId: string, lecturerId: string}[]>([]);

    const [selectedGender, setSelectedGender] = useState<'MALE' | 'FEMALE'>(isFemaleAdmin ? 'FEMALE' : 'MALE');

    const [activatingClassId, setActivatingClassId] = useState<string|null>(null);
    const [savingStudents, setSavingStudents] = useState(false);
    const [savingAssignments, setSavingAssignments] = useState(false);
    const [removingStudentId, setRemovingStudentId] = useState<string|null>(null);
    const [removingSubjectId, setRemovingSubjectId] = useState<string|null>(null);
    
    const [publishingClass, setPublishingClass] = useState(false);
    const [togglingSubjectId, setTogglingSubjectId] = useState<string | null>(null);
    const [subView, setSubView] = useState<'CLASSES' | 'GROUPS'>('CLASSES');
    const [editingSubject, setEditingSubject] = useState<SubjectView | null>(null);
    const [editLecturerId, setEditLecturerId] = useState<string>('');
    const [editLecturerIdSem2, setEditLecturerIdSem2] = useState<string>('');
    const [savingEditSubject, setSavingEditSubject] = useState(false);

    useEffect(() => {
        if (isFemaleAdmin) setSelectedGender('FEMALE');
    }, [isFemaleAdmin]);

    useEffect(() => {
        if(yearId) {
            getClassesByYear(yearId).then(clsList => {
                const filtered = isFemaleAdmin ? clsList.filter(c => c.gender === 'FEMALE') : clsList;
                setClasses(filtered);
            });
            getAdminData().then(d => { 
                const students = isFemaleAdmin ? d.students.filter(s => s.gender === 'FEMALE') : d.students;
                const lecturers = isFemaleAdmin ? d.lecturers.filter(l => l.gender === 'FEMALE') : d.lecturers;
                setAllStudents(students); 
                setAllLecturers(lecturers); 
            });
            getMasterSubjects().then(setAllSubjects);
        }
    }, [yearId, refreshKey, isFemaleAdmin]);

    useEffect(() => {
        const current = classes.find(c => c.id === selectedClass);
        if (current && current.gender !== selectedGender) {
            setSelectedClass('');
        }
    }, [selectedGender, classes]);

    useEffect(() => {
        if(selectedClass) {
            getClassEnrollments(selectedClass).then(enrs => setEnrolledStudents(enrs));
            getSubjectsByYear(yearId).then(subs => {
                setAssignedSubjects(subs.filter((s: any) => s.classId === selectedClass));
            });
        } else {
            setEnrolledStudents([]);
            setAssignedSubjects([]);
        }
    }, [selectedClass, classes, yearId, refreshKey]);

    const handleActivateClass = async (className: string) => {
        setActivatingClassId(className);
        try {
            const newClass = await createClass(className, yearId, selectedGender);
            setClasses(prev => [...prev, newClass]);
            setSelectedClass(newClass.id);
            showSuccess('تم تفعيل الفصل بنجاح');
        } catch(e) { showError('فشل التفعيل'); }
        finally { setActivatingClassId(null); }
    };

    const [validStudentsForModal, setValidStudentsForModal] = useState<User[]>([]);
    
    const openStudentModal = async () => {
        const targetClass = classes.find(c => c.id === selectedClass);
        if (!targetClass) return;

        const allEnrolls = await getEnrollmentsByYear(yearId);
        const enrolledIds = allEnrolls.map(e => e.studentId);
        
        const valid = allStudents.filter(s => 
            !enrolledIds.includes(s.id) && 
            s.gender === targetClass.gender
        );

        setValidStudentsForModal(valid);
        setSelectedStudentIds(new Set());
        setStudentSearchTerm('');
        setShowStudentModal(true);
    };

    const handleBulkAddStudents = async () => {
        if (selectedStudentIds.size === 0) return;
        setSavingStudents(true);
        try {
            await bulkAssignStudentsToClass(Array.from(selectedStudentIds), selectedClass);
            setShowStudentModal(false);
            showSuccess(`تم إضافة ${selectedStudentIds.size} طالب بنجاح`);
            const newEnr = await getClassEnrollments(selectedClass);
            setEnrolledStudents(newEnr);
        } catch (e: any) { showError('حدث خطأ أثناء الإضافة'); }
        finally { setSavingStudents(false); }
    };

    const handleRemoveStudent = async (studentId: string, classId: string) => {
        const s = allStudents.find(u => u.id === studentId);
        const confirmed = await confirmDelete('حذف الطالب من الفصل؟', `هل أنت متأكد من إزالة الطالب "${s?.name || studentId}" من هذا الفصل؟`);
        if (!confirmed) return;
        setRemovingStudentId(studentId);
        try {
            await removeStudentFromClass(studentId, classId);
            setEnrolledStudents(prev => prev.filter(e => e.studentId !== studentId));
            showSuccess('تم إزالة الطالب من الفصل');
        } catch(e) { showError('فشل حذف الطالب'); }
        finally { setRemovingStudentId(null); }
    };
    
    const toggleStudentSelection = (id: string) => {
        const newSet = new Set(selectedStudentIds);
        if (newSet.has(id)) newSet.delete(id); else newSet.add(id);
        setSelectedStudentIds(newSet);
    };
    const filteredModalStudents = validStudentsForModal.filter(s => s.name.toLowerCase().includes(studentSearchTerm.toLowerCase()) || s.id.includes(studentSearchTerm));

    const toggleSelectAllStudents = () => {
        const allIds = filteredModalStudents.map(s => s.id);
        const allSelected = allIds.length > 0 && allIds.every(id => selectedStudentIds.has(id));
        const newSet = new Set(selectedStudentIds);
        if (allSelected) {
            allIds.forEach(id => newSet.delete(id));
        } else {
            allIds.forEach(id => newSet.add(id));
        }
        setSelectedStudentIds(newSet);
    };

    const openAssignmentModal = () => { setAssignmentRows([{ id: Date.now(), subjectId: '', lecturerId: '' }]); setShowAssignmentModal(true); };
    const addAssignmentRow = () => { setAssignmentRows(prev => [...prev, { id: Date.now(), subjectId: '', lecturerId: '' }]); };
    const removeAssignmentRow = (id: number) => { setAssignmentRows(prev => prev.filter(r => r.id !== id)); };
    const updateAssignmentRow = (id: number, field: 'subjectId'|'lecturerId', value: string) => { setAssignmentRows(prev => prev.map(r => r.id === id ? { ...r, [field]: value } : r)); };
    
    const handleBulkSaveAssignments = async () => {
        const validRows = assignmentRows.filter(r => r.subjectId && r.lecturerId);
        if (validRows.length === 0) { showError('يرجى تعبئة صف واحد على الأقل'); return; }
        
        setSavingAssignments(true);
        const payload = validRows.map(r => ({ masterSubjectId: r.subjectId, lecturerId: r.lecturerId, classId: selectedClass }));
        try {
            await bulkCreateSubjectAssignments(payload);
            setShowAssignmentModal(false);
            showSuccess(`تم إسناد ${validRows.length} مقرر بنجاح`);
            const newSubs = await getSubjectsByYear(yearId);
            setAssignedSubjects(newSubs.filter((s: any) => s.classId === selectedClass));
        } catch (e) { showError('حدث خطأ أثناء حفظ البيانات'); }
        finally { setSavingAssignments(false); }
    };

    const handleRemoveSubject = async (id: string) => {
        const sub = assignedSubjects.find(s => s.id === id);
        const confirmed = await confirmDelete('حذف المقرر من الفصل؟', `هل أنت متأكد من إلغاء إسناد مقرر "${sub?.subjectName || ''}" من هذا الفصل؟`);
        if (!confirmed) return;
        setRemovingSubjectId(id);
        try {
            await removeSubjectAssignment(id);
            setAssignedSubjects(prev => prev.filter(s => s.id !== id));
            showSuccess('تم حذف المقرر من الفصل');
        } catch(e) { showError('فشل حذف المقرر'); }
        finally { setRemovingSubjectId(null); }
    };

    const handlePublishClass = async () => {
        if (!selectedClass) return;
        if (!await confirmAction('نشر نتائج الفصل', 'هل أنت متأكد من نشر جميع درجات المقررات لهذا الفصل؟', 'نشر')) return;

        setPublishingClass(true);
        try {
            await publishClassGrades(selectedClass);
            setAssignedSubjects(prev => prev.map(s => ({ ...s, status: GradeStatus.PUBLISHED })));
            showSuccess('تم نشر نتائج الفصل بنجاح');
        } catch (e) {
            showError('فشل نشر النتائج');
        } finally {
            setPublishingClass(false);
        }
    };

    const openEditSubjectModal = (sub: SubjectView) => {
        setEditingSubject(sub);
        setEditLecturerId(sub.lecturerId || '');
        setEditLecturerIdSem2(sub.lecturerIdSem2 || '');
    };

    const handleSaveEditSubject = async () => {
        if (!editingSubject || !editLecturerId) {
            showError('يرجى اختيار المدرس الأساسي');
            return;
        }
        setSavingEditSubject(true);
        try {
            await updateClassSubject(editingSubject.id, {
                lecturerId: editLecturerId,
                lecturerIdSem2: editLecturerIdSem2 && editLecturerIdSem2 !== editLecturerId ? editLecturerIdSem2 : ''
            });
            const newSubs = await getSubjectsByYear(yearId);
            setAssignedSubjects(newSubs.filter((s: any) => s.classId === selectedClass));
            setEditingSubject(null);
            showSuccess('تم تحديث مدرس المقرر بنجاح');
        } catch (e: any) {
            showError(e?.message || 'فشل تحديث بيانات المقرر');
        } finally {
            setSavingEditSubject(false);
        }
    };

    const handleToggleSubjectStatus = async (subjectId: string, currentStatus: GradeStatus) => {
        setTogglingSubjectId(subjectId);
        const newStatus = currentStatus === GradeStatus.PUBLISHED ? GradeStatus.DRAFT : GradeStatus.PUBLISHED;
        
        try {
            await updateSubjectStatus(subjectId, newStatus);
            setAssignedSubjects(prev => prev.map(s => s.id === subjectId ? { ...s, status: newStatus } : s));
            showSuccess(newStatus === GradeStatus.PUBLISHED ? 'تم نشر المقرر' : 'تم إلغاء النشر');
        } catch (e) {
            showError('فشل تحديث الحالة');
        } finally {
            setTogglingSubjectId(null);
        }
    };

    const getAvailableSubjectsForRow = (currentRowId: number) => {
        const assignedDbIds = assignedSubjects.map(s => s.subjectCode);
        const selectedInOtherRows = assignmentRows.filter(r => r.id !== currentRowId && r.subjectId).map(r => r.subjectId);
        return allSubjects.filter(s => !assignedDbIds.includes(s.id) && !selectedInOtherRows.includes(s.id));
    };

    return (
        <div className="space-y-5">
             <div className="bg-white p-5 rounded-2xl shadow-2xs border border-slate-200/80">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-base font-extrabold text-slate-900">
                            المستويات والفصول الدراسية
                        </h3>
                        <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200/60">
                            <button
                                type="button"
                                onClick={() => setSubView('CLASSES')}
                                className={`py-1 px-3 rounded-lg font-extrabold text-xs transition-all ${subView === 'CLASSES' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500 hover:text-slate-800'}`}
                            >
                                الفصول والمقررات
                            </button>
                            <button
                                type="button"
                                onClick={() => setSubView('GROUPS')}
                                className={`py-1 px-3 rounded-lg font-extrabold text-xs transition-all ${subView === 'GROUPS' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500 hover:text-slate-800'}`}
                            >
                                توزيع المجموعات (تعدد المدرسين)
                            </button>
                        </div>
                    </div>

                    <div className="flex bg-slate-100 p-1 rounded-xl w-full md:w-auto border border-slate-200/60">
                        {!isFemaleAdmin && (
                            <button 
                                onClick={() => setSelectedGender('MALE')}
                                className={`flex-1 py-1.5 px-5 rounded-lg font-extrabold text-xs transition-all ${selectedGender === 'MALE' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500 hover:text-slate-800'}`}
                            >
                                بنين
                            </button>
                        )}
                        <button 
                            onClick={() => setSelectedGender('FEMALE')}
                            className={`flex-1 py-1.5 px-5 rounded-lg font-extrabold text-xs transition-all ${selectedGender === 'FEMALE' ? 'bg-white text-[#064E3B] shadow-2xs' : 'text-slate-500 hover:text-slate-800'}`}
                        >
                            بنات
                        </button>
                    </div>
                </div>

                {subView === 'CLASSES' && (
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                    {PREDEFINED_CLASSES.map(name => {
                        const existingClass = classes.find(c => c.name === name && c.gender === selectedGender);
                        const isActive = !!(existingClass && existingClass.id);
                        const isSelected = isActive && existingClass.id === selectedClass;
                        const isActivating = activatingClassId === name;
                        
                        return (
                            <div 
                                key={name} 
                                onClick={() => !isActivating && (isActive ? setSelectedClass(existingClass.id) : handleActivateClass(name))} 
                                className={`relative p-3.5 rounded-2xl border transition-all cursor-pointer flex flex-col items-center justify-center text-center h-24 group ${
                                    isActive
                                        ? (isSelected ? 'border-[#064E3B] bg-emerald-50/70 ring-2 ring-emerald-500/15' : 'border-slate-200/80 bg-white hover:border-emerald-400 hover:shadow-xs')
                                        : 'border-dashed border-slate-200 bg-slate-50/60 hover:bg-slate-100'
                                } ${isActivating ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                {isActivating ? (
                                     <svg className="animate-spin h-5 w-5 text-[#064E3B]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                ) : (
                                    <>
                                        <span className={`font-extrabold text-xs mb-1.5 ${isActive ? 'text-slate-900' : 'text-slate-400'}`}>{name}</span>
                                        {isActive ? (
                                            <span className="text-[10px] bg-emerald-100 text-[#064E3B] px-2 py-0.5 rounded-md font-bold">مفعل</span>
                                        ) : (
                                            <span className="text-[10px] text-slate-400 group-hover:text-[#064E3B] font-bold">+ تفعيل</span>
                                        )}
                                    </>
                                )}
                            </div>
                        )
                    })}
                </div>
                )}
             </div>

             {subView === 'GROUPS' && (
                 <SubjectGroupManager
                     yearId={yearId}
                     classes={classes}
                     allStudents={allStudents}
                     allLecturers={allLecturers}
                     allSubjects={allSubjects}
                     selectedGender={selectedGender}
                     refreshKey={refreshKey}
                     onSaved={() => {
                         if (selectedClass) {
                             getSubjectsByYear(yearId).then(subs => {
                                 setAssignedSubjects(subs.filter((s: any) => s.classId === selectedClass));
                             });
                         }
                     }}
                 />
             )}
             
             {subView === 'CLASSES' && selectedClass && (
                 <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                     <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs flex flex-col h-[420px] sm:h-[480px]">
                         <div className="flex flex-wrap justify-between items-center gap-2 mb-3.5 pb-3 border-b border-slate-100">
                             <h4 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
                                 <span>الطلاب المسجلون</span>
                                 <span className="bg-slate-100 px-2 py-0.5 rounded-md text-xs text-slate-700 font-mono tabular-nums font-bold">{enrolledStudents.length}</span>
                             </h4>
                             <button onClick={openStudentModal} className="bg-[#064E3B] hover:bg-emerald-800 text-white px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap">
                                 <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" /></svg>
                                 <span>إضافة طلاب</span>
                             </button>
                         </div>
                         <div className="flex-1 overflow-y-auto pr-1 custom-scrollbar space-y-2">
                             {enrolledStudents.map(e => {
                                 const s = allStudents.find(u => u.id === e.studentId);
                                 const displayName = s ? s.name : "غير متوفر";
                                 const displayInitial = s && s.name ? s.name.charAt(0) : "؟";
                                 const isMissing = !s;
                                 const isRemoving = removingStudentId === e.studentId;

                                 return (
                                     <div key={e.id} className="bg-slate-50/70 p-2.5 rounded-xl flex justify-between items-center hover:bg-slate-100/80 transition-colors border border-slate-200/50 gap-2">
                                         <div className="flex items-center gap-2.5 min-w-0">
                                             <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold border border-white shadow-2xs shrink-0 ${isMissing ? 'bg-red-100 text-red-600' : 'bg-white text-slate-600'}`}>
                                                 {displayInitial}
                                             </div>
                                             <div className="min-w-0">
                                                 <div className={`text-xs font-bold truncate ${isMissing ? 'text-red-600' : 'text-slate-900'}`}>{displayName}</div>
                                                 <div className="text-[10px] font-mono tabular-nums text-slate-400">{e.studentId}</div>
                                             </div>
                                         </div>
                                         <button onClick={() => !isRemoving && handleRemoveStudent(e.studentId, e.classId)} disabled={isRemoving} className="w-7 h-7 flex items-center justify-center rounded-lg bg-white text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors border border-slate-200/70 shrink-0" title="حذف">
                                             {isRemoving ? <svg className="animate-spin h-3.5 w-3.5 text-red-500" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> : <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>}
                                         </button>
                                     </div>
                                 );
                             })}
                             {enrolledStudents.length === 0 && <div className="h-full flex items-center justify-center text-slate-400 text-xs font-bold">لا يوجد طلاب مسجلون</div>}
                         </div>
                     </div>

                     <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-2xs flex flex-col h-[420px] sm:h-[480px]">
                         <div className="flex flex-wrap justify-between items-center gap-2 mb-3.5 pb-3 border-b border-slate-100">
                             <h4 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
                                 <span>المقررات الدراسية</span>
                                 <span className="bg-slate-100 px-2 py-0.5 rounded-md text-xs text-slate-700 font-mono tabular-nums font-bold">{assignedSubjects.length}</span>
                             </h4>
                             <div className="flex items-center gap-1.5">
                                 {assignedSubjects.length > 0 && (
                                    <button 
                                        onClick={handlePublishClass} 
                                        disabled={publishingClass}
                                        className="bg-emerald-50 hover:bg-emerald-100 text-[#064E3B] border border-emerald-200/70 text-xs px-3 py-1.5 rounded-xl font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap"
                                    >
                                        <span>نشر الكل</span>
                                    </button>
                                 )}
                                 <button onClick={openAssignmentModal} className="bg-[#064E3B] hover:bg-emerald-800 text-white px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap">
                                     <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" /></svg>
                                     <span>إسناد مقررات</span>
                                 </button>
                             </div>
                         </div>
                         <div className="flex-1 overflow-y-auto pr-1 custom-scrollbar space-y-2">
                             {assignedSubjects.map(s => {
                                 const isRemoving = removingSubjectId === s.id;
                                 const isToggling = togglingSubjectId === s.id;
                                 const isPublished = s.status === GradeStatus.PUBLISHED;

                                 return (
                                     <div key={s.id} className="bg-slate-50/70 p-3 rounded-xl border border-slate-200/60 flex justify-between items-center gap-2">
                                         <div className="min-w-0">
                                             <div className="flex items-center gap-1.5 flex-wrap">
                                                 <span className="font-bold text-slate-900 text-xs truncate">{s.subjectName}</span>
                                                 {s.isMultiLecturerGroup && (
                                                     <span className="text-[10px] bg-emerald-100 text-[#064E3B] px-1.5 py-0.5 rounded font-extrabold whitespace-nowrap">
                                                         {MULTI_LECTURER_LABEL}
                                                     </span>
                                                 )}
                                             </div>
                                             <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap">
                                                 <span className="bg-white text-[#064E3B] px-2 py-0.5 rounded border border-slate-200/80 font-bold tabular-nums text-[10px]">{s.sks} ساعات</span>
                                                 <span className="truncate">{allLecturers.find(l=>l.id===s.lecturerId)?.name || 'غير محدد'}</span>
                                                 {s.lecturerIdSem2 && s.lecturerIdSem2 !== s.lecturerId && (
                                                     <span className="bg-amber-50 text-amber-800 border border-amber-200/80 px-1.5 py-0.5 rounded text-[10px] font-bold truncate">
                                                         ف2: {allLecturers.find(l=>l.id===s.lecturerIdSem2)?.name || s.lecturerIdSem2}
                                                     </span>
                                                 )}
                                             </div>
                                         </div>
                                         <div className="flex items-center gap-1.5 shrink-0">
                                             <button 
                                                 onClick={() => !isToggling && handleToggleSubjectStatus(s.id, s.status)}
                                                 disabled={isToggling}
                                                 className={`text-[10px] px-2.5 py-1 rounded-lg font-extrabold transition-all border whitespace-nowrap ${isPublished ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-white text-slate-500 border-slate-200'}`}
                                             >
                                                 {isToggling ? '...' : (isPublished ? 'منشور' : 'مسودة')}
                                             </button>
                                             <button
                                                 onClick={() => openEditSubjectModal(s)}
                                                 className="w-7 h-7 flex items-center justify-center rounded-lg bg-white text-slate-500 hover:text-[#064E3B] hover:bg-emerald-50 transition-colors border border-slate-200/80"
                                                 title="تعديل المدرس / مدرس الفصل الثاني"
                                             >
                                                 <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                                             </button>
                                             <button onClick={() => !isRemoving && handleRemoveSubject(s.id)} disabled={isRemoving} className="w-7 h-7 flex items-center justify-center rounded-lg bg-white text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors border border-slate-200/80" title="حذف">
                                                {isRemoving ? <svg className="animate-spin h-3 w-3 text-red-500" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg> : <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>}
                                             </button>
                                         </div>
                                     </div>
                                 );
                             })}
                             {assignedSubjects.length === 0 && <div className="h-full flex items-center justify-center text-slate-400 text-xs font-bold">لا توجد مقررات مسندة</div>}
                         </div>
                     </div>
                 </div>
             )}

             {showStudentModal && (
                 <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
                     <div className="bg-white rounded-2xl shadow-xl w-full max-w-xl overflow-hidden flex flex-col max-h-[80vh] border border-slate-200">
                         <div className="bg-[#064E3B] px-5 py-4 flex justify-between items-center text-white">
                             <h3 className="font-extrabold text-sm">إضافة طلاب للفصل</h3>
                             <button onClick={() => setShowStudentModal(false)} className="w-7 h-7 bg-white/10 rounded-lg flex items-center justify-center hover:bg-white/20"><svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg></button>
                         </div>
                         <div className="p-3.5 border-b border-slate-100 bg-slate-50 flex gap-2 items-center justify-between">
                             <div className="relative flex-1">
                                 <input 
                                    type="text" 
                                    placeholder="بحث بالاسم أو الرقم الأكاديمي..." 
                                    value={studentSearchTerm}
                                    onChange={e => setStudentSearchTerm(e.target.value)}
                                    className="w-full pl-4 pr-9 py-2 text-xs bg-white border border-slate-200 rounded-xl outline-none focus:border-[#064E3B]"
                                 />
                                 <svg className="absolute right-3 top-2.5 w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                             </div>
                             <button onClick={toggleSelectAllStudents} className="px-3.5 py-2 text-xs font-extrabold bg-white border border-slate-200 rounded-xl hover:bg-slate-50 text-slate-700 whitespace-nowrap">تحديد الكل</button>
                         </div>
                         <div className="flex-1 overflow-y-auto p-4 custom-scrollbar space-y-2">
                             {filteredModalStudents.map(s => (
                                 <div key={s.id} onClick={() => toggleStudentSelection(s.id)} className={`p-3 rounded-xl border cursor-pointer flex items-center justify-between transition-all ${selectedStudentIds.has(s.id) ? 'bg-emerald-50 border-[#064E3B]' : 'bg-white border-slate-200/70 hover:border-emerald-200'}`}>
                                     <div className="flex items-center gap-3">
                                         <div className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${selectedStudentIds.has(s.id) ? 'bg-[#064E3B] border-[#064E3B] text-white' : 'border-slate-300 bg-white'}`}>
                                             {selectedStudentIds.has(s.id) && <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
                                         </div>
                                         <div>
                                             <p className="font-bold text-slate-900 text-xs">{s.name}</p>
                                             <p className="text-[10px] text-slate-400 font-mono tabular-nums mt-0.5">{s.id}</p>
                                         </div>
                                     </div>
                                 </div>
                             ))}
                             {filteredModalStudents.length === 0 && <div className="text-center py-12 text-slate-400 text-xs font-bold">لا يوجد طلاب متاحون للإضافة</div>}
                         </div>
                         <div className="p-4 border-t border-slate-100 flex justify-between items-center bg-white">
                             <span className="text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1 rounded-lg tabular-nums">المحدد: {selectedStudentIds.size}</span>
                             <button onClick={handleBulkAddStudents} disabled={selectedStudentIds.size === 0 || savingStudents} className="bg-[#064E3B] hover:bg-emerald-800 text-white px-6 py-2 rounded-xl font-extrabold text-xs disabled:opacity-50 transition-all">
                                 {savingStudents ? 'جاري الإضافة...' : 'إضافة'}
                             </button>
                         </div>
                     </div>
                 </div>
             )}

             {showAssignmentModal && (
                 <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
                     <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[80vh] border border-slate-200">
                         <div className="bg-[#064E3B] px-5 py-4 flex justify-between items-center text-white">
                             <h3 className="font-extrabold text-sm">إسناد المقررات الدراسية</h3>
                             <button onClick={() => setShowAssignmentModal(false)} className="w-7 h-7 bg-white/10 rounded-lg flex items-center justify-center hover:bg-white/20"><svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg></button>
                         </div>
                         
                         <div className="flex-1 overflow-y-auto p-5 bg-slate-50/50 space-y-3">
                             {assignmentRows.map((row, index) => {
                                 const availableSubjects = getAvailableSubjectsForRow(row.id);
                                 const currentSub = allSubjects.find(s => s.id === row.subjectId);
                                 const displaySubjects = currentSub
                                     ? [currentSub, ...availableSubjects.filter(s => s.id !== currentSub.id)]
                                     : availableSubjects;

                                 return (
                                     <div key={row.id} className="bg-white p-3.5 rounded-xl border border-slate-200/80 flex flex-col md:flex-row gap-3 items-end md:items-center">
                                         <div className="w-6 h-6 rounded-lg bg-emerald-50 text-[#064E3B] flex items-center justify-center font-extrabold text-xs shrink-0 tabular-nums">
                                             {index + 1}
                                         </div>
                                         
                                         <div className="flex-1 w-full">
                                             <label className="block text-[10px] font-bold text-slate-500 mb-1">المقرر</label>
                                             <select 
                                                value={row.subjectId} 
                                                onChange={e => updateAssignmentRow(row.id, 'subjectId', e.target.value)}
                                                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:border-[#064E3B]"
                                             >
                                                 <option value="">— اختر المقرر —</option>
                                                 {displaySubjects.map((s, sIdx) => (
                                                     <option key={`${s.id}_${sIdx}`} value={s.id}>{s.name} ({s.sks} ساعات)</option>
                                                 ))}
                                             </select>
                                         </div>

                                         <div className="flex-1 w-full">
                                             <label className="block text-[10px] font-bold text-slate-500 mb-1">المدرس</label>
                                             <select 
                                                value={row.lecturerId} 
                                                onChange={e => updateAssignmentRow(row.id, 'lecturerId', e.target.value)}
                                                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:border-[#064E3B]"
                                             >
                                                 <option value="">— اختر المدرس —</option>
                                                 {allLecturers.map((l, lIdx) => (
                                                     <option key={`${l.id}_${lIdx}`} value={l.id}>{l.name}</option>
                                                 ))}
                                             </select>
                                         </div>

                                         <button onClick={() => removeAssignmentRow(row.id)} className="p-2 text-red-500 hover:bg-red-50 rounded-lg transition-colors" title="حذف">
                                             <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                         </button>
                                     </div>
                                 );
                             })}
                             
                             <button onClick={addAssignmentRow} className="w-full py-2.5 border border-dashed border-slate-300 rounded-xl text-slate-600 font-extrabold hover:border-[#064E3B] hover:text-[#064E3B] hover:bg-emerald-50/40 transition-all flex items-center justify-center gap-1.5 text-xs">
                                 <span>+ إضافة مقرر آخر</span>
                             </button>
                         </div>

                         <div className="p-4 border-t border-slate-100 flex justify-end gap-2 bg-white">
                             <button onClick={() => setShowAssignmentModal(false)} className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100">إلغاء</button>
                             <button onClick={handleBulkSaveAssignments} disabled={savingAssignments} className="bg-[#064E3B] hover:bg-emerald-800 text-white px-6 py-2 rounded-xl font-extrabold text-xs disabled:opacity-50">
                                 {savingAssignments ? 'جاري الحفظ...' : 'حفظ'}
                             </button>
                         </div>
                     </div>
                 </div>
             )}
             {editingSubject && (
                 <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
                     <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden border border-slate-200">
                         <div className="bg-[#064E3B] px-5 py-4 flex justify-between items-center text-white">
                             <div>
                                 <h3 className="font-extrabold text-sm">تعديل مدرس المقرر</h3>
                                 <p className="text-[11px] text-emerald-100 mt-0.5">{editingSubject.subjectName} — {editingSubject.className}</p>
                             </div>
                             <button onClick={() => setEditingSubject(null)} className="w-7 h-7 bg-white/10 rounded-lg flex items-center justify-center hover:bg-white/20">
                                 <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                             </button>
                         </div>

                         <div className="p-5 space-y-4">
                             <div>
                                 <label className="block text-xs font-extrabold text-slate-700 mb-1.5">
                                     المدرس الأساسي (الفصل الأول / العام)
                                 </label>
                                 <select
                                     value={editLecturerId}
                                     onChange={e => setEditLecturerId(e.target.value)}
                                     className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold outline-none focus:border-[#064E3B]"
                                 >
                                     <option value="">— اختر المدرس —</option>
                                     {allLecturers.map(l => (
                                         <option key={l.id} value={l.id}>{l.name}</option>
                                     ))}
                                 </select>
                                 {editingSubject.isMultiLecturerGroup && (
                                     <p className="text-[11px] text-emerald-700 font-bold mt-1">
                                         هذا المقرر موزع على مجموعات؛ يتولى المدرس الأساسي إعداد ورقة الاختبار الموحدة.
                                     </p>
                                 )}
                             </div>

                             <div>
                                 <label className="block text-xs font-extrabold text-slate-700 mb-1.5">
                                     مدرس بديل للفصل الثاني فقط <span className="text-slate-400 font-bold">(اختياري)</span>
                                 </label>
                                 <select
                                     value={editLecturerIdSem2}
                                     onChange={e => setEditLecturerIdSem2(e.target.value)}
                                     className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold outline-none focus:border-[#064E3B]"
                                 >
                                     <option value="">نفس مدرس الفصل الأول (الوضع الافتراضي)</option>
                                     {allLecturers.map(l => (
                                         <option key={l.id} value={l.id}>{l.name}</option>
                                     ))}
                                 </select>
                                 <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                                     اتركه على الوضع الافتراضي إذا كان نفس المدرس يدرّس طوال العام. عند تحديد مدرس بديل، سيختص مدرس الفصل الأول بدرجات واختبار الفصل الأول فقط، ومدرس الفصل الثاني بالفصل الثاني فقط.
                                 </p>
                             </div>
                         </div>

                         <div className="p-4 border-t border-slate-100 flex justify-end gap-2 bg-slate-50/50">
                             <button onClick={() => setEditingSubject(null)} className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200/60">إلغاء</button>
                             <button onClick={handleSaveEditSubject} disabled={savingEditSubject || !editLecturerId} className="bg-[#064E3B] hover:bg-emerald-800 text-white px-6 py-2 rounded-xl font-extrabold text-xs disabled:opacity-50">
                                 {savingEditSubject ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                             </button>
                         </div>
                     </div>
                 </div>
             )}
        </div>
    );
};

