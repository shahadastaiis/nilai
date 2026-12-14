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

export const MasterSubjectManager = ({ refreshKey }: { refreshKey?: number }) => {
    const [subjects, setSubjects] = useState<MasterSubject[]>([]);
    const [importing, setImporting] = useState(false);
    const [editingSubject, setEditingSubject] = useState<MasterSubject | null>(null);
    
    useEffect(() => {
        getMasterSubjects().then(setSubjects);
    }, [refreshKey]);

    const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if(!file) return;

        setImporting(true);
        (async () => {
            try {
                const data = await readExcelFileToJson(file);
                const newSubs: MasterSubject[] = data
                    .map(row => ({
                        id: String(row['Code'] || row['id'] || row['رمز المادة'] || row['الرمز'] || '').trim(),
                        name: String(row['Name'] || row['name'] || row['اسم المادة'] || row['المقرر'] || '').trim(),
                        sks: Number(row['SKS'] || row['sks'] || row['الوحدات'] || row['الساعات'] || 0)
                    }))
                    .filter(s => s.id && s.name);
                if (newSubs.length > 0) {
                    await bulkCreateMasterSubjects(newSubs);
                    showSuccess(`تم استيراد ${newSubs.length} مقرر`);
                    getMasterSubjects().then(setSubjects);
                }
            } catch (err) {
                showError('فشل استيراد المقررات');
            } finally {
                setImporting(false);
                e.target.value = '';
            }
        })();
    };

    const handleSaveSubjectEdit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingSubject) return;
        try {
            await updateMasterSubject(editingSubject);
            showSuccess('تم تحديث بيانات المقرر بنجاح');
            getMasterSubjects().then(setSubjects);
            setEditingSubject(null);
        } catch (err: any) {
            showError(err.message || 'فشل تحديث بيانات المقرر');
        }
    };

    const downloadTemplate = async () => {
        const data = [
            { 'رمز المادة': 'ARB101', 'اسم المادة': 'اللغة العربية', 'الوحدات': 2 }
        ];
        await exportJsonToExcelFile(data, "نموذج", "نموذج_المقررات.xlsx");
    };

    return (
        <div className="space-y-4">
            <div className="flex justify-between items-center bg-white p-4 rounded-2xl shadow-2xs border border-slate-200/80">
                 <div className="flex items-center gap-2">
                     <h3 className="text-sm md:text-base font-extrabold text-slate-900">قائمة المقررات</h3>
                     <span className="text-xs font-bold bg-slate-100 text-slate-600 px-2.5 py-0.5 rounded-lg tabular-nums">{subjects.length}</span>
                 </div>
                 <div className="flex gap-2">
                     <button onClick={downloadTemplate} disabled={importing} className="px-3.5 py-2 text-[#064E3B] bg-emerald-50 border border-emerald-200/70 hover:bg-emerald-100 rounded-xl font-extrabold text-xs transition-colors disabled:opacity-50">
                         نموذج
                     </button>
                     <label className={`bg-[#064E3B] text-white px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer hover:bg-emerald-800 transition-all flex items-center gap-2 shadow-xs ${importing ? 'opacity-70 cursor-not-allowed' : ''}`}>
                        {importing ? 'جاري الرفع...' : 'استيراد'}
                        <input type="file" hidden accept=".xlsx" onChange={handleImport} disabled={importing} />
                    </label>
                 </div>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {subjects.map((s, idx) => (
                    <div key={`${s.id}_${idx}`} className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs hover:border-emerald-500/40 transition-all flex justify-between items-center gap-2 group">
                        <div className="min-w-0">
                            <h3 className="font-extrabold text-slate-900 text-sm group-hover:text-[#064E3B] transition-colors truncate" title={s.name}>{s.name}</h3>
                            {s.id && s.id.trim() !== s.name.trim() && (
                                <span className="text-[11px] font-mono tabular-nums text-slate-400 block mt-0.5">{s.id}</span>
                            )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[11px] text-[#064E3B] bg-emerald-50 border border-emerald-200/60 px-2.5 py-0.5 rounded-md font-bold tabular-nums">{s.sks} ساعات</span>
                            <button 
                                onClick={() => setEditingSubject({ ...s })}
                                className="text-slate-400 hover:text-[#064E3B] bg-slate-50 hover:bg-emerald-50 p-1.5 rounded-lg transition-colors border border-slate-200/80"
                                title="تعديل"
                            >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                </svg>
                            </button>
                        </div>
                    </div>
                ))}
            </div>

            {/* EDIT SUBJECT MODAL */}
            {editingSubject && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs" dir="rtl">
                    <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200">
                        <div className="flex items-center justify-between pb-3.5 border-b border-slate-100">
                            <h3 className="text-base font-extrabold text-slate-900">تعديل بيانات المقرر</h3>
                            <button onClick={() => setEditingSubject(null)} className="text-slate-400 hover:text-slate-600 p-1 rounded-lg">
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                        </div>
                        <form onSubmit={handleSaveSubjectEdit} className="mt-4 space-y-3.5">
                            <div>
                                <label className="block text-xs font-bold text-slate-600 mb-1">رمز المقرر</label>
                                <input 
                                    type="text" 
                                    disabled 
                                    value={editingSubject.id} 
                                    className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-mono tabular-nums text-slate-500 cursor-not-allowed"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-slate-600 mb-1">اسم المقرر</label>
                                <input 
                                    type="text" 
                                    required 
                                    value={editingSubject.name} 
                                    onChange={e => setEditingSubject({ ...editingSubject, name: e.target.value })}
                                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-[#064E3B]"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-slate-600 mb-1">الساعات المعتمدة</label>
                                <input 
                                    type="number" 
                                    min="1"
                                    max="10"
                                    required 
                                    value={editingSubject.sks} 
                                    onChange={e => setEditingSubject({ ...editingSubject, sks: parseInt(e.target.value, 10) || 0 })}
                                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold tabular-nums text-slate-800 focus:outline-none focus:border-[#064E3B]"
                                />
                            </div>
                            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                                <button 
                                    type="button" 
                                    onClick={() => setEditingSubject(null)}
                                    className="px-4 py-2 bg-slate-100 text-slate-600 hover:bg-slate-200 rounded-xl text-xs font-bold transition-colors"
                                >
                                    إلغاء
                                </button>
                                <button 
                                    type="submit"
                                    className="px-5 py-2 bg-[#064E3B] text-white hover:bg-emerald-800 rounded-xl text-xs font-extrabold shadow-xs transition-all"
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

