import React, { useState, useEffect, useMemo } from 'react';
import { User, SubjectView, ExamPeriodType, ExamPaperRecord } from '../../types';
import {
  DEFAULT_EXAM_INSTRUCTION,
  DEFAULT_EXAM_DURATION,
  getExamSettings,
  isExamPeriodInputOpen,
  getExamPaperForSubject,
  getExamPaperId,
  saveExamPaper,
  requestExamPaperEditUnlock,
  subscribeToData
} from '../../services/dataService';
import { showSuccess, showError } from '../../utils/swal';
import { EXAM_PERIOD_OPTIONS } from './examHelpers';
import { ExamPaperEditorForm } from './ExamPaperEditorForm';

// ============================================================================
// 1. LECTURER EXAM QUESTION VIEW (FOR LECTURER DASHBOARD)
// ============================================================================
interface LecturerExamEditorProps {
  user: User;
  selectedYearId: string;
  yearName: string;
  subjects: SubjectView[];
}

export const LecturerExamEditor: React.FC<LecturerExamEditorProps> = ({
  user,
  selectedYearId,
  yearName,
  subjects
}) => {
  const [selectedPeriod, setSelectedPeriod] = useState<ExamPeriodType>('UAS_SEM1');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');

  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    const unsubscribe = subscribeToData(() => setDataVersion(v => v + 1));
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (subjects.length > 0 && (!selectedSubjectId || !subjects.some(s => s.id === selectedSubjectId))) {
      setSelectedSubjectId(subjects[0].id);
    }
  }, [subjects, selectedSubjectId]);

  const activeSubject = useMemo(
    () => subjects.find(s => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );

  const periodInputOpen = isExamPeriodInputOpen(selectedYearId, selectedPeriod);

  // Check if any subject assigned to this lecturer has REVISION requests across any period in this year
  const revisionAlertsForLecturer = useMemo(() => {
    const alerts: Array<{ subject: SubjectView; paper: ExamPaperRecord; periodLabel: string }> = [];
    subjects.forEach(sub => {
      EXAM_PERIOD_OPTIONS.forEach(opt => {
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
  }, [subjects, selectedYearId, dataVersion]);

  const currentPaper: ExamPaperRecord | null = useMemo(() => {
    if (!activeSubject || !selectedYearId) return null;
    const existing = getExamPaperForSubject(selectedYearId, activeSubject.id, selectedPeriod);
    if (existing) return existing;

    const semester: 1 | 2 =
      selectedPeriod === 'UAS_SEM2' || selectedPeriod === 'REMIDI_SEM2' ? 2 : 1;
    const isRemidi = selectedPeriod === 'REMIDI_SEM1' || selectedPeriod === 'REMIDI_SEM2';
    const settings = getExamSettings(selectedYearId);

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
      status: updated.status === 'REVISION' ? 'REVISION' : 'DRAFT'
    });
    showSuccess('تم حفظ مسودة الأسئلة بنجاح (يمكنك تعديلها في أي وقت قبل الإرسال النهائي).');
  };

  const handleLecturerAutoSaveDraft = async (
    updated: ExamPaperRecord
  ): Promise<ExamPaperRecord> => {
    return saveExamPaper({
      ...updated,
      status: updated.status === 'REVISION' ? 'REVISION' : 'DRAFT'
    });
  };

  const handleLecturerSubmitFinal = async (updated: ExamPaperRecord) => {
    const saved = await saveExamPaper({ ...updated, status: 'SUBMITTED' });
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

  if (!currentPaper) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-500 text-sm font-bold font-tajawal" dir="rtl">
        لا توجد مقررات مسندة إليك في هذا العام الجامعي.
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
        {subjects.map(sub => {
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
          return (
            <option key={sub.id} value={sub.id}>
              {sub.subjectName} — {sub.className} ({sub.classId.endsWith('_F') ? 'بنات' : 'بنين'}){statusSuffix}
            </option>
          );
        })}
      </select>
    </div>
  );

  // Period Selector Dropdown (Full-width on mobile < 640px)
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
        onSaveDraft={handleLecturerSaveDraft}
        onAutoSaveDraft={handleLecturerAutoSaveDraft}
        onSubmitFinal={handleLecturerSubmitFinal}
        onRequestEditUnlock={handleLecturerRequestEditUnlock}
      />
    </div>
  );
};

