import React, { useState, useEffect, useMemo } from 'react';
import { User, SubjectView, ExamPeriodType, ExamPaperRecord } from '../../types';
import {
  DEFAULT_EXAM_INSTRUCTION,
  DEFAULT_EXAM_DURATION,
  MULTI_LECTURER_LABEL,
  getExamSettings,
  isExamPeriodInputOpen,
  getExamPaperForSubject,
  getExamPaperId,
  getLecturerExamSubjects,
  isMultiLecturerClassSubject,
  saveExamPaper,
  requestExamPaperEditUnlock,
  subscribeToData
} from '../../services/dataService';
import { showSuccess } from '../../utils/swal';
import { EXAM_PERIOD_OPTIONS } from './examHelpers';
import { ExamPaperEditorForm } from './ExamPaperEditorForm';

// ============================================================================
// 1. LECTURER EXAM QUESTION VIEW (FOR LECTURER DASHBOARD)
// ============================================================================
interface LecturerExamEditorProps {
  user: User;
  selectedYearId: string;
  yearName: string;
  subjects?: SubjectView[];
}

export const LecturerExamEditor: React.FC<LecturerExamEditorProps> = ({
  user,
  selectedYearId,
  yearName
}) => {
  const [selectedPeriod, setSelectedPeriod] = useState<ExamPeriodType>('UAS_SEM1');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    const unsubscribe = subscribeToData(() => setDataVersion(v => v + 1));
    return () => unsubscribe();
  }, []);

  // Subjects this lecturer is authorized to prepare exam papers for in the selected period
  const periodSubjects = useMemo(
    () => (selectedYearId && user.id ? getLecturerExamSubjects(user.id, selectedYearId, selectedPeriod) : []),
    [user.id, selectedYearId, selectedPeriod, dataVersion]
  );

  // If lecturer only teaches Semester 2 subjects (lecturerIdSem2), auto-switch from default UAS_SEM1 to UAS_SEM2
  useEffect(() => {
    if (!selectedYearId || !user.id) return;
    if (selectedPeriod === 'UAS_SEM1' && periodSubjects.length === 0) {
      const sem2Subs = getLecturerExamSubjects(user.id, selectedYearId, 'UAS_SEM2');
      if (sem2Subs.length > 0) {
        setSelectedPeriod('UAS_SEM2');
      }
    }
  }, [user.id, selectedYearId, dataVersion]);

  useEffect(() => {
    if (periodSubjects.length > 0) {
      if (!selectedSubjectId || !periodSubjects.some(s => s.id === selectedSubjectId)) {
        setSelectedSubjectId(periodSubjects[0].id);
      }
    } else if (selectedSubjectId) {
      setSelectedSubjectId('');
    }
  }, [periodSubjects, selectedSubjectId]);

  const activeSubject = useMemo(
    () => periodSubjects.find(s => s.id === selectedSubjectId) || null,
    [periodSubjects, selectedSubjectId]
  );

  const periodInputOpen = isExamPeriodInputOpen(selectedYearId, selectedPeriod);

  // Check if any subject assigned to this lecturer has REVISION requests across any period in this year
  const revisionAlertsForLecturer = useMemo(() => {
    const alerts: Array<{ subject: SubjectView; paper: ExamPaperRecord; periodLabel: string }> = [];
    if (!selectedYearId || !user.id) return alerts;
    EXAM_PERIOD_OPTIONS.forEach(opt => {
      const subsForPeriod = getLecturerExamSubjects(user.id, selectedYearId, opt.id);
      subsForPeriod.forEach(sub => {
        const p = getExamPaperForSubject(selectedYearId, sub.id, opt.id);
        if (p && p.status === 'REVISION') {
          alerts.push({
            subject: sub,
            paper: p,
            periodLabel: opt.shortLabel
          });
        }
      });
    });
    return alerts;
  }, [user.id, selectedYearId, dataVersion]);

  const currentPaper: ExamPaperRecord | null = useMemo(() => {
    if (!activeSubject || !selectedYearId) return null;
    const existing = getExamPaperForSubject(selectedYearId, activeSubject.id, selectedPeriod);
    if (existing) return existing;

    const semester: 1 | 2 =
      selectedPeriod === 'UAS_SEM2' || selectedPeriod === 'REMIDI_SEM2' ? 2 : 1;
    const isRemidi = selectedPeriod === 'REMIDI_SEM1' || selectedPeriod === 'REMIDI_SEM2';
    const settings = getExamSettings(selectedYearId);
    const isMulti = Boolean(activeSubject.isMultiLecturerGroup || isMultiLecturerClassSubject(activeSubject.id));

    return {
      id: getExamPaperId(selectedYearId, activeSubject.id, selectedPeriod),
      academicYearId: selectedYearId,
      classId: activeSubject.classId,
      className: activeSubject.className,
      classGender: activeSubject.classId.endsWith('_F') ? 'FEMALE' : 'MALE',
      classSubjectId: activeSubject.id,
      subjectName: activeSubject.subjectName,
      subjectCode: activeSubject.subjectCode,
      lecturerId: user.id,
      lecturerName: user.name,
      isMultiLecturerGroup: isMulti,
      displayLecturerName: isMulti ? MULTI_LECTURER_LABEL : user.name,
      period: selectedPeriod,
      semester,
      isRemidi,
      status: 'DRAFT',
      instructionText: settings.defaultInstructionText || DEFAULT_EXAM_INSTRUCTION,
      durationText: settings.defaultDurationText || DEFAULT_EXAM_DURATION,
      questions: [],
      updatedAt: ''
    };
  }, [activeSubject, selectedYearId, selectedPeriod, user.id, user.name, dataVersion]);

  // Other classes' exam papers belonging to this lecturer in the same period (for quick copying uniform questions)
  const copyablePapers = useMemo(() => {
    if (!activeSubject || !selectedYearId) return [];
    const list: ExamPaperRecord[] = [];
    for (const sub of periodSubjects) {
      if (sub.id === activeSubject.id) continue;
      const p = getExamPaperForSubject(selectedYearId, sub.id, selectedPeriod);
      if (p && p.questions.length > 0) {
        list.push(p);
      }
    }
    return list.sort((a, b) => {
      const aSame = a.subjectCode === activeSubject.subjectCode ? 0 : 1;
      const bSame = b.subjectCode === activeSubject.subjectCode ? 0 : 1;
      if (aSame !== bSame) return aSame - bSame;
      return a.className.localeCompare(b.className, 'ar');
    });
  }, [activeSubject, periodSubjects, selectedYearId, selectedPeriod, dataVersion]);

  const isLockedForLecturer = useMemo(() => {
    if (!currentPaper) return true;
    if (currentPaper.status === 'REVISION') return false;
    if (currentPaper.status === 'DRAFT' && currentPaper.editRequestStatus === 'APPROVED') return false;
    if (!periodInputOpen) return true;
    return (
      currentPaper.status === 'SUBMITTED' ||
      currentPaper.status === 'RESUBMITTED' ||
      currentPaper.status === 'APPROVED'
    );
  }, [currentPaper, periodInputOpen]);

  const handleLecturerSaveDraft = async (updated: ExamPaperRecord) => {
    await saveExamPaper({
      ...updated,
      status: updated.status === 'REVISION' ? 'REVISION' : 'DRAFT',
      isAdminDraft: undefined
    });
    showSuccess(
      'تم حفظ مسودة الأسئلة بنجاح (خاصة بك فقط — لن تظهر للإدارة إلا بعد الضغط على «إرسال النهائي»).'
    );
  };

  const handleLecturerAutoSaveDraft = async (
    updated: ExamPaperRecord
  ): Promise<ExamPaperRecord> => {
    return saveExamPaper({
      ...updated,
      status: updated.status === 'REVISION' ? 'REVISION' : 'DRAFT',
      isAdminDraft: undefined
    });
  };

  const handleLecturerSubmitFinal = async (updated: ExamPaperRecord) => {
    const saved = await saveExamPaper({ ...updated, status: 'SUBMITTED', isAdminDraft: undefined });
    if (saved.status === 'RESUBMITTED') {
      showSuccess('تم إرسال الأسئلة المعدلة بعد المراجعة بنجاح إلى لجنة الاختبارات.');
    } else {
      showSuccess('تم إرسال الأسئلة النهائية بنجاح إلى لجنة الاختبارات.');
    }
  };

  const handleLecturerRequestEditUnlock = async (paper: ExamPaperRecord, reason: string) => {
    await requestExamPaperEditUnlock(paper.id, reason, user.name);
    showSuccess('تم تسجيل طلب فتح التعديل بنجاح وبانتظار موافقة مسؤول الأسئلة.');
  };

  // Period Selector Dropdown (always accessible even when selected period has no subjects)
  const periodSelectorNode = (
    <div className="flex items-center bg-slate-50 border border-slate-200/90 rounded-xl px-3 h-9 w-full">
      <span className="text-[11px] font-bold text-slate-400 ml-1.5 shrink-0">الفترة:</span>
      <select
        value={selectedPeriod}
        onChange={e => setSelectedPeriod(e.target.value as ExamPeriodType)}
        className="bg-transparent text-xs font-extrabold text-slate-900 focus:outline-none cursor-pointer w-full truncate"
        aria-label="فترة الاختبار"
      >
        {EXAM_PERIOD_OPTIONS.map(opt => {
          const isOpen = isExamPeriodInputOpen(selectedYearId, opt.id);
          return (
            <option key={opt.id} value={opt.id}>
              {opt.label} {!isOpen ? '(مغلق)' : ''}
            </option>
          );
        })}
      </select>
    </div>
  );

  if (!currentPaper) {
    return (
      <div className="space-y-3 font-tajawal" dir="rtl">
        <div className="bg-white border border-slate-200/90 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-xs font-extrabold text-slate-700">اختر فترة الاختبار لعرض المقررات المسندة إليك لإعداد الأسئلة:</div>
          <div className="w-full sm:w-64">{periodSelectorNode}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500 text-sm font-bold space-y-1.5">
          <div>لا توجد أوراق أسئلة مسندة إليك في هذه الفترة الدراسية.</div>
          <div className="text-xs font-normal text-slate-400">
            (ملاحظة: في المقررات ذات المجموعات المتعددة، يتولى المدرس الأساسي للمقرر إعداد ورقة الاختبار الموحدة باسم «{MULTI_LECTURER_LABEL}»، كما يمكنك تبديل الفترة بين الفصل الأول والفصل الثاني أعلاه.)
          </div>
        </div>
      </div>
    );
  }

  // Subject Selector Dropdown (Full-width on mobile < 640px)
  const subjectSelectorNode = (
    <div className="flex items-center bg-slate-50 border border-slate-200/90 rounded-xl px-3 h-9 w-full">
      <span className="text-[11px] font-bold text-slate-400 ml-1.5 shrink-0">المقرر:</span>
      <select
        value={selectedSubjectId}
        onChange={e => setSelectedSubjectId(e.target.value)}
        className="bg-transparent text-xs font-extrabold text-slate-900 focus:outline-none cursor-pointer w-full truncate"
        aria-label="اختر المقرر"
      >
        {periodSubjects.map(sub => {
          const p = getExamPaperForSubject(selectedYearId, sub.id, selectedPeriod);
          const statusSuffix =
            p && p.questions.length > 0
              ? p.editRequestStatus === 'PENDING'
                ? ' [طلب فتح تعديل]'
                : p.status === 'DRAFT' && p.editRequestStatus === 'APPROVED'
                ? ' [مفتوح للتعديل]'
                : p.status === 'REVISION'
                ? ' [مطلوب تعديل]'
                : p.status === 'RESUBMITTED'
                ? ' [تم التعديل]'
                : p.status === 'APPROVED'
                ? ' [معتمد]'
                : p.status === 'SUBMITTED'
                ? ' [مرسلة]'
                : ' [مسودة]'
              : '';
          const multiTag = sub.isMultiLecturerGroup ? ` (${MULTI_LECTURER_LABEL})` : '';
          return (
            <option key={sub.id} value={sub.id}>
              {sub.subjectName} — {sub.className} ({sub.classId.endsWith('_F') ? 'بنات' : 'بنين'}){multiTag}{statusSuffix}
            </option>
          );
        })}
      </select>
    </div>
  );

  return (
    <div className="space-y-3 font-tajawal" dir="rtl">
      {/* Top Notification Banner for Lecturer if any subject has Revision Notes from the Exam Committee */}
      {revisionAlertsForLecturer.length > 0 && (
        <div className="bg-red-50 border border-red-300 rounded-2xl p-3.5 space-y-2">
          <div className="text-xs sm:text-sm font-extrabold text-red-900">
            تنبيه من لجنة الاختبارات: توجد ملاحظات مراجعة وتعديل مطلوبة على ({revisionAlertsForLecturer.length}) مقرر:
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {revisionAlertsForLecturer.map(item => (
              <button
                key={item.paper.id}
                type="button"
                onClick={() => {
                  setSelectedPeriod(item.paper.period);
                  setSelectedSubjectId(item.subject.id);
                }}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-red-100/70 border border-red-300 text-red-950 text-xs font-extrabold transition-colors text-right cursor-pointer"
              >
                <span>
                  {item.subject.subjectName} — {item.subject.className} ({item.periodLabel})
                </span>
                <span className="mr-2 underline text-red-700">فتح وتعديل الآن ←</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <ExamPaperEditorForm
        paper={currentPaper}
        yearName={yearName}
        isLocked={isLockedForLecturer}
        isAdminMode={false}
        subjectSelector={subjectSelectorNode}
        periodSelector={periodSelectorNode}
        copyablePapers={copyablePapers}
        onSaveDraft={handleLecturerSaveDraft}
        onAutoSaveDraft={handleLecturerAutoSaveDraft}
        onSubmitFinal={handleLecturerSubmitFinal}
        onRequestEditUnlock={handleLecturerRequestEditUnlock}
      />
    </div>
  );
};
