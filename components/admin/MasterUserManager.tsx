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
import { readExcelFileToJson, exportJsonToExcelFile } from '../../utils/excelHelper';

export const MasterUserManager = ({ role, isFemaleAdmin, refreshKey }: { role: Role, isFemaleAdmin?: boolean, refreshKey?: number }) => {
    const [users, setUsers] = useState<User[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [importing, setImporting] = useState(false);
    const [editingUser, setEditingUser] = useState<User | null>(null);
    
    useEffect(() => {
        getAdminData().then(d => {
            let list = role === Role.STUDENT ? d.students : d.lecturers;
            if (isFemaleAdmin) {
                list = list.filter(u => u.gender === 'FEMALE');
            }
            setUsers(list);
        });
    }, [role, isFemaleAdmin, refreshKey]);

    const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if(!file) return;

        setImporting(true);
        (async () => {
            try {
                const data = await readExcelFileToJson(file);
                const newUsers: User[] = data
                    .map(row => ({
                        id: String(row['ID'] || row['id'] || row['الرقم'] || '').trim(),
                        name: String(row['Name'] || row['name'] || row['الاسم'] || '').trim(),
                        role: role,
                        gender: isFemaleAdmin ? 'FEMALE' as const : normalizeGender(row['Gender'] || row['gender'] || row['الجنس']),
                        status: UserStatus.ACTIVE
                    }))
                    .filter(u => u.id && u.name);

                if (newUsers.length > 0) {
                    await bulkCreateUsers(newUsers);
                    showSuccess(`تم استيراد ${newUsers.length} سجل بنجاح`);
                    const d = await getAdminData();
                    let list = role === Role.STUDENT ? d.students : d.lecturers;
                    if (isFemaleAdmin) list = list.filter(u => u.gender === 'FEMALE');
                    setUsers(list);
                }
            } catch (err) {
                showError('فشل استيراد الملف، تأكد من صحة التنسيق');
            } finally {
                setImporting(false);
                e.target.value = '';
            }
        })();
    };

    const handleSaveEdit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingUser) return;
        const cleanNewPass = (editingUser.password || '').trim();
        if (cleanNewPass !== '' && cleanNewPass.length < 8) {
            showError('كلمة المرور المؤقتة يجب أن تتكون من 8 خانات على الأقل.');
            return;
        }
        try {
            await updateUser({
                ...editingUser,
                password: cleanNewPass
            });
            showSuccess(cleanNewPass ? 'تم تحديث البيانات وتعيين كلمة المرور المؤقتة بنجاح' : 'تم تحديث البيانات بنجاح');
            const d = await getAdminData();
            let list = role === Role.STUDENT ? d.students : d.lecturers;
            if (isFemaleAdmin) list = list.filter(u => u.gender === 'FEMALE');
            setUsers(list);
            setEditingUser(null);
        } catch (err: any) {
            showError(err.message || 'فشل تحديث البيانات');
        }
    };

    const generateTempPasswordFor = (userId: string): string => {
        const cleanId = String(userId || '').replace(/\s+/g, '');
        const candidate = `Stai${cleanId || '2026'}`;
        if (candidate.length >= 8 && /[0-9]/.test(candidate)) return candidate;
        return `${candidate}2026`.slice(0, Math.max(8, candidate.length + 4));
    };

    const downloadTemplate = async () => {
        const data = [
            { 'الرقم': '1001', 'الاسم': 'الاسم الثلاثي', 'الجنس': 'ذكر' }
        ];
        await exportJsonToExcelFile(
            data,
            "نموذج",
            `${role === Role.STUDENT ? 'نموذج_الطلاب' : 'نموذج_المدرسين'}.xlsx`
        );
    };

    const filteredUsers = users.filter(u => 
        u.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
        u.id.includes(searchTerm)
    );

    const canAdminResetPassword = !isFemaleAdmin || role === Role.STUDENT;

    return (
        <div className="space-y-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3">
                 <div className="relative flex-1 max-w-md">
                     <input 
                        type="text" 
                        placeholder={role === Role.STUDENT ? "بحث بالاسم أو الرقم الأكاديمي..." : "بحث بالاسم أو الرقم الوظيفي..."}
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        className="w-full pl-4 pr-10 py-2 bg-slate-50 border border-slate-200/80 rounded-xl focus:bg-white focus:ring-2 focus:ring-emerald-500/15 focus:border-[#064E3B] outline-none transition-all text-xs font-bold text-slate-800"
                     />
                     <svg className="absolute right-3.5 top-2.5 w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                 </div>

                 <div className="flex items-center justify-between md:justify-end gap-2">
                     <span className="text-xs font-bold text-slate-500 bg-slate-100 px-3 py-1.5 rounded-xl tabular-nums">
                         الإجمالي: {filteredUsers.length}
                     </span>
                     <button onClick={downloadTemplate} disabled={importing} className="px-3.5 py-2 text-[#064E3B] bg-emerald-50 border border-emerald-200/70 hover:bg-emerald-100 rounded-xl font-extrabold text-xs transition-colors disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                         <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                         <span>نموذج</span>
                     </button>
                     <label className={`bg-[#064E3B] text-white px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer hover:bg-emerald-800 transition-all flex items-center gap-1.5 shadow-xs whitespace-nowrap ${importing ? 'opacity-70 cursor-not-allowed' : ''}`}>
                        {importing ? (
                            <svg className="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                        ) : (
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" /></svg>
                        )}
                        <span>{importing ? 'جاري الرفع...' : 'استيراد'}</span>
                        <input type="file" hidden accept=".xlsx" onChange={handleImport} disabled={importing} />
                    </label>
                 </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px] text-right text-xs">
                        <thead className="bg-slate-50/80 text-slate-500 font-extrabold border-b border-slate-200/70">
                            <tr>
                                <th className="py-3.5 px-4">{role === Role.STUDENT ? 'الرقم الأكاديمي' : 'الرقم الوظيفي'}</th>
                                <th className="py-3.5 px-4">الاسم الكامل</th>
                                <th className="py-3.5 px-4">الجنس</th>
                                <th className="py-3.5 px-4">الحالة</th>
                                <th className="py-3.5 px-4 text-center w-20">تعديل</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {filteredUsers.map(u => (
                                <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                                    <td className="py-3 px-4 font-mono tabular-nums text-[#064E3B] font-bold">{u.id}</td>
                                    <td className="py-3 px-4 font-bold text-slate-900">{u.name}</td>
                                    <td className="py-3 px-4">
                                        <span className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold inline-flex items-center ${u.gender === 'MALE' ? 'bg-blue-50 text-blue-700' : 'bg-pink-50 text-pink-700'}`}>
                                            {u.gender === 'MALE' ? 'ذكر' : 'أنثى'}
                                        </span>
                                    </td>
                                    <td className="py-3 px-4">
                                        <span className="bg-emerald-50 text-emerald-700 px-2.5 py-0.5 rounded-md text-[11px] font-bold">نشط</span>
                                    </td>
                                    <td className="py-3 px-4 text-center">
                                        <button 
                                            onClick={() => setEditingUser({ ...u, password: '' })}
                                            className="text-slate-400 hover:text-[#064E3B] bg-slate-50 hover:bg-emerald-50 p-1.5 rounded-lg transition-colors border border-slate-200/80 cursor-pointer"
                                            title="تعديل وإعادة تعيين كلمة المرور"
                                        >
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                            </svg>
                                        </button>
                                    </td>
                                </tr>
                            ))}
                            {filteredUsers.length === 0 && (
                                <tr>
                                    <td colSpan={5} className="p-10 text-center text-slate-400 font-bold">لا توجد سجلات مطابقة</td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* EDIT USER MODAL */}
            {editingUser && (
                <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 backdrop-blur-xs" dir="rtl">
                    <div className="bg-white rounded-t-3xl sm:rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200">
                        <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden" />
                        <div className="flex items-center justify-between pb-3.5 border-b border-slate-100">
                            <h3 className="text-base font-extrabold text-slate-900">
                                تعديل بيانات {role === Role.STUDENT ? 'الطالب' : 'المدرس'}
                            </h3>
                            <button onClick={() => setEditingUser(null)} className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer">
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                        </div>
                        <form onSubmit={handleSaveEdit} className="mt-4 space-y-3.5">
                            <div>
                                <label className="block text-xs font-bold text-slate-600 mb-1">{role === Role.STUDENT ? 'الرقم الأكاديمي' : 'الرقم الوظيفي'}</label>
                                <input 
                                    type="text" 
                                    disabled 
                                    value={editingUser.id} 
                                    className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-mono tabular-nums text-slate-500 cursor-not-allowed"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-slate-600 mb-1">الاسم الكامل</label>
                                <input 
                                    type="text" 
                                    required 
                                    value={editingUser.name} 
                                    onChange={e => setEditingUser({ ...editingUser, name: e.target.value })}
                                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-[#064E3B]"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-slate-600 mb-1">الجنس</label>
                                <select 
                                    value={editingUser.gender} 
                                    onChange={e => setEditingUser({ ...editingUser, gender: e.target.value as any })}
                                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-[#064E3B]"
                                >
                                    {!isFemaleAdmin && <option value="MALE">ذكر</option>}
                                    <option value="FEMALE">أنثى</option>
                                </select>
                            </div>
                            {canAdminResetPassword && (
                                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-2">
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                        <label className="block text-xs font-bold text-slate-700">إعادة تعيين كلمة المرور (اختياري)</label>
                                        <button
                                            type="button"
                                            onClick={() => setEditingUser({ ...editingUser, password: generateTempPasswordFor(editingUser.id) })}
                                            className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#064E3B] border border-emerald-200 text-[11px] font-extrabold transition-colors cursor-pointer whitespace-nowrap"
                                        >
                                            تعيين كلمة مؤقتة تلقائياً
                                        </button>
                                    </div>
                                    <input 
                                        type="text" 
                                        value={editingUser.password || ''} 
                                        onChange={e => setEditingUser({ ...editingUser, password: e.target.value })}
                                        placeholder="اتركه فارغاً للإبقاء على كلمة المرور الحالية"
                                        dir="ltr"
                                        minLength={8}
                                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono tabular-nums font-bold text-slate-800 text-left focus:outline-none focus:border-[#064E3B]"
                                    />
                                    <p className="text-[10px] font-bold text-slate-500 leading-relaxed">
                                        عند إدخال كلمة مرور جديدة (8 خانات فأكثر)، سيُلزم النظام صاحب الحساب بتعيين كلمة مرور خاصة به فور تسجيل دخوله القادم.
                                    </p>
                                </div>
                            )}
                            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                                <button 
                                    type="button" 
                                    onClick={() => setEditingUser(null)}
                                    className="px-4 py-2 bg-slate-100 text-slate-600 hover:bg-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                                >
                                    إلغاء
                                </button>
                                <button 
                                    type="submit"
                                    className="px-5 py-2 bg-[#064E3B] text-white hover:bg-emerald-800 rounded-xl text-xs font-extrabold shadow-xs transition-all cursor-pointer"
                                >
                                    حفظ
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

