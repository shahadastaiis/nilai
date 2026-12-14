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
import { loadExcelJS } from '../../utils/excelHelper';

interface KhsStudentEnrollmentItem {
    student: User;
    classObj: Class;
    enrollmentId: string;
    totalAcademicYearsCount: number;
    hasRepeatedClass: boolean;
}

const formatAcademicScore = (val: number | null | undefined, maxDecimals = 1): string => {
    if (val === null || val === undefined || isNaN(val)) return '—';
    const rounded = Number(val.toFixed(maxDecimals));
    return String(rounded).replace('.', ',');
};

export const KhsManager = ({
    yearId,
    years,
    onYearChange,
    refreshKey,
    isFemaleAdmin
}: {
    yearId: string;
    years: AcademicYear[];
    onYearChange: (yrId: string) => void;
    refreshKey: number;
    isFemaleAdmin?: boolean;
}) => {
    // Mode tampilan: 'YEAR_KHS' (KHS berdasarkan Tahun Akademik & Kelas) atau 'HISTORY' (Riwayat Nilai Akademik Mahasiswa lintas tahun)
    const [activeView, setActiveView] = useState<'YEAR_KHS' | 'HISTORY'>('YEAR_KHS');
    const [selectedClassId, setSelectedClassId] = useState<string>('ALL');
    const [classesInYear, setClassesInYear] = useState<Class[]>([]);
    const [enrolledItems, setEnrolledItems] = useState<KhsStudentEnrollmentItem[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedStudentId, setSelectedStudentId] = useState<string>('');

    // Data untuk KHS Tahun Akademik yang dipilih
    const [yearGrades, setYearGrades] = useState<StudentGradeView[]>([]);
    const [loadingYearKhs, setLoadingYearKhs] = useState(false);

    // Data untuk Halaman Riwayat Nilai Akademik Mahasiswa (lintas seluruh tahun akademik)
    const [academicHistory, setAcademicHistory] = useState<StudentAcademicHistory | null>(null);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [showSemesterBreakdown, setShowSemesterBreakdown] = useState(false);

    // State Download PDF KHS
    const [downloadingPdf, setDownloadingPdf] = useState<'SEM1' | 'SEM2' | 'YEARLY' | null>(null);
    const [showDownloadMenu, setShowDownloadMenu] = useState(false);

    // Urutkan daftar tahun akademik
    const sortedYears = useMemo(() => {
        return [...years].sort((a, b) => compareAcademicYearsAsc(b, a));
    }, [years]);

    // 1. Muat daftar kelas ketika Tahun Akademik berubah
    useEffect(() => {
        if (!yearId) {
            setClassesInYear([]);
            return;
        }
        getClassesByYear(yearId).then(clsList => {
            const filtered = isFemaleAdmin ? clsList.filter(c => normalizeGender(c.gender) === 'FEMALE') : clsList;
            setClassesInYear(filtered);
            setSelectedClassId(prev => {
                if (prev === 'ALL') return 'ALL';
                return filtered.some(c => c.id === prev) ? prev : 'ALL';
            });
        });
    }, [yearId, refreshKey, isFemaleAdmin]);

    // 2. Muat daftar mahasiswa berdasarkan Tahun Akademik & Kelas yang dipilih
    useEffect(() => {
        if (!yearId) {
            setEnrolledItems([]);
            return;
        }
        const targetClassId = selectedClassId === 'ALL' ? undefined : selectedClassId;
        getKhsEnrolledStudents(yearId, targetClassId, isFemaleAdmin).then(items => {
            setEnrolledItems(items);
            if (items.length > 0) {
                setSelectedStudentId(prev => (items.some(i => i.student.id === prev) ? prev : items[0].student.id));
            } else {
                setSelectedStudentId('');
            }
        });
    }, [yearId, selectedClassId, refreshKey, isFemaleAdmin]);

    // Filter mahasiswa berdasarkan pencarian Nama atau NIM
    const filteredEnrolledItems = useMemo(() => {
        const term = searchTerm.trim().toLowerCase();
        if (!term) return enrolledItems;
        return enrolledItems.filter(
            item =>
                item.student.name.toLowerCase().includes(term) ||
                item.student.id.toLowerCase().includes(term)
        );
    }, [enrolledItems, searchTerm]);

    // Mahasiswa yang sedang dipilih
    const selectedEnrolledItem = useMemo(() => {
        return enrolledItems.find(i => i.student.id === selectedStudentId) || null;
    }, [enrolledItems, selectedStudentId]);

    // 3. Muat data KHS khusus Tahun Akademik & Kelas yang dipilih + data Riwayat Akademik Lengkap
    useEffect(() => {
        if (!selectedStudentId || !yearId) {
            setYearGrades([]);
            setAcademicHistory(null);
            return;
        }

        let cancelled = false;
        setLoadingYearKhs(true);
        setLoadingHistory(true);

        const specificClassId = selectedEnrolledItem?.classObj.id || (selectedClassId !== 'ALL' ? selectedClassId : undefined);

        // Ambil nilai KHS murni untuk Tahun Akademik & Kelas yang sedang dipilih
        getStudentGrades(selectedStudentId, yearId, specificClassId).then(gradesData => {
            if (!cancelled) {
                setYearGrades(gradesData);
                setLoadingYearKhs(false);
            }
        });

        // Ambil seluruh Riwayat Nilai Akademik Mahasiswa lintas tahun akademik
        getStudentAcademicHistory(selectedStudentId).then(histData => {
            if (!cancelled) {
                setAcademicHistory(histData);
                setLoadingHistory(false);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [selectedStudentId, yearId, selectedEnrolledItem?.classObj.id, selectedClassId, refreshKey]);

    // Statistik KHS untuk Tahun Akademik yang dipilih (tidak menganggap nilai kosong sebagai 0)
    const yearKhsStats = useMemo(() => {
        const gradedSubjects = yearGrades.filter(g => g.hasGrade);
        const sem1Graded = yearGrades.filter(g => g.hasSem1);
        const sem2Graded = yearGrades.filter(g => g.hasSem2);

        const sem1Avg =
            sem1Graded.length > 0
                ? sem1Graded.reduce((acc, g) => acc + g.sem1_total, 0) / sem1Graded.length
                : null;
        const sem2Avg =
            sem2Graded.length > 0
                ? sem2Graded.reduce((acc, g) => acc + g.sem2_total, 0) / sem2Graded.length
                : null;

        // Hitung rata-rata per mata kuliah yang sudah memiliki nilai pada tahun akademik ini
        const subjectAvgs: number[] = gradedSubjects.map(g => {
            if (g.hasSem1 && g.hasSem2) return (g.sem1_total + g.sem2_total) / 2;
            if (g.hasSem1 && !g.hasSem2) return g.status === GradeStatus.PUBLISHED ? (g.sem1_total + g.sem2_total) / 2 : g.sem1_total;
            if (!g.hasSem1 && g.hasSem2) return g.status === GradeStatus.PUBLISHED ? (g.sem1_total + g.sem2_total) / 2 : g.sem2_total;
            return g.final_average;
        });

        const yearlyAvg =
            subjectAvgs.length > 0
                ? subjectAvgs.reduce((acc, v) => acc + v, 0) / subjectAvgs.length
                : null;

        return {
            totalSubjects: yearGrades.length,
            gradedCount: gradedSubjects.length,
            sem1Avg,
            sem2Avg,
            yearlyAvg,
            predicate: getAcademicPredicate(yearlyAvg)
        };
    }, [yearGrades]);

    // Handler Download PDF KHS Mahasiswa (untuk Tahun Akademik yang sedang dipilih)
    const handleDownloadStudentPdf = async (pdfType: 'SEM1' | 'SEM2' | 'YEARLY') => {
        setShowDownloadMenu(false);
        if (!selectedStudentId || !yearId) return;
        setDownloadingPdf(pdfType);
        try {
            const { base64, filename } = await generatePdf(selectedStudentId, pdfType, yearId);
            const byteCharacters = atob(base64);
            const byteNumbers = new Array(byteCharacters.length);
            for (let i = 0; i < byteCharacters.length; i++) {
                byteNumbers[i] = byteCharacters.charCodeAt(i);
            }
            const byteArray = new Uint8Array(byteNumbers);
            const blob = new Blob([byteArray], { type: 'application/pdf' });

            const link = document.createElement('a');
            const url = URL.createObjectURL(blob);
            link.href = url;
            link.download = filename || `KHS_${pdfType}_${selectedStudentId}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            showSuccess('تم تحميل كشف الدرجات (PDF) بنجاح');
        } catch (err: any) {
            showError(err?.message || 'فشل إنشاء ملف PDF من الخادم');
        } finally {
            setDownloadingPdf(null);
        }
    };

    // Handler Export Excel untuk Riwayat Nilai Akademik Mahasiswa
    const handleExportHistoryExcel = async () => {
        if (!academicHistory || academicHistory.subjectRows.length === 0) return;
        try {
            const ExcelJS = await loadExcelJS();
            const wb = new ExcelJS.Workbook();
            const ws = wb.addWorksheet('Riwayat Nilai Akademik', {
                views: [{ rightToLeft: true }]
            });

            // Judul & Identitas Mahasiswa
            ws.addRow(['سجل التاريخ الأكاديمي الشامل للطالب (Riwayat Nilai Akademik Mahasiswa)']);
            ws.addRow(['اسم الطالب (Nama)', academicHistory.student.name]);
            ws.addRow(['الرقم الأكاديمي (NIM)', academicHistory.student.id]);
            ws.addRow(['إجمالي الأعوام الدراسية (Total Tahun Akademik)', academicHistory.totalAcademicYears]);
            ws.addRow([]);

            // Baris Header 1: No | Nama Mata Kuliah | Tahun Akademik ... | Rata-rata
            const headerRow1 = [
                'الرقم (No)',
                'المقرر الدراسي (Nama Mata Kuliah)',
                ...academicHistory.yearColumns.map(col => col.academicYearName),
                'المعدل (Rata-rata)'
            ];
            ws.addRow(headerRow1);

            // Baris Header 2: Keterangan Kelas & Status Mengulang
            const headerRow2 = [
                '',
                'الفصل الدراسي (Keterangan Kelas)',
                ...academicHistory.yearColumns.map(col =>
                    col.isRepeatedLater
                        ? `${col.className} (راسب - معيد للفصل / Tidak Lulus - Mengulang)`
                        : col.isRepeatAttempt
                        ? `${col.className} (سنة الإعادة / Mengulang)`
                        : col.className
                ),
                ''
            ];
            ws.addRow(headerRow2);

            // Baris Data Mata Kuliah
            academicHistory.subjectRows.forEach((row, idx) => {
                const rowVals: any[] = [
                    idx + 1,
                    row.subjectName,
                    ...academicHistory.yearColumns.map(col => {
                        const cell = row.cellsByEnrollmentId[col.enrollmentId];
                        if (!cell || !cell.enrolledInSubject || !cell.hasGrade || cell.finalScore === null) {
                            return '—';
                        }
                        const formatted = formatAcademicScore(cell.finalScore, 1);
                        return cell.isExcludedDueToRepeat ? `${formatted} (لا تُحسب - معيد)` : formatted;
                    }),
                    formatAcademicScore(row.averageScore, 1)
                ];
                ws.addRow(rowVals);
            });

            // Baris Paling Bawah: Rata-rata Keseluruhan
            const footerRow = [
                '',
                'المعدل العام لجميع المقررات (Rata-rata Keseluruhan)',
                ...academicHistory.yearColumns.map(col => formatAcademicScore(col.yearAverage, 1)),
                formatAcademicScore(academicHistory.overallAverage, 2)
            ];
            ws.addRow(footerRow);

            const buffer = await wb.xlsx.writeBuffer();
            const blob = new Blob([buffer], {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Riwayat_Akademik_${academicHistory.student.id}_${academicHistory.student.name}.xlsx`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            showSuccess('تم تصدير سجل التاريخ الأكاديمي بنجاح');
        } catch (e) {
            showError('فشل تصدير ملف Excel');
        }
    };

    const currentYearName = useMemo(() => {
        return years.find(y => y.id === yearId)?.name || yearId;
    }, [years, yearId]);

    // Hitung jumlah mahasiswa per kelas pada tahun akademik yang dipilih
    const classStudentCounts = useMemo(() => {
        const map: { [classId: string]: number } = {};
        enrolledItems.forEach(item => {
            map[item.classObj.id] = (map[item.classObj.id] || 0) + 1;
        });
        return map;
    }, [enrolledItems]);

    const [studentDropdownOpen, setStudentDropdownOpen] = useState(false);

    // Navigasi Cepat Mahasiswa Sebelumnya / Berikutnya di dalam filter saat ini
    const currentStudentIndex = useMemo(() => {
        return filteredEnrolledItems.findIndex(i => i.student.id === selectedStudentId);
    }, [filteredEnrolledItems, selectedStudentId]);

    const handlePrevStudent = () => {
        if (currentStudentIndex > 0) {
            setSelectedStudentId(filteredEnrolledItems[currentStudentIndex - 1].student.id);
        }
    };

    const handleNextStudent = () => {
        if (currentStudentIndex >= 0 && currentStudentIndex < filteredEnrolledItems.length - 1) {
            setSelectedStudentId(filteredEnrolledItems[currentStudentIndex + 1].student.id);
        }
    };

    return (
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-visible">
            {/* ===================================================================== */}
            {/* 1. COMPACT SINGLE-ROW FILTER & STUDENT COMMAND BAR                    */}
            {/* ===================================================================== */}
            <div className="p-3 sm:p-4 bg-slate-50/70 border-b border-slate-200/80 rounded-t-2xl">
                <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
                    {/* Group 1: Tahun Akademik & Kelas (Side-by-side even on mobile) */}
                    <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
                        {/* Select Tahun Akademik */}
                        <div className="relative min-w-0 sm:w-44">
                            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-[#064E3B]">
                                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                </svg>
                            </div>
                            <select
                                value={yearId}
                                onChange={e => onYearChange(e.target.value)}
                                aria-label="العام الدراسي"
                                title="العام الدراسي"
                                className="w-full h-10 appearance-none bg-white hover:bg-slate-50 focus:bg-white border border-slate-200/90 hover:border-slate-300 rounded-xl pr-9 pl-7 text-xs font-extrabold text-[#064E3B] outline-none focus:ring-2 focus:ring-emerald-500/15 focus:border-[#064E3B] transition-all cursor-pointer tabular-nums truncate"
                            >
                                {sortedYears.map(y => (
                                    <option key={y.id} value={y.id}>
                                        {y.name} {y.isActive ? '•' : ''}
                                    </option>
                                ))}
                            </select>
                            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-slate-400">
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </div>
                        </div>

                        {/* Select Kelas */}
                        <div className="relative min-w-0 sm:w-48">
                            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400">
                                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                                </svg>
                            </div>
                            <select
                                value={selectedClassId}
                                onChange={e => setSelectedClassId(e.target.value)}
                                aria-label="الفصل الدراسي"
                                title="الفصل الدراسي"
                                className="w-full h-10 appearance-none bg-white hover:bg-slate-50 focus:bg-white border border-slate-200/90 hover:border-slate-300 rounded-xl pr-9 pl-7 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-500/15 focus:border-[#064E3B] transition-all cursor-pointer truncate"
                            >
                                <option value="ALL">كل الفصول ({enrolledItems.length})</option>
                                {classesInYear.map(c => (
                                    <option key={c.id} value={c.id}>
                                        {c.name} ({classStudentCounts[c.id] || 0})
                                    </option>
                                ))}
                            </select>
                            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-slate-400">
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </div>
                        </div>
                    </div>

                    {/* Divider on Desktop */}
                    <div className="hidden lg:block w-px h-6 bg-slate-200/90 shrink-0" />

                    {/* Group 2: Student Searchable Picker + Prev/Next Icon Buttons */}
                    <div className="flex items-center gap-1.5 flex-1 min-w-0 relative">
                        <div className="relative flex-1 min-w-0">
                            <button
                                type="button"
                                onClick={() => setStudentDropdownOpen(prev => !prev)}
                                className={`w-full h-10 px-3 rounded-xl border text-right transition-all flex items-center justify-between gap-2 cursor-pointer ${
                                    studentDropdownOpen
                                        ? 'bg-white border-[#064E3B] ring-2 ring-emerald-500/15 shadow-sm'
                                        : 'bg-white hover:bg-slate-50 border-slate-200/90 hover:border-slate-300'
                                }`}
                            >
                                {selectedEnrolledItem ? (
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                        <svg className="w-4 h-4 text-[#064E3B] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                        </svg>
                                        <span className="font-extrabold text-xs sm:text-sm text-slate-900 truncate">
                                            {selectedEnrolledItem.student.name}
                                        </span>
                                        <span className="font-mono tabular-nums text-[11px] font-bold text-[#064E3B] bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200/60 shrink-0">
                                            {selectedEnrolledItem.student.id}
                                        </span>
                                        <span className="hidden md:inline text-[11px] font-medium text-slate-400 truncate">
                                            · {selectedEnrolledItem.classObj.name}
                                        </span>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-2 text-xs font-bold text-slate-400">
                                        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                        </svg>
                                        <span>اختر طالباً...</span>
                                    </div>
                                )}

                                <div className="flex items-center gap-2 shrink-0">
                                    {filteredEnrolledItems.length > 0 && (
                                        <span className="text-[10px] font-mono font-bold text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded tabular-nums">
                                            {currentStudentIndex + 1}/{filteredEnrolledItems.length}
                                        </span>
                                    )}
                                    <svg
                                        className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                                            studentDropdownOpen ? 'rotate-180 text-[#064E3B]' : ''
                                        }`}
                                        fill="none"
                                        viewBox="0 0 24 24"
                                        stroke="currentColor"
                                    >
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M19 9l-7 7-7-7" />
                                    </svg>
                                </div>
                            </button>

                            {/* Floating Searchable Student Dropdown Popover */}
                            {studentDropdownOpen && (
                                <>
                                    <div
                                        className="fixed inset-0 z-30"
                                        onClick={() => setStudentDropdownOpen(false)}
                                    />
                                    <div className="absolute right-0 left-0 top-11 z-40 bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden animate-fade-in">
                                        <div className="p-2.5 bg-slate-50/90 border-b border-slate-100">
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    autoFocus
                                                    placeholder="بحث بالاسم أو الرقم الأكاديمي (NIM)..."
                                                    value={searchTerm}
                                                    onChange={e => setSearchTerm(e.target.value)}
                                                    className="w-full h-9 pl-8 pr-9 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-[#064E3B] focus:ring-2 focus:ring-emerald-500/15 transition-all"
                                                />
                                                <svg
                                                    className="absolute right-3 top-2.5 w-4 h-4 text-slate-400 pointer-events-none"
                                                    fill="none"
                                                    viewBox="0 0 24 24"
                                                    stroke="currentColor"
                                                >
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                                </svg>
                                                {searchTerm && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setSearchTerm('')}
                                                        className="absolute left-2.5 top-2 w-5 h-5 rounded-full text-slate-400 hover:text-red-600 flex items-center justify-center cursor-pointer"
                                                        title="مسح"
                                                    >
                                                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                                        </svg>
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100/80 custom-scrollbar p-1.5">
                                            {filteredEnrolledItems.map(item => {
                                                const isSelected = selectedStudentId === item.student.id;
                                                return (
                                                    <button
                                                        key={item.student.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedStudentId(item.student.id);
                                                            setStudentDropdownOpen(false);
                                                        }}
                                                        className={`w-full px-3 py-2 rounded-xl text-right transition-colors flex items-center justify-between gap-2.5 cursor-pointer ${
                                                            isSelected
                                                                ? 'bg-emerald-50/90 text-[#064E3B]'
                                                                : 'hover:bg-slate-50 text-slate-800'
                                                        }`}
                                                    >
                                                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                                            <span
                                                                className={`w-7 h-7 rounded-lg text-xs font-extrabold flex items-center justify-center shrink-0 ${
                                                                    isSelected
                                                                        ? 'bg-[#064E3B] text-white'
                                                                        : 'bg-slate-100 text-slate-600'
                                                                }`}
                                                            >
                                                                {item.student.name.charAt(0)}
                                                            </span>
                                                            <div className="min-w-0 flex-1">
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="font-extrabold text-xs truncate">
                                                                        {item.student.name}
                                                                    </span>
                                                                    {item.hasRepeatedClass && (
                                                                        <span className="text-[9px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200/70">
                                                                            معيد
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mt-0.5">
                                                                    <span className="font-mono tabular-nums text-slate-600 font-bold">
                                                                        {item.student.id}
                                                                    </span>
                                                                    <span>·</span>
                                                                    <span className="truncate">{item.classObj.name}</span>
                                                                    <span>·</span>
                                                                    <span className="text-[#064E3B] font-bold tabular-nums">
                                                                        {item.totalAcademicYearsCount} أعوام
                                                                    </span>
                                                                </div>
                                                            </div>
                                                        </div>

                                                        {isSelected && (
                                                            <svg className="w-4 h-4 text-[#064E3B] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                                                            </svg>
                                                        )}
                                                    </button>
                                                );
                                            })}

                                            {filteredEnrolledItems.length === 0 && (
                                                <div className="py-6 text-center text-slate-400 text-xs font-bold">
                                                    لا يوجد طلاب مطابقون للبحث
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* Icon-Only Prev / Next Navigation */}
                        <div className="flex items-center gap-1 shrink-0">
                            <button
                                type="button"
                                onClick={handlePrevStudent}
                                disabled={currentStudentIndex <= 0}
                                className="w-10 h-10 rounded-xl bg-white hover:bg-emerald-50 text-slate-600 hover:text-[#064E3B] border border-slate-200/90 hover:border-emerald-300 flex items-center justify-center disabled:opacity-35 disabled:pointer-events-none transition-all cursor-pointer"
                                title="الطالب السابق"
                                aria-label="الطالب السابق"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M9 5l7 7-7 7" />
                                </svg>
                            </button>
                            <button
                                type="button"
                                onClick={handleNextStudent}
                                disabled={currentStudentIndex < 0 || currentStudentIndex >= filteredEnrolledItems.length - 1}
                                className="w-10 h-10 rounded-xl bg-white hover:bg-emerald-50 text-slate-600 hover:text-[#064E3B] border border-slate-200/90 hover:border-emerald-300 flex items-center justify-center disabled:opacity-35 disabled:pointer-events-none transition-all cursor-pointer"
                                title="الطالب التالي"
                                aria-label="الطالب التالي"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M15 19l-7-7 7-7" />
                                </svg>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {/* ===================================================================== */}
            {/* 2. STUDENT SUMMARY STRIP & ICON-FIRST ACTION BAR                      */}
            {/* ===================================================================== */}
            {!selectedEnrolledItem ? (
                <div className="py-16 px-4 text-center text-slate-400">
                    <svg className="w-10 h-10 mx-auto mb-2.5 opacity-25 text-[#064E3B]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 14l9-5-9-5-9 5 9 5zm0 0l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14z" />
                    </svg>
                    <p className="text-xs font-extrabold text-slate-500">
                        اختر طالباً لعرض السجل الأكاديمي
                    </p>
                </div>
            ) : (
                <div className="flex flex-col">
                    {/* Compact Student Identity + Mode Switcher + Icon Actions */}
                    <div className="px-3.5 py-3 sm:px-5 sm:py-3.5 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                        {/* Right: Student Avatar + Name + Compact Metadata Pills */}
                        <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#064E3B] text-white font-extrabold text-sm flex items-center justify-center shrink-0">
                                {(academicHistory?.student.name || selectedEnrolledItem.student.name).charAt(0)}
                            </div>

                            <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                                        {academicHistory?.student.name || selectedEnrolledItem.student.name}
                                    </h3>
                                    <span className="font-mono tabular-nums text-[11px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                                        {academicHistory?.student.id || selectedEnrolledItem.student.id}
                                    </span>
                                </div>

                                <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5 flex-wrap">
                                    <span className="font-bold text-slate-700">
                                        {selectedEnrolledItem.classObj.name}
                                    </span>
                                    <span className="text-slate-300">•</span>
                                    <span className="text-[#064E3B] font-extrabold tabular-nums" title="إجمالي الأعوام الدراسية بالجامعة">
                                        {academicHistory?.totalAcademicYears ?? selectedEnrolledItem.totalAcademicYearsCount}{' '}
                                        {(academicHistory?.totalAcademicYears ?? selectedEnrolledItem.totalAcademicYearsCount) === 1
                                            ? 'عام دراسي'
                                            : 'أعوام دراسية'}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Left: Concise View Switcher + Icon-Only Actions */}
                        <div className="flex items-center gap-2 shrink-0 mr-auto sm:mr-0">
                            {/* Concise Segmented Switcher */}
                            <div className="bg-slate-100 p-0.5 rounded-xl flex items-center border border-slate-200/70">
                                <button
                                    type="button"
                                    onClick={() => setActiveView('YEAR_KHS')}
                                    className={`h-8 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                                        activeView === 'YEAR_KHS'
                                            ? 'bg-[#064E3B] text-white shadow-sm'
                                            : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                    title="كشف درجات العام الدراسي"
                                >
                                    <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                    </svg>
                                    <span>كشف العام</span>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setActiveView('HISTORY')}
                                    className={`h-8 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                                        activeView === 'HISTORY'
                                            ? 'bg-[#064E3B] text-white shadow-sm'
                                            : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                    title="سجل التاريخ الأكاديمي الشامل"
                                >
                                    <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                    </svg>
                                    <span>السجل التراكمي</span>
                                </button>
                            </div>

                            {/* Icon-Only Contextual Actions */}
                            {activeView === 'YEAR_KHS' ? (
                                <div className="relative">
                                    <button
                                        type="button"
                                        onClick={() => setShowDownloadMenu(prev => !prev)}
                                        disabled={downloadingPdf !== null || yearGrades.length === 0}
                                        className="w-9 h-9 rounded-xl bg-[#064E3B] text-white hover:bg-emerald-900 active:scale-95 transition-all shadow-sm disabled:opacity-40 flex items-center justify-center cursor-pointer"
                                        title="تحميل PDF"
                                        aria-label="تحميل PDF"
                                    >
                                        {downloadingPdf !== null ? (
                                            <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                            </svg>
                                        ) : (
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                            </svg>
                                        )}
                                    </button>

                                    {showDownloadMenu && (
                                        <>
                                            <div
                                                className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px] z-40 sm:bg-transparent sm:backdrop-blur-none"
                                                onClick={() => setShowDownloadMenu(false)}
                                            />
                                            <div className="fixed bottom-0 inset-x-0 z-50 bg-white rounded-t-2xl p-4 pb-6 shadow-2xl border-t border-slate-200 sm:absolute sm:bottom-auto sm:inset-x-auto sm:left-0 sm:top-11 sm:w-52 sm:rounded-xl sm:p-1.5 sm:shadow-xl sm:border animate-fade-in">
                                                <div className="px-2.5 py-1.5 border-b border-slate-100 text-[11px] font-extrabold text-slate-500">
                                                    تحميل PDF ({currentYearName})
                                                </div>
                                                <div className="mt-1 space-y-0.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDownloadStudentPdf('SEM1')}
                                                        className="w-full px-2.5 py-2 rounded-lg text-right text-xs font-bold text-slate-700 hover:bg-emerald-50 hover:text-[#064E3B] flex items-center justify-between cursor-pointer"
                                                    >
                                                        <span>الفصل الأول</span>
                                                        <span className="text-[10px] font-mono text-slate-400">ف 1</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDownloadStudentPdf('SEM2')}
                                                        className="w-full px-2.5 py-2 rounded-lg text-right text-xs font-bold text-slate-700 hover:bg-emerald-50 hover:text-[#064E3B] flex items-center justify-between cursor-pointer"
                                                    >
                                                        <span>الفصل الثاني</span>
                                                        <span className="text-[10px] font-mono text-slate-400">ف 2</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDownloadStudentPdf('YEARLY')}
                                                        className="w-full px-2.5 py-2 rounded-lg text-right text-xs font-extrabold text-[#064E3B] bg-emerald-50/70 hover:bg-[#064E3B] hover:text-white flex items-center justify-between cursor-pointer"
                                                    >
                                                        <span>العام الكامل</span>
                                                        <span className="text-[10px] font-mono">1 + 2</span>
                                                    </button>
                                                </div>
                                            </div>
                                        </>
                                    )}
                                </div>
                            ) : (
                                <div className="flex items-center gap-1.5">
                                    {/* Icon Button: Toggle Semester Breakdown (ف1 / ف2) */}
                                    <button
                                        type="button"
                                        onClick={() => setShowSemesterBreakdown(prev => !prev)}
                                        className={`w-9 h-9 rounded-xl border transition-all flex items-center justify-center cursor-pointer ${
                                            showSemesterBreakdown
                                                ? 'bg-emerald-50 text-[#064E3B] border-emerald-300'
                                                : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50 hover:text-slate-800'
                                        }`}
                                        title={showSemesterBreakdown ? 'إخفاء تفصيل (ف1 / ف2)' : 'إظهار تفصيل (ف1 / ف2)'}
                                        aria-label="تفصيل الفصول"
                                    >
                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16m-7 6h7" />
                                        </svg>
                                    </button>

                                    {/* Icon Button: Export Excel */}
                                    <button
                                        type="button"
                                        onClick={handleExportHistoryExcel}
                                        disabled={!academicHistory || academicHistory.subjectRows.length === 0}
                                        className="w-9 h-9 rounded-xl bg-[#064E3B] hover:bg-emerald-900 text-white transition-all flex items-center justify-center cursor-pointer disabled:opacity-40 shadow-sm"
                                        title="تصدير Excel"
                                        aria-label="تصدير Excel"
                                    >
                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                        </svg>
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* ================================================================= */}
                    {/* 3. PROPORTIONAL, COMPACT, CLEAN DATA TABLES                       */}
                    {/* ================================================================= */}
                    {activeView === 'YEAR_KHS' ? (
                        loadingYearKhs ? (
                            <div className="py-14 flex flex-col items-center justify-center">
                                <div className="w-7 h-7 border-2 border-emerald-100 border-t-[#064E3B] rounded-full animate-spin mb-2"></div>
                                <p className="text-slate-400 text-xs font-bold">جاري التحميل...</p>
                            </div>
                        ) : yearGrades.length > 0 ? (
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs text-right border-collapse">
                                    <thead className="bg-slate-50/90 text-slate-500 font-extrabold border-b border-slate-200/80 text-[11px]">
                                        <tr>
                                            <th className="py-2.5 px-3 w-10 text-center">#</th>
                                            <th className="py-2.5 px-3.5">المقرر</th>
                                            <th className="py-2.5 px-3 hidden sm:table-cell">المحاضر</th>
                                            <th className="py-2.5 px-2.5 text-center w-16 sm:w-20">ف 1</th>
                                            <th className="py-2.5 px-2.5 text-center w-16 sm:w-20">ف 2</th>
                                            <th className="py-2.5 px-2.5 text-center w-20 sm:w-24 bg-emerald-50/50 text-[#064E3B]">المعدل</th>
                                            <th className="py-2.5 px-3 text-center w-24 sm:w-28">التقدير</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {yearGrades.map((g, idx) => {
                                            const hasAny = Boolean(g.hasSem1 || g.hasSem2);
                                            const rowAvg =
                                                g.hasSem1 && g.hasSem2
                                                    ? (g.sem1_total + g.sem2_total) / 2
                                                    : g.hasSem1 && !g.hasSem2
                                                    ? g.status === GradeStatus.PUBLISHED
                                                        ? (g.sem1_total + g.sem2_total) / 2
                                                        : g.sem1_total
                                                    : !g.hasSem1 && g.hasSem2
                                                    ? g.status === GradeStatus.PUBLISHED
                                                        ? (g.sem1_total + g.sem2_total) / 2
                                                        : g.sem2_total
                                                    : null;
                                            const pred = getAcademicPredicate(rowAvg);

                                            return (
                                                <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                                                    <td className="py-2.5 px-3 text-center text-slate-400 font-mono tabular-nums text-[11px]">
                                                        {idx + 1}
                                                    </td>
                                                    <td className="py-2.5 px-3.5">
                                                        <span className="font-extrabold text-slate-900 text-xs sm:text-sm">
                                                            {g.subjectName}
                                                        </span>
                                                        <div className="sm:hidden text-[10px] text-slate-400 mt-0.5 truncate">
                                                            {g.lecturerName}
                                                        </div>
                                                    </td>
                                                    <td className="py-2.5 px-3 text-slate-500 text-xs font-medium hidden sm:table-cell truncate max-w-[180px]">
                                                        {g.lecturerName}
                                                    </td>
                                                    <td className="py-2.5 px-2.5 text-center tabular-nums font-bold">
                                                        {g.hasSem1 ? (
                                                            <span className={g.sem1_total < 60 ? 'text-red-600 font-extrabold' : 'text-slate-700'}>
                                                                {formatAcademicScore(g.sem1_total, 1)}
                                                            </span>
                                                        ) : (
                                                            <span className="text-slate-300">—</span>
                                                        )}
                                                    </td>
                                                    <td className="py-2.5 px-2.5 text-center tabular-nums font-bold">
                                                        {g.hasSem2 ? (
                                                            <span className={g.sem2_total < 60 ? 'text-red-600 font-extrabold' : 'text-slate-700'}>
                                                                {formatAcademicScore(g.sem2_total, 1)}
                                                            </span>
                                                        ) : (
                                                            <span className="text-slate-300">—</span>
                                                        )}
                                                    </td>
                                                    <td className="py-2.5 px-2.5 text-center bg-emerald-50/25 font-extrabold tabular-nums">
                                                        {hasAny && rowAvg !== null ? (
                                                            <span className={rowAvg < 60 ? 'text-red-600' : 'text-[#064E3B]'}>
                                                                {formatAcademicScore(rowAvg, 1)}
                                                            </span>
                                                        ) : (
                                                            <span className="text-slate-300">—</span>
                                                        )}
                                                    </td>
                                                    <td className="py-2.5 px-3 text-center text-[11px] font-extrabold">
                                                        {hasAny && rowAvg !== null ? (
                                                            <span
                                                                className={`inline-block px-2 py-0.5 rounded-md ${
                                                                    rowAvg < 60
                                                                        ? 'bg-red-50 text-red-600 border border-red-200/60'
                                                                        : 'bg-emerald-50/80 text-[#064E3B] border border-emerald-200/60'
                                                                }`}
                                                            >
                                                                {pred}
                                                            </span>
                                                        ) : (
                                                            <span className="text-slate-300 font-normal">—</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                    <tfoot>
                                        <tr className="bg-slate-50 border-t-2 border-slate-200 font-extrabold text-slate-900 text-xs">
                                            <td colSpan={2} className="py-3 px-3.5 text-right text-[#064E3B] sm:hidden">
                                                المعدل السنوي ({currentYearName})
                                            </td>
                                            <td colSpan={3} className="py-3 px-3.5 text-right text-[#064E3B] hidden sm:table-cell">
                                                المعدل السنوي ({currentYearName})
                                            </td>
                                            <td className="py-3 px-2.5 text-center tabular-nums text-slate-700">
                                                {formatAcademicScore(yearKhsStats.sem1Avg, 1)}
                                            </td>
                                            <td className="py-3 px-2.5 text-center tabular-nums text-slate-700">
                                                {formatAcademicScore(yearKhsStats.sem2Avg, 1)}
                                            </td>
                                            <td className="py-3 px-2.5 text-center tabular-nums text-sm text-[#064E3B] bg-emerald-100/60">
                                                {formatAcademicScore(yearKhsStats.yearlyAvg, 2)}
                                            </td>
                                            <td className="py-3 px-3 text-center text-xs text-[#064E3B]">
                                                {yearKhsStats.predicate}
                                            </td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        ) : (
                            <div className="py-14 text-center text-slate-400 text-xs font-bold">
                                لا توجد مقررات مسجلة في عام {currentYearName}
                            </div>
                        )
                    ) : (
                        /* ============================================================= */
                        /* TABEL DINAMIS RIWAYAT NILAI AKADEMIK MAHASISWA                */
                        /* ============================================================= */
                        <div className="flex flex-col">
                            {academicHistory && academicHistory.repeatCount > 0 && (
                                <div className="px-4 py-2 bg-amber-50/70 border-b border-amber-200/70 text-[11px] text-amber-900 flex items-center gap-2">
                                    <svg className="w-3.5 h-3.5 text-amber-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                    </svg>
                                    <span>
                                        العام الموسوم بـ <strong className="text-red-700">معيد</strong> سجل تاريخي فقط (مشطوب) ولا يدخل في المعدل.
                                    </span>
                                </div>
                            )}

                            {loadingHistory ? (
                                <div className="py-14 flex flex-col items-center justify-center">
                                    <div className="w-7 h-7 border-2 border-emerald-100 border-t-[#064E3B] rounded-full animate-spin mb-2"></div>
                                    <p className="text-slate-400 text-xs font-bold">جاري التحميل...</p>
                                </div>
                            ) : academicHistory && academicHistory.subjectRows.length > 0 ? (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-xs text-right border-collapse">
                                        <thead>
                                            {/* Row 1: # | المقرر | Academic Years | المعدل */}
                                            <tr className="bg-slate-50/90 text-slate-600 font-extrabold border-b border-slate-200/80 text-[11px]">
                                                <th
                                                    rowSpan={2}
                                                    className="py-2.5 px-2.5 w-10 text-center border-l border-slate-200/70 bg-slate-50"
                                                >
                                                    #
                                                </th>
                                                <th
                                                    rowSpan={2}
                                                    className="py-2.5 px-3.5 min-w-[140px] border-l border-slate-200/70 bg-slate-50"
                                                >
                                                    المقرر
                                                </th>

                                                {academicHistory.yearColumns.map(col => (
                                                    <th
                                                        key={col.enrollmentId}
                                                        className={`py-2 px-2.5 text-center min-w-[100px] border-l border-slate-200/70 tabular-nums ${
                                                            col.isRepeatedLater
                                                                ? 'bg-red-50/60 text-red-900'
                                                                : col.isRepeatAttempt
                                                                ? 'bg-emerald-50/50 text-[#064E3B]'
                                                                : 'bg-slate-50/90 text-slate-800'
                                                        }`}
                                                    >
                                                        <span className="text-xs font-extrabold">{col.academicYearName}</span>
                                                    </th>
                                                ))}

                                                <th
                                                    rowSpan={2}
                                                    className="py-2.5 px-3 text-center w-24 bg-emerald-50/60 text-[#064E3B]"
                                                >
                                                    المعدل
                                                </th>
                                            </tr>

                                            {/* Row 2: Class Name per Academic Year */}
                                            <tr className="bg-slate-50/50 text-slate-500 font-bold border-b border-slate-200 text-[11px]">
                                                {academicHistory.yearColumns.map(col => (
                                                    <th
                                                        key={`${col.enrollmentId}_class`}
                                                        className={`py-1.5 px-2 text-center border-l border-slate-200/70 ${
                                                            col.isRepeatedLater
                                                                ? 'bg-red-50/30 text-red-800'
                                                                : col.isRepeatAttempt
                                                                ? 'bg-emerald-50/25 text-[#064E3B]'
                                                                : ''
                                                        }`}
                                                    >
                                                        <div className="flex items-center justify-center gap-1 flex-wrap">
                                                            <span className="font-bold text-slate-700">{col.className}</span>
                                                            {col.isRepeatedLater && (
                                                                <span className="text-[9px] text-red-600 bg-red-100/70 px-1 rounded font-extrabold">
                                                                    معيد
                                                                </span>
                                                            )}
                                                            {!col.isRepeatedLater && col.isRepeatAttempt && (
                                                                <span className="text-[9px] text-emerald-700 bg-emerald-100/70 px-1 rounded font-extrabold">
                                                                    إعادة
                                                                </span>
                                                            )}
                                                        </div>
                                                    </th>
                                                ))}
                                            </tr>
                                        </thead>

                                        <tbody className="divide-y divide-slate-100">
                                            {academicHistory.subjectRows.map((row, idx) => (
                                                <tr key={row.subjectKey} className="hover:bg-slate-50/70 transition-colors">
                                                    <td className="py-2.5 px-2.5 text-center text-slate-400 font-mono tabular-nums text-[11px] border-l border-slate-100">
                                                        {idx + 1}
                                                    </td>

                                                    <td className="py-2.5 px-3.5 font-extrabold text-slate-900 border-l border-slate-100">
                                                        <span className="text-xs sm:text-sm">{row.subjectName}</span>
                                                    </td>

                                                    {academicHistory.yearColumns.map(col => {
                                                        const cell = row.cellsByEnrollmentId[col.enrollmentId];
                                                        if (!cell || !cell.enrolledInSubject || !cell.hasGrade || cell.finalScore === null) {
                                                            return (
                                                                <td
                                                                    key={col.enrollmentId}
                                                                    className={`py-2.5 px-2.5 text-center border-l border-slate-100 text-slate-300 ${
                                                                        col.isRepeatedLater ? 'bg-red-50/10' : ''
                                                                    }`}
                                                                >
                                                                    —
                                                                </td>
                                                            );
                                                        }

                                                        const isLow = cell.finalScore < 60;

                                                        return (
                                                            <td
                                                                key={col.enrollmentId}
                                                                className={`py-2.5 px-2.5 text-center border-l border-slate-100 tabular-nums ${
                                                                    cell.isExcludedDueToRepeat
                                                                        ? 'bg-red-50/20'
                                                                        : col.isRepeatAttempt
                                                                        ? 'bg-emerald-50/10'
                                                                        : ''
                                                                }`}
                                                            >
                                                                <span
                                                                    className={`font-extrabold ${
                                                                        cell.isExcludedDueToRepeat
                                                                            ? 'text-red-400 line-through'
                                                                            : isLow
                                                                            ? 'text-red-600'
                                                                            : 'text-slate-800'
                                                                    }`}
                                                                    title={
                                                                        cell.isExcludedDueToRepeat
                                                                            ? 'درجة العام السابق (لا تدخل في المعدل)'
                                                                            : undefined
                                                                    }
                                                                >
                                                                    {formatAcademicScore(cell.finalScore, 1)}
                                                                </span>

                                                                {showSemesterBreakdown && (
                                                                    <div className="text-[9px] text-slate-400 tabular-nums mt-0.5">
                                                                        {formatAcademicScore(cell.sem1Score, 0)} · {formatAcademicScore(cell.sem2Score, 0)}
                                                                    </div>
                                                                )}
                                                            </td>
                                                        );
                                                    })}

                                                    <td className="py-2.5 px-3 text-center bg-emerald-50/20 tabular-nums font-extrabold">
                                                        {row.averageScore !== null ? (
                                                            <div className="flex items-center justify-center gap-1">
                                                                <span className={row.averageScore < 60 ? 'text-red-600' : 'text-[#064E3B]'}>
                                                                    {formatAcademicScore(row.averageScore, 1)}
                                                                </span>
                                                                <span className="text-[10px] font-bold text-slate-400">
                                                                    ({row.predicate})
                                                                </span>
                                                            </div>
                                                        ) : (
                                                            <span className="text-slate-300">—</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>

                                        <tfoot>
                                            <tr className="bg-slate-50 border-t-2 border-slate-200 font-extrabold text-slate-900 text-xs">
                                                <td
                                                    colSpan={2}
                                                    className="py-3 px-3.5 text-right border-l border-slate-200/80 text-[#064E3B]"
                                                >
                                                    المعدل العام
                                                </td>

                                                {academicHistory.yearColumns.map(col => (
                                                    <td
                                                        key={`${col.enrollmentId}_avg`}
                                                        className={`py-3 px-2.5 text-center border-l border-slate-200/70 tabular-nums ${
                                                            col.isRepeatedLater
                                                                ? 'text-red-400 line-through bg-red-50/20'
                                                                : 'text-slate-700'
                                                        }`}
                                                    >
                                                        {formatAcademicScore(col.yearAverage, 1)}
                                                    </td>
                                                ))}

                                                <td className="py-3 px-3 text-center bg-[#064E3B] text-white tabular-nums">
                                                    <span className="text-sm font-extrabold">
                                                        {formatAcademicScore(academicHistory.overallAverage, 2)}
                                                    </span>
                                                    <span className="text-[10px] font-bold text-emerald-100 mr-1">
                                                        ({academicHistory.overallPredicate})
                                                    </span>
                                                </td>
                                            </tr>
                                        </tfoot>
                                    </table>
                                </div>
                            ) : (
                                <div className="py-14 text-center text-slate-400 text-xs font-bold">
                                    لا توجد سجلات تاريخية لهذا الطالب
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

