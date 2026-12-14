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
import type ExcelJS from 'exceljs';
import { loadExcelJS } from '../../utils/excelHelper';

export const RecapManager = ({ yearId, years, isFemaleAdmin, refreshKey }: { yearId: string, years?: AcademicYear[], isFemaleAdmin?: boolean, refreshKey?: number }) => {
    const [recapType, setRecapType] = useState<'REGULAR' | 'REMIDI'>('REGULAR');
    const [classes, setClasses] = useState<Class[]>([]);
    const [selectedClassId, setSelectedClassId] = useState('');
    const [recapData, setRecapData] = useState<{ subjects: MasterSubject[], rows: ClassRecapRow[] } | null>(null);
    const [remidiRecapData, setRemidiRecapData] = useState<{ subjects: MasterSubject[], rows: ClassRemidiRecapRow[] } | null>(null);
    const [onlyRemidiStudents, setOnlyRemidiStudents] = useState(false);
    const [loading, setLoading] = useState(false);
    const [viewMode, setViewMode] = useState<'SEM1' | 'SEM2' | 'COMBINED'>('SEM1');
    const [exportingExcel, setExportingExcel] = useState(false);

    useEffect(() => {
        if(yearId) {
            setSelectedClassId('');
            setRecapData(null);
            setRemidiRecapData(null);
        }
    }, [yearId]);

    useEffect(() => {
        if(yearId) {
            getClassesByYear(yearId).then(clsList => {
                setClasses(isFemaleAdmin ? clsList.filter(c => c.gender === 'FEMALE') : clsList);
            });
        }
    }, [yearId, isFemaleAdmin, refreshKey]);

    useEffect(() => {
        if(selectedClassId && yearId) {
            setLoading(true);
            if (recapType === 'REGULAR') {
                getClassRecap(selectedClassId).then(data => {
                    setRecapData(data);
                    setLoading(false);
                });
            } else {
                getClassRemidiRecap(selectedClassId, yearId).then(data => {
                    setRemidiRecapData(data);
                    setLoading(false);
                });
            }
        }
    }, [selectedClassId, recapType, yearId, refreshKey]);

    const currentClass = useMemo(() => classes.find(c => c.id === selectedClassId), [classes, selectedClassId]);
    const className = currentClass ? `${currentClass.name} (${currentClass.gender === 'MALE' ? 'بنين' : 'بنات'})` : "الفصل الدراسي";
    const currentYearName = years?.find(y => y.id === yearId)?.name || "العام الدراسي";
    const modeLabel = viewMode === 'COMBINED' ? 'شامل (الفصل الأول + الثاني)' : (viewMode === 'SEM1' ? 'الفصل الدراسي الأول' : 'الفصل الدراسي الثاني');

    // Filter remidi rows if onlyRemidiStudents is active
    const displayedRemidiRows = useMemo(() => {
        if (!remidiRecapData) return [];
        if (onlyRemidiStudents) {
            return remidiRecapData.rows.filter(r => r.hasRemidi);
        }
        return remidiRecapData.rows;
    }, [remidiRecapData, onlyRemidiStudents]);

    const remidiStudentCount = useMemo(() => {
        if (!remidiRecapData) return 0;
        return remidiRecapData.rows.filter(r => r.hasRemidi).length;
    }, [remidiRecapData]);

    // --- EXCEL EXPORT (ExcelJS with RTL & soft color fills) ---
    const handleExportExcel = async () => {
        if (!selectedClassId) return;
        if (recapType === 'REGULAR' && !recapData) return;
        if (recapType === 'REMIDI' && !remidiRecapData) return;

        setExportingExcel(true);
        try {
            const currentDate = new Date().toLocaleDateString('ar-EG');
            const ExcelJS = await loadExcelJS();
            const workbook = new ExcelJS.Workbook();
            workbook.creator = "جامعة الإمام الشافعي";
            workbook.created = new Date();

            workbook.views = [
                {
                    x: 0,
                    y: 0,
                    width: 10000,
                    height: 20000,
                    firstSheet: 0,
                    activeTab: 0,
                    visibility: 'visible'
                }
            ];

            const sheetName = recapType === 'REMIDI' ? "كشف درجات التكميلي الأصلية" : "كشف الدرجات";
            const worksheet = workbook.addWorksheet(sheetName);
            worksheet.views = [
                {
                    state: 'normal',
                    rightToLeft: true,
                    activeCell: 'A1'
                }
            ];

            const activeSubjects = recapType === 'REMIDI' ? remidiRecapData!.subjects : recapData!.subjects;
            const activeRows = recapType === 'REMIDI' ? displayedRemidiRows : recapData!.rows;

            // Determine total columns
            let totalCols = 0;
            if (viewMode === 'COMBINED') {
                totalCols = 3 + (activeSubjects.length * 3) + 2;
            } else {
                totalCols = 3 + activeSubjects.length + 2;
            }

            // Row 1: Main Title
            worksheet.mergeCells(1, 1, 1, totalCols);
            const titleRow = worksheet.getRow(1);
            titleRow.height = 36;
            const titleCell = worksheet.getCell(1, 1);
            titleCell.value = recapType === 'REMIDI' 
                ? "جامعة الإمام الشافعي - كشف درجات الاختبار التكميلي (الدرجات الأصلية المعتمدة)"
                : "جامعة الإمام الشافعي - كشف درجات الطلاب العام";
            titleCell.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
            titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF064E3B' } };
            titleCell.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };

            // Row 2: Subtitle / Metadata
            worksheet.mergeCells(2, 1, 2, totalCols);
            const metaRow = worksheet.getRow(2);
            metaRow.height = 26;
            const metaCell = worksheet.getCell(2, 1);
            metaCell.value = `الفصل: ${className}   |   العام الجامعي: ${currentYearName}   |   نوع التقرير: ${modeLabel}${recapType === 'REMIDI' ? ' (درجات أصلية)' : ''}   |   تاريخ الاستخراج: ${currentDate}`;
            metaCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF064E3B' } };
            metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EA' } };
            metaCell.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };

            // Row 3: Spacer / Explanatory Note for Remidi
            worksheet.getRow(3).height = recapType === 'REMIDI' ? 20 : 10;
            if (recapType === 'REMIDI') {
                worksheet.mergeCells(3, 1, 3, totalCols);
                const noteCell = worksheet.getCell(3, 1);
                noteCell.value = "* تنبيه: يتضمن هذا الكشف الدرجات الأصلية الكاملة المرصودة في الاختبار التكميلي لأغراض الأرشفة والتقييم الداخلي.";
                noteCell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF047857' } };
                noteCell.alignment = { vertical: 'middle', horizontal: 'right', readingOrder: 'rtl' };
            }

            const cellBorder: Partial<ExcelJS.Borders> = {
                top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
                left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
                bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
                right: { style: 'thin', color: { argb: 'FFD1D5DB' } }
            };

            let startDataRow = 5;

            if (viewMode === 'COMBINED') {
                const r4 = worksheet.getRow(4);
                const r5 = worksheet.getRow(5);
                r4.height = 28;
                r5.height = 24;

                worksheet.mergeCells(4, 1, 5, 1);
                worksheet.getCell(4, 1).value = "م";
                worksheet.mergeCells(4, 2, 5, 2);
                worksheet.getCell(4, 2).value = "رقم القيد";
                worksheet.mergeCells(4, 3, 5, 3);
                worksheet.getCell(4, 3).value = "اسم الطالب";

                let colIdx = 4;
                activeSubjects.forEach(s => {
                    worksheet.mergeCells(4, colIdx, 4, colIdx + 2);
                    worksheet.getCell(4, colIdx).value = s.name;
                    worksheet.getCell(5, colIdx).value = "ف1";
                    worksheet.getCell(5, colIdx + 1).value = "ف2";
                    worksheet.getCell(5, colIdx + 2).value = "المعدل";
                    colIdx += 3;
                });

                worksheet.mergeCells(4, colIdx, 4, colIdx + 1);
                worksheet.getCell(4, colIdx).value = "النتيجة النهائية";
                worksheet.getCell(5, colIdx).value = "المجموع";
                worksheet.getCell(5, colIdx + 1).value = "المعدل";

                for (let r = 4; r <= 5; r++) {
                    for (let c = 1; c <= totalCols; c++) {
                        const cell = worksheet.getCell(r, c);
                        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
                        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r === 4 ? 'FF064E3B' : 'FF047857' } };
                        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true, readingOrder: 'rtl' };
                        cell.border = cellBorder;
                    }
                }
                startDataRow = 6;
            } else {
                const r4 = worksheet.getRow(4);
                r4.height = 30;
                const headers = ["م", "رقم القيد", "اسم الطالب", ...activeSubjects.map(s => s.name), "المجموع", "النسبة / المعدل"];
                headers.forEach((h, idx) => {
                    const cell = worksheet.getCell(4, idx + 1);
                    cell.value = h;
                    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF064E3B' } };
                    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true, readingOrder: 'rtl' };
                    cell.border = cellBorder;
                });
                startDataRow = 5;
            }

            // Populate Rows
            activeRows.forEach((row, rowIdx) => {
                const currentRowNum = startDataRow + rowIdx;
                const excelRow = worksheet.getRow(currentRowNum);
                excelRow.height = 24;

                let rowSum = 0;
                let count = 0;
                let hasFailingScore = false;

                if (viewMode === 'COMBINED') {
                    activeSubjects.forEach(s => {
                        const g = row.grades[s.id];
                        if (g) {
                            rowSum += g.avg;
                            count++;
                            if (g.sem1 < 60 || g.sem2 < 60 || g.avg < 60) {
                                hasFailingScore = true;
                            }
                        }
                    });
                } else {
                    activeSubjects.forEach(s => {
                        const g = row.grades[s.id];
                        const val = g ? (viewMode === 'SEM1' ? g.sem1 : g.sem2) : 0;
                        if (g) {
                            rowSum += val;
                            count++;
                            if (val < 60) {
                                hasFailingScore = true;
                            }
                        }
                    });
                }
                const rowFinalAvg = count > 0 ? rowSum / count : 0;
                if (rowFinalAvg < 60) {
                    hasFailingScore = true;
                }

                // Col 1: No
                const cNo = worksheet.getCell(currentRowNum, 1);
                cNo.value = rowIdx + 1;
                cNo.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                cNo.font = { name: 'Calibri', size: 10, color: { argb: 'FF6B7280' } };
                cNo.border = cellBorder;

                // Col 2: Student ID
                const cId = worksheet.getCell(currentRowNum, 2);
                cId.value = row.student.id;
                cId.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                cId.font = { name: 'Calibri', size: 10, color: hasFailingScore ? { argb: 'FFDC2626' } : { argb: 'FF4B5563' } };
                cId.border = cellBorder;

                // Col 3: Student Name
                const cName = worksheet.getCell(currentRowNum, 3);
                cName.value = row.student.name;
                cName.alignment = { vertical: 'middle', horizontal: 'right', readingOrder: 'rtl' };
                cName.border = cellBorder;
                if (hasFailingScore) {
                    cName.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFDC2626' } };
                    cName.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF1F2' } };
                } else {
                    cName.font = { name: 'Calibri', size: 11, bold: false, color: { argb: 'FF1F2937' } };
                }

                const remDetails = (row as ClassRemidiRecapRow).remidiDetails;

                let currentCol = 4;
                if (viewMode === 'COMBINED') {
                    activeSubjects.forEach(s => {
                        const g = row.grades[s.id];
                        const s1 = g ? g.sem1 : 0;
                        const s2 = g ? g.sem2 : 0;
                        const avg = g ? parseFloat(g.avg.toFixed(1)) : 0;
                        const subRem = remDetails ? remDetails[s.id] : undefined;

                        // sem1
                        const c1 = worksheet.getCell(currentRowNum, currentCol);
                        c1.value = g ? s1 : '-';
                        c1.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                        c1.border = cellBorder;
                        if (g && s1 < 60) {
                            c1.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFDC2626' } };
                            c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                        } else if (subRem?.isRemidiSem1) {
                            c1.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
                            c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
                        } else {
                            c1.font = { name: 'Calibri', size: 10, color: { argb: 'FF374151' } };
                        }

                        // sem2
                        const c2 = worksheet.getCell(currentRowNum, currentCol + 1);
                        c2.value = g ? s2 : '-';
                        c2.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                        c2.border = cellBorder;
                        if (g && s2 < 60) {
                            c2.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFDC2626' } };
                            c2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                        } else if (subRem?.isRemidiSem2) {
                            c2.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
                            c2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
                        } else {
                            c2.font = { name: 'Calibri', size: 10, color: { argb: 'FF374151' } };
                        }

                        // avg
                        const cAvg = worksheet.getCell(currentRowNum, currentCol + 2);
                        cAvg.value = g ? avg : '-';
                        cAvg.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                        cAvg.border = cellBorder;
                        if (g && avg < 60) {
                            cAvg.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFDC2626' } };
                            cAvg.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                        } else {
                            cAvg.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1F2937' } };
                            cAvg.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9FAFB' } };
                        }

                        currentCol += 3;
                    });

                    // Total Sum
                    const cSum = worksheet.getCell(currentRowNum, currentCol);
                    cSum.value = parseFloat(rowSum.toFixed(1));
                    cSum.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                    cSum.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF064E3B' } };
                    cSum.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EA' } };
                    cSum.border = cellBorder;

                    // Final Avg
                    const cFinalAvg = worksheet.getCell(currentRowNum, currentCol + 1);
                    cFinalAvg.value = parseFloat(rowFinalAvg.toFixed(2));
                    cFinalAvg.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                    cFinalAvg.border = cellBorder;
                    if (rowFinalAvg < 60) {
                        cFinalAvg.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFDC2626' } };
                        cFinalAvg.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                    } else {
                        cFinalAvg.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF064E3B' } };
                        cFinalAvg.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EA' } };
                    }
                } else {
                    activeSubjects.forEach(s => {
                        const g = row.grades[s.id];
                        const val = g ? (viewMode === 'SEM1' ? g.sem1 : g.sem2) : 0;
                        const subRem = remDetails ? remDetails[s.id] : undefined;
                        const isRem = viewMode === 'SEM1' ? subRem?.isRemidiSem1 : subRem?.isRemidiSem2;

                        const cScore = worksheet.getCell(currentRowNum, currentCol);
                        cScore.value = g ? val : '-';
                        cScore.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                        cScore.border = cellBorder;
                        if (g && val < 60) {
                            cScore.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFDC2626' } };
                            cScore.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                        } else if (isRem) {
                            cScore.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
                            cScore.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
                        } else {
                            cScore.font = { name: 'Calibri', size: 10, color: { argb: 'FF1F2937' } };
                        }
                        currentCol++;
                    });

                    // Sum
                    const cSum = worksheet.getCell(currentRowNum, currentCol);
                    cSum.value = rowSum;
                    cSum.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                    cSum.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF064E3B' } };
                    cSum.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EA' } };
                    cSum.border = cellBorder;

                    // Final Avg
                    const cAvg = worksheet.getCell(currentRowNum, currentCol + 1);
                    cAvg.value = parseFloat(rowFinalAvg.toFixed(2));
                    cAvg.alignment = { vertical: 'middle', horizontal: 'center', readingOrder: 'rtl' };
                    cAvg.border = cellBorder;
                    if (rowFinalAvg < 60) {
                        cAvg.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFDC2626' } };
                        cAvg.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                    } else {
                        cAvg.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF064E3B' } };
                        cAvg.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EA' } };
                    }
                }
            });

            // Column widths
            worksheet.getColumn(1).width = 6;
            worksheet.getColumn(2).width = 14;
            worksheet.getColumn(3).width = 28;
            for (let c = 4; c <= totalCols; c++) {
                worksheet.getColumn(c).width = 11;
            }

            const buffer = await workbook.xlsx.writeBuffer();
            const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            const prefix = recapType === 'REMIDI' ? 'كشف_درجات_التكميلي_الأصلية' : 'كشف_درجات';
            a.download = `${prefix}_${className.replace(/\s+/g, '_')}_${viewMode}.xlsx`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            showSuccess('تم تصدير ملف Excel بنجاح');
        } catch (err: any) {
            console.error('Export Excel error:', err);
            showError('فشل تصدير ملف Excel');
        } finally {
            setExportingExcel(false);
        }
    };

    const hasData = recapType === 'REGULAR' ? Boolean(recapData) : Boolean(remidiRecapData);
    const activeSubjects = recapType === 'REMIDI' ? (remidiRecapData?.subjects || []) : (recapData?.subjects || []);
    const activeRows = recapType === 'REMIDI' ? displayedRemidiRows : (recapData?.rows || []);

    return (
        <div className="space-y-4 sm:space-y-6">
            {/* Top Card: Mode Selector & Filters */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl shadow-sm border border-gray-200/80 flex flex-col gap-4 sm:gap-5 relative overflow-hidden">
                {/* Sub-tabs: Regular vs Remidi */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3.5 border-b border-gray-100 pb-4 relative z-10">
                    <div>
                        <h3 className="text-base sm:text-lg font-extrabold text-[#064E3B] flex items-center gap-2">
                            <svg className="w-5 h-5 text-emerald-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
                            <span>{recapType === 'REGULAR' ? 'كشف الدرجات العام' : 'كشف درجات التكميلي (الأصلية)'}</span>
                        </h3>
                        <p className="text-[11px] sm:text-xs text-gray-500 mt-0.5">
                            {recapType === 'REGULAR' 
                                ? 'عرض وتصدير درجات الطلاب المعتمدة في الفصول الدراسية' 
                                : 'سجل الدرجات الأصلية في الاختبار التكميلي للإدارة (قبل تطبيق سقف 60)'}
                        </p>
                    </div>

                    <div className="flex bg-gray-100 p-1 rounded-xl w-full sm:w-auto border border-gray-200">
                        <button
                            onClick={() => setRecapType('REGULAR')}
                            className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 whitespace-nowrap ${
                                recapType === 'REGULAR'
                                    ? 'bg-[#064E3B] text-white shadow-sm'
                                    : 'text-gray-600 hover:text-gray-900'
                            }`}
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                            <span>الكشف العام</span>
                        </button>
                        <button
                            onClick={() => setRecapType('REMIDI')}
                            className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 whitespace-nowrap ${
                                recapType === 'REMIDI'
                                    ? 'bg-[#064E3B] text-white shadow-sm'
                                    : 'text-gray-600 hover:text-gray-900'
                            }`}
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" /></svg>
                            <span>كشف التكميلي</span>
                        </button>
                    </div>
                </div>

                {/* Remidi Notice Banner */}
                {recapType === 'REMIDI' && (
                    <div className="bg-emerald-50/80 border border-emerald-200/80 p-3.5 rounded-xl flex items-start gap-3 text-xs text-emerald-900 relative z-10">
                        <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                        </div>
                        <div className="flex-1">
                            <span className="font-extrabold block mb-0.5">سجل الدرجات الأصلية للإدارة:</span>
                            <span className="opacity-90 leading-relaxed">
                                يعرض هذا الكشف الدرجة الأصلية المدخلة في الاختبار التكميلي لأغراض الأرشفة، بينما تظهر الدرجة في حساب الطالب عند النشر بحد أقصى (60) وفق اللائحة.
                            </span>
                        </div>
                    </div>
                )}

                {/* Filter Controls Row */}
                <div className="flex flex-col md:flex-row gap-3.5 items-end justify-between relative z-10">
                    <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto items-end">
                        {/* Class Select */}
                        <div className="w-full sm:w-64">
                            <label className="block text-[11px] font-bold text-gray-500 mb-1.5 mr-1">الفصل الدراسي</label>
                            <div className="relative">
                                <select 
                                    value={selectedClassId} 
                                    onChange={e => setSelectedClassId(e.target.value)}
                                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3.5 py-2.5 font-bold text-gray-700 text-xs outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all appearance-none shadow-sm cursor-pointer"
                                >
                                    <option value="">-- اختر الفصل --</option>
                                    {classes.map(c => <option key={c.id} value={c.id}>{c.name} ({c.gender === 'MALE' ? 'بنين' : 'بنات'})</option>)}
                                </select>
                                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center px-3 text-gray-400">
                                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                                </div>
                            </div>
                        </div>

                        {/* View Mode Select */}
                        <div className="w-full sm:w-48">
                            <label className="block text-[11px] font-bold text-gray-500 mb-1.5 mr-1">نوع العرض</label>
                            <div className="relative">
                                <select 
                                    value={viewMode} 
                                    onChange={e => setViewMode(e.target.value as any)}
                                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3.5 py-2.5 font-bold text-gray-700 text-xs outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all appearance-none shadow-sm cursor-pointer"
                                >
                                    <option value="SEM1">الفصل الأول</option>
                                    <option value="SEM2">الفصل الثاني</option>
                                    <option value="COMBINED">شامل (ف1 + ف2)</option>
                                </select>
                                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center px-3 text-gray-400">
                                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                                </div>
                            </div>
                        </div>

                        {/* Remidi Only Toggle Filter */}
                        {recapType === 'REMIDI' && remidiRecapData && (
                            <div className="w-full sm:w-auto pb-0.5">
                                <label className="inline-flex items-center gap-2 cursor-pointer bg-gray-50 hover:bg-gray-100 border border-gray-200 px-3.5 py-2.5 rounded-xl transition-colors w-full sm:w-auto">
                                    <input 
                                        type="checkbox" 
                                        checked={onlyRemidiStudents} 
                                        onChange={e => setOnlyRemidiStudents(e.target.checked)}
                                        className="rounded text-[#064E3B] focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                                    />
                                    <span className="text-xs font-bold text-gray-700 whitespace-nowrap">
                                        طلاب التكميلي فقط (<span className="tabular-nums">{remidiStudentCount}</span>)
                                    </span>
                                </label>
                            </div>
                        )}
                    </div>

                    {/* Export Button */}
                    {hasData && (
                        <button 
                            onClick={handleExportExcel} 
                            disabled={exportingExcel}
                            className="w-full md:w-auto bg-[#064E3B] hover:bg-emerald-900 text-white px-5 py-2.5 rounded-xl font-bold text-xs shadow-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed shrink-0 whitespace-nowrap"
                            title="تصدير كشف الدرجات المنسق"
                        >
                            {exportingExcel ? (
                                <>
                                    <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                    <span>جاري التصدير...</span>
                                </>
                            ) : (
                                <>
                                    <svg className="w-4 h-4 text-emerald-300" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                                    <span>تصدير الكشف {recapType === 'REMIDI' ? '(التكميلي)' : ''}</span>
                                </>
                            )}
                        </button>
                    )}
                </div>
            </div>

            {/* Table Area */}
            {loading ? (
                <div className="py-24 flex flex-col items-center justify-center space-y-4 bg-white rounded-2xl border border-gray-200/80">
                    <div className="w-10 h-10 border-4 border-emerald-100 border-t-emerald-600 rounded-full animate-spin"></div>
                    <p className="text-gray-400 font-bold text-xs">جاري تحميل بيانات الكشف...</p>
                </div>
            ) : hasData ? (
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200/80 overflow-hidden">
                    {/* Header stats bar */}
                    <div className="p-3.5 sm:p-4 bg-gray-50/70 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-extrabold text-gray-800">{className}</span>
                            <span className="text-gray-300">•</span>
                            <span className="text-gray-500 font-bold">{modeLabel}</span>
                            {recapType === 'REMIDI' && (
                                <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2.5 py-0.5 rounded-md">
                                    كشف التكميلي الأصلي
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-2 text-gray-500 font-bold text-[11px]">
                            <span>إجمالي الطلاب: <strong className="text-gray-900 tabular-nums">{activeRows.length}</strong></span>
                            {recapType === 'REMIDI' && (
                                <>
                                    <span>•</span>
                                    <span>طلاب التكميلي: <strong className="text-emerald-700 tabular-nums">{remidiStudentCount}</strong></span>
                                </>
                            )}
                        </div>
                    </div>

                    <div className="overflow-x-auto max-h-[620px] custom-scrollbar">
                        <table className="w-full text-xs text-center relative border-collapse">
                            <thead className="bg-white text-gray-500 font-bold sticky top-0 z-20 shadow-sm">
                                {viewMode === 'COMBINED' ? (
                                    <>
                                        <tr>
                                            <th rowSpan={2} className="p-2.5 sm:p-3 text-right bg-white min-w-[135px] sm:min-w-[180px] sticky right-0 z-30 border-b border-gray-100 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.05)]">
                                                اسم الطالب
                                            </th>
                                            {activeSubjects.map((s, sIdx) => (
                                                <th key={`${s.id}_${sIdx}`} colSpan={3} className="p-2 text-center bg-gray-50/40 border-b border-gray-100 border-l border-gray-50">
                                                    <div className="truncate w-24 mx-auto text-emerald-950 font-bold text-[10px]" title={s.name}>{s.name}</div>
                                                </th>
                                            ))}
                                            <th colSpan={2} className="p-2 bg-emerald-50/50 text-emerald-900 border-b border-emerald-100">النتيجة النهائية</th>
                                        </tr>
                                        <tr>
                                            {activeSubjects.map((s, sIdx) => (
                                                <React.Fragment key={`${s.id}_sub_${sIdx}`}>
                                                    <th className="p-1 text-[9px] bg-gray-50/30 min-w-[34px] text-gray-400 border-l border-gray-50">ف1</th>
                                                    <th className="p-1 text-[9px] bg-gray-50/30 min-w-[34px] text-gray-400 border-l border-gray-50">ف2</th>
                                                    <th className="p-1 text-[9px] bg-gray-100/50 min-w-[42px] font-extrabold text-gray-700 border-l border-gray-100">معدل</th>
                                                </React.Fragment>
                                            ))}
                                            <th className="p-1 text-[9px] bg-emerald-50/30 text-emerald-800 font-bold border-l border-emerald-100">المجموع</th>
                                            <th className="p-1 text-[9px] bg-emerald-100/50 text-emerald-900 font-extrabold border-l border-emerald-100">المعدل</th>
                                        </tr>
                                    </>
                                ) : (
                                    <tr>
                                        <th className="p-2.5 sm:p-3 text-right bg-white z-10 min-w-[135px] sm:min-w-[180px] sticky right-0 border-b border-gray-100 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.05)]">
                                            اسم الطالب
                                        </th>
                                        {activeSubjects.map((s, sIdx) => (
                                            <th key={`${s.id}_${sIdx}`} className="p-2.5 sm:p-3 min-w-[100px] sm:min-w-[110px] border-b border-gray-100 border-l border-gray-50">
                                                <div className="truncate w-24 sm:w-28 mx-auto text-gray-800 text-[10px] font-bold" title={s.name}>{s.name}</div>
                                            </th>
                                        ))}
                                        <th className="p-2.5 sm:p-3 bg-emerald-50/50 text-emerald-800 min-w-[65px] border-b border-emerald-100">المجموع</th>
                                        <th className="p-2.5 sm:p-3 bg-emerald-100/50 text-emerald-900 min-w-[65px] border-b border-emerald-100">النسبة</th>
                                    </tr>
                                )}
                            </thead>
                            <tbody className="divide-y divide-gray-50 bg-white">
                                {activeRows.length === 0 ? (
                                    <tr>
                                        <td colSpan={viewMode === 'COMBINED' ? activeSubjects.length * 3 + 3 : activeSubjects.length + 3} className="py-12 text-center text-gray-400 font-bold">
                                            لا توجد بيانات مطابقة
                                        </td>
                                    </tr>
                                ) : activeRows.map((row, idx) => {
                                    let rowSum = 0;
                                    let count = 0;
                                    let hasFailingScore = false;

                                    if (viewMode === 'COMBINED') {
                                        activeSubjects.forEach(s => {
                                            const g = row.grades[s.id];
                                            if(g) { 
                                                rowSum += g.avg; 
                                                count++;
                                                if (g.sem1 < 60 || g.sem2 < 60 || g.avg < 60) {
                                                    hasFailingScore = true;
                                                }
                                            }
                                        });
                                    } else {
                                        activeSubjects.forEach(s => {
                                            const g = row.grades[s.id];
                                            const val = g ? (viewMode === 'SEM1' ? g.sem1 : g.sem2) : 0;
                                            if(g) { 
                                                rowSum += val; 
                                                count++;
                                                if (val < 60) {
                                                    hasFailingScore = true;
                                                }
                                            }
                                        });
                                    }
                                    const rowFinalAvg = count > 0 ? rowSum / count : 0;
                                    if (rowFinalAvg < 60) {
                                        hasFailingScore = true;
                                    }

                                    const remDetails = (row as ClassRemidiRecapRow).remidiDetails;
                                    const isRemidiStudent = (row as ClassRemidiRecapRow).hasRemidi;

                                    return (
                                        <tr key={row.student.id} className="hover:bg-gray-50/80 transition-colors">
                                            {/* Student name */}
                                            <td className={`p-2 sm:p-2.5 text-right sticky right-0 bg-white z-10 font-bold border-l border-gray-50 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.02)] ${hasFailingScore ? 'text-red-600 bg-red-50/20' : 'text-gray-800'}`}>
                                                <div className="flex items-center gap-1.5 sm:gap-2">
                                                    <span className="text-[9px] font-normal text-gray-300 w-3.5 sm:w-4 tabular-nums">{idx + 1}</span>
                                                    <div className="flex-1 min-w-0">
                                                        <div className={`text-[11px] truncate w-24 sm:w-36 ${hasFailingScore ? 'text-red-600 font-extrabold' : 'text-gray-800'}`}>
                                                            {row.student.name}
                                                        </div>
                                                        <div className="flex items-center gap-1.5 mt-0.5">
                                                            <span className={`text-[9px] font-mono tabular-nums font-normal ${hasFailingScore ? 'text-red-400' : 'text-gray-400'}`}>
                                                                {row.student.id}
                                                            </span>
                                                            {isRemidiStudent && (
                                                                <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[8px] px-1 py-0.2 rounded font-bold">
                                                                    تكميلي
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                    {hasFailingScore && (
                                                        <span className="hidden sm:inline-block bg-red-50 text-red-600 border border-red-200 text-[8px] px-1 py-0.5 rounded font-bold shrink-0">
                                                            دون 60
                                                        </span>
                                                    )}
                                                </div>
                                            </td>

                                            {/* Subjects */}
                                            {activeSubjects.map((s, sIdx) => {
                                                const g = row.grades[s.id];
                                                const subRem = remDetails ? remDetails[s.id] : undefined;

                                                if (viewMode === 'COMBINED') {
                                                    const s1 = g?.sem1 || 0;
                                                    const s2 = g?.sem2 || 0;
                                                    const avg = g?.avg || 0;

                                                    return (
                                                        <React.Fragment key={`${s.id}_${sIdx}`}>
                                                            {/* Sem 1 */}
                                                            <td className={`p-1 text-[10px] border-l border-gray-50 tabular-nums ${
                                                                g && s1 < 60 ? 'text-red-600 font-bold bg-red-50/60' : 
                                                                subRem?.isRemidiSem1 ? 'text-emerald-800 font-extrabold bg-emerald-50/60' : 'text-gray-600'
                                                            }`}>
                                                                {g ? (
                                                                    <div className="flex flex-col items-center" title={subRem?.isRemidiSem1 ? `درجة تكميلي أصلية: ${s1} (السابقة: ${subRem.initialSem1})` : undefined}>
                                                                        <span>{s1}</span>
                                                                        {subRem?.isRemidiSem1 && (
                                                                            <span className="text-[7px] text-emerald-600 font-bold scale-90">تكميلي</span>
                                                                        )}
                                                                    </div>
                                                                ) : '-'}
                                                            </td>

                                                            {/* Sem 2 */}
                                                            <td className={`p-1 text-[10px] border-l border-gray-50 tabular-nums ${
                                                                g && s2 < 60 ? 'text-red-600 font-bold bg-red-50/60' : 
                                                                subRem?.isRemidiSem2 ? 'text-emerald-800 font-extrabold bg-emerald-50/60' : 'text-gray-600'
                                                            }`}>
                                                                {g ? (
                                                                    <div className="flex flex-col items-center" title={subRem?.isRemidiSem2 ? `درجة تكميلي أصلية: ${s2} (السابقة: ${subRem.initialSem2})` : undefined}>
                                                                        <span>{s2}</span>
                                                                        {subRem?.isRemidiSem2 && (
                                                                            <span className="text-[7px] text-emerald-600 font-bold scale-90">تكميلي</span>
                                                                        )}
                                                                    </div>
                                                                ) : '-'}
                                                            </td>

                                                            {/* Avg */}
                                                            <td className={`p-1 border-l border-gray-100 font-bold text-[10px] tabular-nums ${
                                                                g && avg < 60 ? 'text-red-600 bg-red-100/50' : 'bg-gray-50/30 text-gray-800'
                                                            }`}>
                                                                {g ? avg.toFixed(1) : '-'}
                                                            </td>
                                                        </React.Fragment>
                                                    );
                                                } else {
                                                    const val = g ? (viewMode === 'SEM1' ? g.sem1 : g.sem2) : 0;
                                                    const isRem = viewMode === 'SEM1' ? subRem?.isRemidiSem1 : subRem?.isRemidiSem2;
                                                    const initialVal = viewMode === 'SEM1' ? subRem?.initialSem1 : subRem?.initialSem2;

                                                    return (
                                                        <td key={`${s.id}_${sIdx}`} className="p-2 border-l border-gray-50 tabular-nums">
                                                            {g ? (
                                                                <div className="flex flex-col items-center" title={isRem ? `درجة تكميلي أصلية: ${val} (السابقة: ${initialVal})` : undefined}>
                                                                    <span className={`font-bold px-2 py-0.5 rounded-md text-[10px] ${
                                                                        val < 60 ? 'bg-red-100 text-red-600' : 
                                                                        isRem ? 'bg-emerald-100 text-emerald-800 font-extrabold border border-emerald-200' : 'text-gray-700'
                                                                    }`}>
                                                                        {val}
                                                                    </span>
                                                                    {isRem && (
                                                                        <span className="text-[8px] text-emerald-700 font-bold mt-0.5">
                                                                            أصلية (سابقاً: {initialVal})
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            ) : <span className="text-gray-300 text-[10px]">-</span>}
                                                        </td>
                                                    );
                                                }
                                            })}

                                            {/* Total */}
                                            <td className="p-1.5 bg-emerald-50/20 font-bold text-emerald-800 text-[10px] border-l border-emerald-50 tabular-nums">
                                                {viewMode === 'COMBINED' ? rowSum.toFixed(1) : rowSum}
                                            </td>

                                            {/* Final Avg */}
                                            <td className={`p-1.5 font-extrabold text-[10px] border-l border-emerald-100 tabular-nums ${rowFinalAvg < 60 ? 'bg-red-100 text-red-600' : 'bg-emerald-50/40 text-emerald-900'}`}>
                                                {rowFinalAvg.toFixed(2)}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            ) : (
                <div className="flex flex-col items-center justify-center py-24 text-gray-400 border border-dashed border-gray-300 rounded-2xl bg-gray-50/30">
                    <svg className="w-14 h-14 mb-3 opacity-30 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                    <p className="font-bold text-sm text-gray-500">اختر الفصل الدراسي لعرض كشف الدرجات</p>
                </div>
            )}
        </div>
    );
};

