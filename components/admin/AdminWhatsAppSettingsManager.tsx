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

export const AdminWhatsAppSettingsManager = ({ refreshKey }: { refreshKey?: number }) => {
    const [form, setForm] = useState<AdminWhatsAppSettings>(() => getAdminWhatsAppSettings());
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        setForm(getAdminWhatsAppSettings());
    }, [refreshKey]);

    const handleChange = (key: keyof Omit<AdminWhatsAppSettings, 'updatedAt'>, value: string) => {
        setForm(prev => ({ ...prev, [key]: value }));
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            const saved = await saveAdminWhatsAppSettings({
                adminPutraPhone: form.adminPutraPhone,
                adminPutriPhone: form.adminPutriPhone,
                adminSoalPutraPhone: form.adminSoalPutraPhone,
                adminSoalPutriPhone: form.adminSoalPutriPhone,
            });
            setForm(saved);
            showSuccess('تم حفظ أرقام واتساب الإدارة ومزامنتها بنجاح');
        } catch (err: any) {
            showError(err?.message || 'فشل حفظ أرقام الواتساب');
        } finally {
            setSaving(false);
        }
    };

    const fields: Array<{
        key: keyof Omit<AdminWhatsAppSettings, 'updatedAt'>;
        title: string;
        subtitle: string;
        badge: string;
        badgeClass: string;
        helper: string;
    }> = [
        {
            key: 'adminPutraPhone',
            title: 'مسؤول الدرجات (قسم البنين)',
            subtitle: 'Admin Nilai Putra',
            badge: 'الدرجات · البنين',
            badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            helper: 'يُوجَّه إليه المحاضر عند طلب فتح تعديل الدرجات أو التكميلي لفصول البنين.',
        },
        {
            key: 'adminPutriPhone',
            title: 'مسؤولة الدرجات (قسم البنات)',
            subtitle: 'Admin Nilai Putri',
            badge: 'الدرجات · البنات',
            badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
            helper: 'يُوجَّه إليها المحاضر لفصول البنات. إذا تُرك فارغاً يتم التحويل لرقم قسم البنين تلقائياً.',
        },
        {
            key: 'adminSoalPutraPhone',
            title: 'مسؤول الأسئلة والاختبارات (قسم البنين)',
            subtitle: 'Admin Soal Putra',
            badge: 'الأسئلة · البنين',
            badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
            helper: 'يُوجَّه إليه المحاضر عند طلب فتح تعديل أسئلة الاختبار النهائية لقسم البنين.',
        },
        {
            key: 'adminSoalPutriPhone',
            title: 'مسؤولة الأسئلة والاختبارات (قسم البنات)',
            subtitle: 'Admin Soal Putri',
            badge: 'الأسئلة · البنات',
            badgeClass: 'bg-purple-50 text-purple-700 border-purple-200',
            helper: 'يُوجَّه إليها المحاضر عند طلب فتح تعديل أسئلة الاختبار لقسم البنات. (إذا تُرك فارغاً يُستخدم رقم مسؤول الأسئلة للبنين).',
        },
    ];

    return (
        <form onSubmit={handleSave} className="space-y-4 sm:space-y-5">
            {/* Info Banner */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 text-[#064E3B] flex items-center justify-center shrink-0">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                        </svg>
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-sm sm:text-base font-extrabold text-slate-900">توجيه طلبات التعديل عبر واتساب</h3>
                        <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-relaxed">
                            أدخل الأرقام بصيغة دولية مثل <span dir="ltr" className="font-mono font-bold text-slate-700">6281234567890</span> أو <span dir="ltr" className="font-mono font-bold text-slate-700">081234567890</span> وسيتم تنسيقها تلقائياً عند الحفظ.
                        </p>
                    </div>
                </div>
                {form.updatedAt && (
                    <div className="text-[10px] sm:text-[11px] font-bold text-slate-400 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-1.5 self-start sm:self-center whitespace-nowrap">
                        آخر تحديث: {new Date(form.updatedAt).toLocaleDateString('ar-EG', { year: 'numeric', month: 'short', day: 'numeric' })}
                    </div>
                )}
            </div>

            {/* 4 Responsive Phone Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
                {fields.map(field => {
                    const rawVal = form[field.key] || '';
                    const normalized = normalizeWhatsAppPhone(rawVal);
                    return (
                        <div key={field.key} className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col justify-between gap-3">
                            <div className="space-y-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug">{field.title}</h4>
                                        <p className="text-[10px] sm:text-[11px] font-bold text-slate-400 mt-0.5">{field.subtitle}</p>
                                    </div>
                                    <span className={`px-2.5 py-1 rounded-lg border text-[10px] font-extrabold whitespace-nowrap shrink-0 ${field.badgeClass}`}>
                                        {field.badge}
                                    </span>
                                </div>

                                <div>
                                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">رقم الواتساب</label>
                                    <div className="relative">
                                        <input
                                            type="tel"
                                            inputMode="tel"
                                            dir="ltr"
                                            value={rawVal}
                                            onChange={e => handleChange(field.key, e.target.value)}
                                            placeholder="6281234567890"
                                            className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-slate-50/40 focus:bg-white focus:border-[#064E3B] focus:ring-2 focus:ring-emerald-500/15 outline-none font-mono font-bold text-sm text-slate-800 text-left transition-all"
                                        />
                                    </div>
                                    <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">{field.helper}</p>
                                </div>
                            </div>

                            <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-[10px] sm:text-[11px] font-mono text-slate-500 truncate" dir="ltr">
                                    {normalized ? `wa.me/${normalized}` : 'غير محدد (يستخدم الرقم الافتراضي)'}
                                </span>
                                {normalized && (
                                    <a
                                        href={`https://wa.me/${normalized}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-extrabold transition-colors whitespace-nowrap"
                                    >
                                        <span>اختبار الرابط</span>
                                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                        </svg>
                                    </a>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Save Action Footer */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-[11px] sm:text-xs font-bold text-slate-500">
                    سيتم تطبيق الأرقام الجديدة فوراً على روابط واتساب في بوابة المحاضرين (الدرجات والأسئلة).
                </p>
                <button
                    type="submit"
                    disabled={saving}
                    className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#064E3B] hover:bg-emerald-800 active:scale-[0.99] text-white font-extrabold text-xs sm:text-sm shadow-sm transition-all disabled:opacity-60 flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                >
                    {saving ? (
                        <>
                            <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                            </svg>
                            <span>جاري الحفظ...</span>
                        </>
                    ) : (
                        <>
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                            </svg>
                            <span>حفظ أرقام الواتساب</span>
                        </>
                    )}
                </button>
            </div>
        </form>
    );
};

