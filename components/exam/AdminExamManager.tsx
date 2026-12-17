import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  User,
  Role,
  Class,
  SubjectView,
  ExamPeriodType,
  ExamPaperStatus,
  ExamPaperRecord
} from '../../types';
import {
  DEFAULT_LOGO_URL,
  DEFAULT_EXAM_INSTRUCTION,
  DEFAULT_EXAM_DURATION,
  apiGet,
  apiPost,
  getExamSettings,
  saveExamSettings,
  toggleExamPeriodAccess,
  isExamPeriodInputOpen,
  getExamPapersByYear,
  getExamPaperForSubject,
  getExamPaperId,
  saveExamPaper,
  updateExamPaperStatus,
  bulkApproveExamPapers,
  toggleExamPaperEnvelopePrinted,
  bulkMarkExamPapersEnvelopePrinted,
  getLecturerWhatsAppPhone,
  saveLecturerWhatsAppPhone,
  getExamPeriodArabicLabel,
  extractGoogleDocIdFromInput,
  normalizeGender,
  approveExamPaperEditUnlock,
  rejectExamPaperEditUnlock,
  isAdminSoalPutra,
  isAdminSoalPutri,
  isFemaleScopedAdmin,
  isMultiLecturerClassSubject,
  isPrivateLecturerDraft,
  MULTI_LECTURER_LABEL,
  subscribeToData
} from '../../services/dataService';
import { showSuccess, showError, confirmAction } from '../../utils/swal';
import { parseExamQuestionsFromWordFile } from '../../utils/examWordHelper';
import {
  EXAM_KOP_IMAGE_URL,
  EXAM_PERIOD_OPTIONS
} from './examHelpers';
import {
  openSinglePageA4PrintWindow,
  openBulkA4PrintWindow,
  buildRevisionWhatsAppUrl
} from './examPrintEngine';
import { ExamPaperEditorForm } from './ExamPaperEditorForm';

// ============================================================================
// 2. ADMIN & SPECIAL TEAM EXAM QUESTION MANAGER (FOR ADMIN DASHBOARD)
// ============================================================================
type BulkPrintStatusCategory =
  | 'FOR_REVIEW'
  | 'RESUBMITTED_ONLY'
  | 'FINAL_APPROVED'
  | 'FINAL_UNPRINTED'
  | 'ALL_ENTERED';

interface AdminExamManagerProps {
  user: User;
  selectedYearId: string;
  yearName: string;
  classes: Class[];
  subjects: SubjectView[];
  lecturers: User[];
  logoUrl?: string;
}

export const AdminExamManager: React.FC<AdminExamManagerProps> = ({
  user,
  selectedYearId,
  yearName,
  classes,
  subjects,
  lecturers,
  logoUrl = DEFAULT_LOGO_URL
}) => {
  const isExamPutriAdmin = isAdminSoalPutri(user);
  const isExamPutraAdmin = isAdminSoalPutra(user);
  const isPutriAdmin = isFemaleScopedAdmin(user);
  const isPutraOnlyAdmin = isExamPutraAdmin;
  const lockedGender: 'MALE' | 'FEMALE' | null = isPutriAdmin
    ? 'FEMALE'
    : isPutraOnlyAdmin
      ? 'MALE'
      : null;

  const [selectedPeriod, setSelectedPeriod] = useState<ExamPeriodType>('UAS_SEM1');
  const [selectedGender, setSelectedGender] = useState<'ALL' | 'MALE' | 'FEMALE'>(
    lockedGender || 'ALL'
  );
  const [selectedClassId, setSelectedClassId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Bulk Print Panel Dropdown States
  const [bulkPrintClassId, setBulkPrintClassId] = useState<string>('ALL');
  const [bulkPrintCategory, setBulkPrintCategory] = useState<BulkPrintStatusCategory>('FOR_REVIEW');

  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    const unsubscribe = subscribeToData(() => setDataVersion(v => v + 1));
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (lockedGender) {
      setSelectedGender(lockedGender);
    }
  }, [lockedGender]);

  // Modal / Direct Editor States
  const [editingPaper, setEditingPaper] = useState<ExamPaperRecord | null>(null);
  const [revisionModalPaper, setRevisionModalPaper] = useState<ExamPaperRecord | null>(null);
  const [revisionNotesInput, setRevisionNotesInput] = useState<string>('');
  const [lecturerPhoneInput, setLecturerPhoneInput] = useState<string>('');
  const [showTemplateGuideModal, setShowTemplateGuideModal] = useState<boolean>(false);
  const adminWordInputRef = useRef<HTMLInputElement>(null);
  const adminWordTargetRowRef = useRef<(typeof monitoringRows)[0] | null>(null);

  const examSettings = getExamSettings(selectedYearId);
  const [templateIdInput, setTemplateIdInput] = useState<string>(
    examSettings.googleDocTemplateId || ''
  );

  useEffect(() => {
    setTemplateIdInput(getExamSettings(selectedYearId).googleDocTemplateId || '');
  }, [selectedYearId, examSettings.googleDocTemplateId]);

  const classMap = useMemo(() => new Map(classes.map(c => [c.id, c])), [classes]);
  const lecturerMap = useMemo(() => new Map(lecturers.map(l => [l.id, l])), [lecturers]);

  const filteredClasses = useMemo(() => {
    return classes.filter(c => {
      const g = normalizeGender(c.gender);
      if (lockedGender && g !== lockedGender) return false;
      if (selectedGender !== 'ALL' && g !== selectedGender) return false;
      return true;
    });
  }, [classes, lockedGender, selectedGender]);

  const periodSemester: 1 | 2 =
    selectedPeriod === 'UAS_SEM2' || selectedPeriod === 'REMIDI_SEM2' ? 2 : 1;

  // Build unified monitoring list of all class subjects in this year
  const monitoringRows = useMemo(() => {
    return subjects
      .filter(sub => {
        const cls = classMap.get(sub.classId);
        const g = cls ? normalizeGender(cls.gender) : 'MALE';
        if (lockedGender && g !== lockedGender) return false;
        if (selectedGender !== 'ALL' && g !== selectedGender) return false;
        if (selectedClassId !== 'ALL' && sub.classId !== selectedClassId) return false;
        return true;
      })
      .map(sub => {
        const cls = classMap.get(sub.classId);
        const gender = cls ? normalizeGender(cls.gender) : 'MALE';
        const effectiveLecturerId =
          periodSemester === 2 && sub.lecturerIdSem2 ? sub.lecturerIdSem2 : sub.lecturerId;
        const lecturer = lecturerMap.get(effectiveLecturerId);
        const coordinatorName = lecturer ? lecturer.name : effectiveLecturerId;
        const isMulti = Boolean(sub.isMultiLecturerGroup || isMultiLecturerClassSubject(sub.id));
        const displayLecturerName = isMulti ? MULTI_LECTURER_LABEL : coordinatorName;
        const rawPaper = getExamPaperForSubject(selectedYearId, sub.id, selectedPeriod);
        const paper = rawPaper && !isPrivateLecturerDraft(rawPaper) ? rawPaper : null;
        const hasQuestions = Boolean(paper && paper.questions.length > 0);
        const effectiveStatus: 'EMPTY' | ExamPaperStatus = !hasQuestions
          ? 'EMPTY'
          : paper!.status;

        return {
          subject: sub,
          className: cls ? cls.name : sub.className,
          gender,
          effectiveLecturerId,
          lecturerName: coordinatorName,
          isMultiLecturerGroup: isMulti,
          displayLecturerName,
          paper,
          hasQuestions,
          questionCount: paper ? paper.questions.length : 0,
          effectiveStatus,
          isPrintedInEnvelope: Boolean(paper?.isPrintedInEnvelope)
        };
      })
      .filter(row => {
        if (statusFilter === 'UNLOCK_REQUEST') {
          if (row.paper?.editRequestStatus !== 'PENDING') return false;
        } else if (statusFilter !== 'ALL' && row.effectiveStatus !== statusFilter) {
          return false;
        }
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          const matchSub = row.subject.subjectName.toLowerCase().includes(q);
          const matchLec =
            row.lecturerName.toLowerCase().includes(q) ||
            row.displayLecturerName.toLowerCase().includes(q);
          const matchCls = row.className.toLowerCase().includes(q);
          if (!matchSub && !matchLec && !matchCls) return false;
        }
        return true;
      });
  }, [
    subjects,
    classMap,
    lecturerMap,
    lockedGender,
    selectedGender,
    selectedClassId,
    selectedYearId,
    selectedPeriod,
    periodSemester,
    statusFilter,
    searchQuery,
    dataVersion
  ]);

  // All pending unlock requests across all periods within this admin's gender scope
  const allPendingUnlockRequests = useMemo(() => {
    const items: Array<{
      subject: SubjectView;
      className: string;
      gender: 'MALE' | 'FEMALE';
      lecturerName: string;
      paper: ExamPaperRecord;
      periodLabel: string;
    }> = [];

    subjects.forEach(sub => {
      const cls = classMap.get(sub.classId);
      const gender = cls ? normalizeGender(cls.gender) : 'MALE';
      if (lockedGender && gender !== lockedGender) return;
      if (selectedGender !== 'ALL' && gender !== selectedGender) return;
      const lecturer = lecturerMap.get(sub.lecturerId);

      EXAM_PERIOD_OPTIONS.forEach(opt => {
        const p = getExamPaperForSubject(selectedYearId, sub.id, opt.id);
        if (p && p.editRequestStatus === 'PENDING') {
          const optSem: 1 | 2 = opt.id === 'UAS_SEM2' || opt.id === 'REMIDI_SEM2' ? 2 : 1;
          const effLecId = optSem === 2 && sub.lecturerIdSem2 ? sub.lecturerIdSem2 : sub.lecturerId;
          const effLec = lecturerMap.get(effLecId);
          items.push({
            subject: sub,
            className: cls ? cls.name : sub.className,
            gender,
            lecturerName: effLec ? effLec.name : p.lecturerName || effLecId,
            paper: p,
            periodLabel: opt.shortLabel
          });
        }
      });
    });

    return items.sort((a, b) =>
      String(b.paper.editRequestAt || '').localeCompare(String(a.paper.editRequestAt || ''))
    );
  }, [subjects, classMap, lecturerMap, lockedGender, selectedGender, selectedYearId, dataVersion]);

  // Summary counts across current gender/class filter
  const stats = useMemo(() => {
    let total = 0;
    let empty = 0;
    let draft = 0;
    let submitted = 0;
    let resubmitted = 0;
    let revision = 0;
    let approved = 0;
    let inEnvelope = 0;
    let unlockRequests = 0;

    subjects.forEach(sub => {
      const cls = classMap.get(sub.classId);
      const g = cls ? normalizeGender(cls.gender) : 'MALE';
      if (lockedGender && g !== lockedGender) return;
      if (selectedGender !== 'ALL' && g !== selectedGender) return;
      if (selectedClassId !== 'ALL' && sub.classId !== selectedClassId) return;

      total++;
      const rawP = getExamPaperForSubject(selectedYearId, sub.id, selectedPeriod);
      const p = rawP && !isPrivateLecturerDraft(rawP) ? rawP : null;
      if (p && p.editRequestStatus === 'PENDING') {
        unlockRequests++;
      }
      if (!p || p.questions.length === 0) {
        empty++;
      } else if (p.status === 'APPROVED') {
        approved++;
        if (p.isPrintedInEnvelope) inEnvelope++;
      } else if (p.status === 'RESUBMITTED') {
        resubmitted++;
      } else if (p.status === 'SUBMITTED') {
        submitted++;
      } else if (p.status === 'REVISION') {
        revision++;
      } else {
        draft++;
      }
    });

    return { total, empty, draft, submitted, resubmitted, revision, approved, inEnvelope, unlockRequests };
  }, [subjects, classMap, lockedGender, selectedGender, selectedClassId, selectedYearId, selectedPeriod, dataVersion]);

  // Compute matching papers for the Bulk Print Dropdown Bar
  const bulkPrintablePapers = useMemo(() => {
    const matched: ExamPaperRecord[] = [];
    subjects.forEach(sub => {
      const cls = classMap.get(sub.classId);
      const g = cls ? normalizeGender(cls.gender) : 'MALE';
      if (lockedGender && g !== lockedGender) return;
      if (selectedGender !== 'ALL' && g !== selectedGender) return;
      if (bulkPrintClassId !== 'ALL' && sub.classId !== bulkPrintClassId) return;

      const rawP = getExamPaperForSubject(selectedYearId, sub.id, selectedPeriod);
      const p = rawP && !isPrivateLecturerDraft(rawP) ? rawP : null;
      if (!p || p.questions.length === 0) return;

      if (bulkPrintCategory === 'FOR_REVIEW') {
        if (p.status === 'SUBMITTED' || p.status === 'RESUBMITTED') matched.push(p);
      } else if (bulkPrintCategory === 'RESUBMITTED_ONLY') {
        if (p.status === 'RESUBMITTED') matched.push(p);
      } else if (bulkPrintCategory === 'FINAL_APPROVED') {
        if (p.status === 'APPROVED') matched.push(p);
      } else if (bulkPrintCategory === 'FINAL_UNPRINTED') {
        if (p.status === 'APPROVED' && !p.isPrintedInEnvelope) matched.push(p);
      } else if (bulkPrintCategory === 'ALL_ENTERED') {
        matched.push(p);
      }
    });
    return matched;
  }, [
    subjects,
    classMap,
    lockedGender,
    selectedGender,
    bulkPrintClassId,
    selectedYearId,
    selectedPeriod,
    bulkPrintCategory
  ]);

  const handleExecuteBulkPrint = () => {
    if (bulkPrintablePapers.length === 0) {
      showError('لا توجد أوراق أسئلة مطابقة لخيارات الطباعة المحددة حالياً.');
      return;
    }
    const targetCls = bulkPrintClassId === 'ALL' ? null : classMap.get(bulkPrintClassId);
    const classTitle = targetCls
      ? `${targetCls.name} (${normalizeGender(targetCls.gender) === 'FEMALE' ? 'بنات' : 'بنين'})`
      : 'جميع الفصول';
    const categoryTitle =
      bulkPrintCategory === 'FOR_REVIEW'
        ? 'الأسئلة المرسلة للمراجعة'
        : bulkPrintCategory === 'RESUBMITTED_ONLY'
        ? 'الأسئلة المعدلة بعد المراجعة'
        : bulkPrintCategory === 'FINAL_APPROVED'
        ? 'الأسئلة المعتمدة النهائية (للمظروف السري)'
        : bulkPrintCategory === 'FINAL_UNPRINTED'
        ? 'الأسئلة المعتمدة غير المحفوظة في المظروف'
        : 'جميع الأسئلة المدخلة';

    openBulkA4PrintWindow(
      bulkPrintablePapers,
      yearName,
      `${classTitle} — ${categoryTitle}`,
      EXAM_KOP_IMAGE_URL
    );
  };

  const handleBulkMarkPrintedInEnvelope = async () => {
    const targetIds = bulkPrintablePapers
      .filter(p => p.status === 'APPROVED' && !p.isPrintedInEnvelope)
      .map(p => p.id);

    if (targetIds.length === 0) {
      showError('جميع الأسئلة المعتمدة في هذه المجموعة مسجلة بالفعل في المظروف السري.');
      return;
    }

    const confirmed = await confirmAction(
      'تأكيد الحفظ في المظروف السري؟',
      `سيتم وضع علامة (تمت الطباعة والحفظ في المظروف السري ✓) على (${targetIds.length}) مقرر معتمد.`,
      'نعم، تم الحفظ في المظروف'
    );
    if (!confirmed) return;

    await bulkMarkExamPapersEnvelopePrinted(targetIds, true);
    showSuccess(`تم تسجيل (${targetIds.length}) مقرر كمحفوظة في المظروف السري.`);
  };

  const handleToggleSingleEnvelopeStatus = async (paper: ExamPaperRecord) => {
    const nextVal = !paper.isPrintedInEnvelope;
    await toggleExamPaperEnvelopePrinted(paper.id, nextVal);
    showSuccess(
      nextVal
        ? `تم تسجيل أسئلة (${paper.subjectName}) في المظروف السري.`
        : `تم إلغاء علامة المظروف السري عن (${paper.subjectName}).`
    );
  };

  const handleTogglePeriodAccess = async (period: ExamPeriodType, nextOpen: boolean) => {
    await toggleExamPeriodAccess(selectedYearId, period, nextOpen);
    showSuccess(
      nextOpen
        ? 'تم فتح صلاحية إدخال الأسئلة للمدرسين.'
        : 'تم إغلاق صلاحية إدخال الأسئلة للمدرسين.'
    );
  };

  const handleApproveSingle = async (paper: ExamPaperRecord) => {
    await updateExamPaperStatus(paper.id, 'APPROVED');
    showSuccess(`تم اعتماد أسئلة مقرر (${paper.subjectName}) بنجاح.`);
  };

  const handleApproveAllSubmitted = async () => {
    const targetPapers = monitoringRows
      .filter(
        r =>
          r.paper &&
          r.hasQuestions &&
          (r.effectiveStatus === 'SUBMITTED' || r.effectiveStatus === 'RESUBMITTED')
      )
      .map(r => r.paper!.id);

    if (targetPapers.length === 0) {
      showError('لا توجد أسئلة مرسلة أو معدلة جاهزة للاعتماد حالياً.');
      return;
    }

    const confirmed = await confirmAction(
      'اعتماد جميع الأسئلة المرسلة والمعدلة؟',
      `سيتم اعتماد (${targetPapers.length}) ورقة أسئلة دفعة واحدة واعتبارها نهائية وجاهزة للطباعة للمظروف السري.`,
      'نعم، اعتمد الكل'
    );
    if (!confirmed) return;

    await bulkApproveExamPapers(targetPapers);
    showSuccess(`تم اعتماد (${targetPapers.length}) ورقة أسئلة بنجاح.`);
  };

  const handleOpenRevisionModal = (paper: ExamPaperRecord) => {
    setRevisionModalPaper(paper);
    setRevisionNotesInput(paper.revisionNotes || paper.previousRevisionNotes || '');
    setLecturerPhoneInput(getLecturerWhatsAppPhone(paper.lecturerId));
  };

  const handleConfirmRequestRevision = async (openWhatsAppAfterSave: boolean = false) => {
    if (!revisionModalPaper) return;
    const finalNotes =
      revisionNotesInput.trim() ||
      'يرجى مراجعة الأسئلة وتعديلها وفق توجيهات رئيس لجنة الاختبارات ثم إعادة إرسالها.';

    if (lecturerPhoneInput.trim()) {
      saveLecturerWhatsAppPhone(revisionModalPaper.lecturerId, lecturerPhoneInput.trim());
    }

    const targetPaper = revisionModalPaper;
    const phoneToUse = lecturerPhoneInput.trim();

    await updateExamPaperStatus(targetPaper.id, 'REVISION', finalNotes);
    if (editingPaper && editingPaper.id === targetPaper.id) {
      setEditingPaper({
        ...editingPaper,
        status: 'REVISION',
        revisionNotes: finalNotes
      });
    }
    setRevisionModalPaper(null);
    setRevisionNotesInput('');
    showSuccess('تم فتح قفل التعديل للمدرس وحفظ ملاحظات المراجعة في النظام.');

    if (openWhatsAppAfterSave) {
      const waUrl = buildRevisionWhatsAppUrl(targetPaper, yearName, finalNotes, phoneToUse);
      const link = document.createElement('a');
      link.href = waUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  const handleSendWhatsAppForPaperRow = (paper: ExamPaperRecord) => {
    const savedPhone = getLecturerWhatsAppPhone(paper.lecturerId);
    const notes =
      paper.revisionNotes ||
      paper.previousRevisionNotes ||
      'يرجى مراجعة الأسئلة وتعديلها وفق توجيهات رئيس لجنة الاختبارات.';
    const waUrl = buildRevisionWhatsAppUrl(paper, yearName, notes, savedPhone);
    const link = document.createElement('a');
    link.href = waUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenAdminDirectEditor = (row: (typeof monitoringRows)[0]) => {
    if (row.paper) {
      setEditingPaper(row.paper);
      return;
    }
    const semester: 1 | 2 =
      selectedPeriod === 'UAS_SEM2' || selectedPeriod === 'REMIDI_SEM2' ? 2 : 1;
    const isRemidi = selectedPeriod === 'REMIDI_SEM1' || selectedPeriod === 'REMIDI_SEM2';
    setEditingPaper({
      id: getExamPaperId(selectedYearId, row.subject.id, selectedPeriod),
      academicYearId: selectedYearId,
      classId: row.subject.classId,
      className: row.className,
      classGender: row.gender,
      classSubjectId: row.subject.id,
      subjectName: row.subject.subjectName,
      subjectCode: row.subject.subjectCode,
      lecturerId: row.effectiveLecturerId,
      lecturerName: row.lecturerName,
      isMultiLecturerGroup: row.isMultiLecturerGroup,
      displayLecturerName: row.displayLecturerName,
      period: selectedPeriod,
      semester,
      isRemidi,
      status: 'DRAFT',
      instructionText: examSettings.defaultInstructionText || DEFAULT_EXAM_INSTRUCTION,
      durationText: examSettings.defaultDurationText || DEFAULT_EXAM_DURATION,
      questions: [],
      updatedAt: ''
    });
  };

  const handleTriggerAdminRowWordUpload = (row: (typeof monitoringRows)[0]) => {
    adminWordTargetRowRef.current = row;
    adminWordInputRef.current?.click();
  };

  const handleAdminRowWordFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetRow = adminWordTargetRowRef.current;
    if (!file || !targetRow) return;

    try {
      const parsed = await parseExamQuestionsFromWordFile(file);
      if (!parsed.questions || parsed.questions.length === 0) {
        showError('لم يتم العثور على أسئلة داخل ملف Word. تأكد من بدء كل سؤال بـ (س1: أو السؤال الأول:).');
        return;
      }

      const semester: 1 | 2 =
        selectedPeriod === 'UAS_SEM2' || selectedPeriod === 'REMIDI_SEM2' ? 2 : 1;
      const isRemidi = selectedPeriod === 'REMIDI_SEM1' || selectedPeriod === 'REMIDI_SEM2';

      const basePaper: ExamPaperRecord = targetRow.paper || {
        id: getExamPaperId(selectedYearId, targetRow.subject.id, selectedPeriod),
        academicYearId: selectedYearId,
        classId: targetRow.subject.classId,
        className: targetRow.className,
        classGender: targetRow.gender,
        classSubjectId: targetRow.subject.id,
        subjectName: targetRow.subject.subjectName,
        subjectCode: targetRow.subject.subjectCode,
        lecturerId: targetRow.effectiveLecturerId,
        lecturerName: targetRow.lecturerName,
        isMultiLecturerGroup: targetRow.isMultiLecturerGroup,
        displayLecturerName: targetRow.displayLecturerName,
        period: selectedPeriod,
        semester,
        isRemidi,
        status: 'SUBMITTED',
        instructionText: examSettings.defaultInstructionText || DEFAULT_EXAM_INSTRUCTION,
        durationText: examSettings.defaultDurationText || DEFAULT_EXAM_DURATION,
        questions: [],
        updatedAt: new Date().toISOString()
      };

      const updatedPaper: ExamPaperRecord = {
        ...basePaper,
        instructionText: parsed.instructionText || basePaper.instructionText,
        questions: parsed.questions,
        status: basePaper.status === 'APPROVED' ? 'APPROVED' : 'SUBMITTED',
        updatedAt: new Date().toISOString()
      };

      await saveExamPaper(updatedPaper);
      showSuccess(
        `تم استيراد وحفظ (${parsed.questions.length}) أسئلة لمقرر (${targetRow.subject.subjectName}) من ملف Word بنجاح.`
      );
    } catch (err) {
      showError('تعذر قراءة ملف Word. يرجى التأكد من أن الملف بصيغة (.docx).');
    }
  };

  const handleSaveTemplateSettings = async () => {
    const cleanId = extractGoogleDocIdFromInput(templateIdInput);
    await saveExamSettings({
      ...examSettings,
      academicYearId: selectedYearId,
      googleDocTemplateId: cleanId || undefined
    });
    setShowTemplateGuideModal(false);
    showSuccess('تم حفظ إعدادات قالب Google Docs في قاعدة البيانات.');
  };

  const handlePrintViaGoogleDocsServer = async (paper: ExamPaperRecord) => {
    const docId = examSettings.googleDocTemplateId;
    if (!docId) {
      openSinglePageA4PrintWindow(paper, yearName, EXAM_KOP_IMAGE_URL);
      return;
    }
    try {
      const json = await apiGet({
        action: 'GENERATE_EXAM_PDF',
        paperId: paper.id,
        templateId: docId
      });
      if (json && json.success && json.base64) {
        const linkSource = `data:application/pdf;base64,${json.base64}`;
        const downloadLink = document.createElement('a');
        downloadLink.href = linkSource;
        downloadLink.download = json.filename || `Soal_${paper.subjectName}.pdf`;
        downloadLink.click();
        return;
      }
      openSinglePageA4PrintWindow(paper, yearName, EXAM_KOP_IMAGE_URL);
    } catch (e) {
      openSinglePageA4PrintWindow(paper, yearName, EXAM_KOP_IMAGE_URL);
    }
  };

  const handleSyncExamSpreadsheetTabs = async () => {
    try {
      await apiPost('SYNC_EXAM_SHEETS', {
        yearId: selectedYearId,
        yearName,
        period: selectedPeriod
      });
      showSuccess('تم تحديث شيت قاعدة الأسئلة وشيت المعاينة التفاعلي في Google Spreadsheet بنجاح.');
    } catch (e) {
      showError('تعذر الاتصال بخادم Google Apps Script، يرجى المحاولة مرة أخرى.');
    }
  };

  const handleApproveUnlockRequest = async (paper: ExamPaperRecord) => {
    const ok = await confirmAction(
      'الموافقة على فتح قفل التعديل',
      `هل تريد الموافقة على فتح قفل التعديل لأسئلة مقرر (${paper.subjectName} — ${paper.className}) ليتمكن المدرس من تعديلها وإعادة إرسالها؟`,
      'نعم، فتح التعديل'
    );
    if (!ok) return;
    try {
      const updated = await approveExamPaperEditUnlock(paper.id);
      if (updated && editingPaper && editingPaper.id === paper.id) {
        setEditingPaper(updated);
      }
      showSuccess('تمت الموافقة وفتح قفل التعديل للمدرس بنجاح.');
    } catch (err: any) {
      showError(err?.message || 'فشل فتح قفل التعديل.');
    }
  };

  const handleRejectUnlockRequest = async (paper: ExamPaperRecord) => {
    const ok = await confirmAction(
      'رفض طلب فتح التعديل',
      `هل تريد رفض طلب فتح التعديل لأسئلة مقرر (${paper.subjectName} — ${paper.className})؟`,
      'نعم، رفض الطلب'
    );
    if (!ok) return;
    try {
      const updated = await rejectExamPaperEditUnlock(paper.id);
      if (updated && editingPaper && editingPaper.id === paper.id) {
        setEditingPaper(updated);
      }
      showSuccess('تم رفض طلب فتح التعديل.');
    } catch (err: any) {
      showError(err?.message || 'فشل رفض الطلب.');
    }
  };

  const adminCopyablePapers = useMemo(() => {
    if (!editingPaper) return [];
    const allInPeriod = getExamPapersByYear(selectedYearId, editingPaper.period);
    return allInPeriod
      .filter(p => {
        if (p.id === editingPaper.id || p.questions.length === 0 || isPrivateLecturerDraft(p)) return false;
        if (lockedGender && normalizeGender(p.classGender) !== lockedGender) return false;
        return true;
      })
      .sort((a, b) => {
        const aSame = a.subjectCode === editingPaper.subjectCode ? 0 : 1;
        const bSame = b.subjectCode === editingPaper.subjectCode ? 0 : 1;
        if (aSame !== bSame) return aSame - bSame;
        return a.subjectName.localeCompare(b.subjectName, 'ar');
      });
  }, [editingPaper, selectedYearId, lockedGender, dataVersion]);

  return (
    <div className="space-y-4 sm:space-y-5 font-tajawal" dir="rtl">
      {editingPaper ? (
        <ExamPaperEditorForm
          paper={editingPaper}
          yearName={yearName}
          isLocked={false}
          isAdminMode={true}
          copyablePapers={adminCopyablePapers}
          onBack={() => setEditingPaper(null)}
          onRequestRevision={paperToRevise => handleOpenRevisionModal(paperToRevise)}
          onApproveEditUnlock={handleApproveUnlockRequest}
          onRejectEditUnlock={handleRejectUnlockRequest}
          onSaveDraft={async updated => {
            await saveExamPaper({
              ...updated,
              isAdminDraft:
                updated.status === 'DRAFT' && updated.editRequestStatus !== 'APPROVED'
                  ? true
                  : undefined
            });
            setEditingPaper(null);
            showSuccess('تم حفظ التعديلات على الأسئلة بنجاح.');
          }}
          onAutoSaveDraft={async updated => {
            const nextStatus = updated.status === 'REVISION' ? 'REVISION' : 'DRAFT';
            const saved = await saveExamPaper({
              ...updated,
              status: nextStatus,
              isAdminDraft:
                nextStatus === 'DRAFT' && updated.editRequestStatus !== 'APPROVED'
                  ? true
                  : undefined
            });
            setEditingPaper(prev => (prev && prev.id === saved.id ? saved : prev));
            return saved;
          }}
          onSubmitFinal={async updated => {
            await saveExamPaper({ ...updated, status: 'SUBMITTED', isAdminDraft: undefined });
            setEditingPaper(null);
            showSuccess('تم حفظ الأسئلة بنجاح.');
          }}
          onApproveDirectly={async updated => {
            await saveExamPaper({ ...updated, status: 'APPROVED', isAdminDraft: undefined });
            setEditingPaper(null);
            showSuccess('تم حفظ التعديلات واعتماد الأسئلة نهائياً.');
          }}
        />
      ) : (
        <>
      <input
        ref={adminWordInputRef}
        type="file"
        accept=".docx,.txt"
        onChange={handleAdminRowWordFileSelected}
        className="hidden"
      />

      {/* Pending Lecturer Edit Unlock Requests Banner (Scoped by Putra / Putri Admin) */}
      {allPendingUnlockRequests.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-extrabold text-amber-950 flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-500 text-white text-[11px] font-extrabold tabular-nums shrink-0">
                  {allPendingUnlockRequests.length}
                </span>
                <span>طلبات فتح قفل تعديل الأسئلة من المدرسين (بانتظار الموافقة)</span>
              </div>
              <p className="text-[11px] sm:text-xs font-bold text-amber-800 mt-0.5">
                بعد الموافقة يتم فتح التعديل للمدرس مؤقتاً حتى يقوم بإعادة الإرسال النهائي.
              </p>
            </div>
            {stats.unlockRequests > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'UNLOCK_REQUEST' ? 'ALL' : 'UNLOCK_REQUEST')}
                className="self-start sm:self-center h-8 px-3 rounded-lg border border-amber-400 bg-white hover:bg-amber-100/70 text-amber-950 text-xs font-extrabold transition-colors whitespace-nowrap cursor-pointer"
              >
                {statusFilter === 'UNLOCK_REQUEST'
                  ? 'عرض جميع المقررات'
                  : `تصفية القائمة (${stats.unlockRequests})`}
              </button>
            )}
          </div>

          <div className="space-y-2">
            {allPendingUnlockRequests.map(req => (
              <div
                key={req.paper.id}
                className="bg-white border border-amber-200/90 rounded-xl p-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs sm:text-sm font-extrabold text-slate-900">
                      {req.subject.subjectName}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-extrabold">
                      {req.className} ({req.gender === 'FEMALE' ? 'بنات' : 'بنين'})
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-amber-100/80 text-amber-900 text-[10px] font-extrabold">
                      {req.periodLabel}
                    </span>
                  </div>
                  <div className="text-[11px] font-bold text-slate-600">
                    المدرس: <span className="text-slate-800">{req.lecturerName}</span>
                    {req.paper.editRequestReason && (
                      <>
                        {' · '}
                        <span className="text-amber-900">السبب: {req.paper.editRequestReason}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:flex sm:items-center gap-1.5 sm:gap-2 shrink-0 w-full md:w-auto">
                  <button
                    type="button"
                    onClick={() => handleApproveUnlockRequest(req.paper)}
                    className="h-9 px-3 rounded-xl bg-[#064E3B] hover:bg-emerald-800 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer shadow-2xs"
                  >
                    <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                    </svg>
                    <span>موافقة وفتح</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRejectUnlockRequest(req.paper)}
                    className="h-9 px-3 rounded-xl border border-red-300 bg-red-50/70 hover:bg-red-100 text-red-700 text-xs font-extrabold transition-colors inline-flex items-center justify-center whitespace-nowrap cursor-pointer"
                  >
                    رفض
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (req.paper.period !== selectedPeriod) {
                        setSelectedPeriod(req.paper.period);
                      }
                      setEditingPaper(req.paper);
                    }}
                    className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-extrabold transition-colors inline-flex items-center justify-center whitespace-nowrap cursor-pointer"
                  >
                    عرض
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Alert Banner when Lecturers have Resubmitted Revised Questions (تم التعديل بعد المراجعة) */}
      {stats.resubmitted > 0 && (
        <div className="bg-purple-50 border border-purple-300 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="text-xs sm:text-sm font-extrabold text-purple-950">
              إشعار تعديل الأسئلة: قام المدرسون بتعديل وإعادة إرسال ({stats.resubmitted}) مقرر بعد المراجعة
            </div>
            <p className="text-xs font-bold text-purple-800 mt-0.5">
              يمكنك الآن عرض الأسئلة المعدلة ومقارنتها بملاحظات الرئيس السابقة أو طباعتها واعتمادها نهائياً.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setStatusFilter('RESUBMITTED')}
              className="px-3 py-1.5 rounded-lg bg-purple-800 hover:bg-purple-900 text-white text-xs font-extrabold transition-colors cursor-pointer"
            >
              عرض الأسئلة المعدلة ({stats.resubmitted})
            </button>
            <button
              type="button"
              onClick={() => {
                const resubmittedPapers = monitoringRows
                  .filter(r => r.paper && r.effectiveStatus === 'RESUBMITTED')
                  .map(r => r.paper!);
                openBulkA4PrintWindow(
                  resubmittedPapers,
                  yearName,
                  'الأسئلة المعدلة بعد المراجعة',
                  EXAM_KOP_IMAGE_URL
                );
              }}
              className="px-3 py-1.5 rounded-lg border border-purple-300 bg-white hover:bg-purple-100/60 text-purple-900 text-xs font-extrabold transition-colors cursor-pointer"
            >
              طباعة المعدلة (A4)
            </button>
          </div>
        </div>
      )}

      {/* 1. Header & Access Control Panel (Buka/Tutup Akses Input Soal 4 Periode) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900">
            إدارة ومراجعة أسئلة الاختبارات (صفحة واحدة A4)
          </h2>
          <p className="text-xs text-slate-500 font-bold mt-0.5">
            طباعة الأسئلة للمراجعة مع رئيس اللجنة، إرسال ملاحظات التعديل للمدرس، والطباعة النهائية للمظاريف السرية
          </p>
        </div>

        {/* 4 Period Access Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {EXAM_PERIOD_OPTIONS.map(opt => {
            const isOpen = isExamPeriodInputOpen(selectedYearId, opt.id);
            const isSelected = selectedPeriod === opt.id;
            return (
              <div
                key={opt.id}
                onClick={() => setSelectedPeriod(opt.id)}
                className={`cursor-pointer rounded-xl border p-3 transition-colors flex flex-col justify-between gap-2.5 ${
                  isSelected
                    ? 'border-[#064E3B] bg-emerald-50/40'
                    : 'border-slate-200 bg-slate-50/50 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">{opt.label}</span>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-slate-200/70">
                  <span className="text-[11px] font-bold text-slate-600">
                    صلاحية إدخال المدرس:
                  </span>
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      handleTogglePeriodAccess(opt.id, !isOpen);
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-extrabold transition-colors whitespace-nowrap cursor-pointer ${
                      isOpen
                        ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                        : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                    }`}
                  >
                    {isOpen ? 'مفتوح (إغلاق)' : 'مغلق (فتح)'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. BULK PRINT & SECRET ENVELOPE PANEL (لوحة الطباعة الجماعية للجنة والمظاريف السرية) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="border-b border-slate-100 pb-2.5">
          <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
            الطباعة الجماعية حسب الفصل وحالة الأسئلة (للمراجعة مع الرئيس أو للمظروف السري)
          </h3>
          <p className="text-xs font-bold text-slate-500 mt-0.5">
            اختر الفصل ونوع الأسئلة لطباعتها دفعة واحدة في نافذة واحدة (كل مقرر في صفحة A4 مستقلة)
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch md:items-center">
          {/* Dropdown 1: Pilih Kelas (Semua Kelas atau Per Kelas) */}
          <div className="md:col-span-4 flex items-center bg-slate-50 border border-slate-300 rounded-xl px-3 h-10">
            <span className="text-xs font-bold text-slate-500 ml-2 shrink-0">الفصل:</span>
            <select
              value={bulkPrintClassId}
              onChange={e => setBulkPrintClassId(e.target.value)}
              className="w-full bg-transparent text-xs font-extrabold text-slate-900 focus:outline-none cursor-pointer truncate"
              aria-label="اختر الفصل للطباعة الجماعية"
            >
              <option value="ALL">جميع الفصول والمستويات</option>
              {filteredClasses.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} ({normalizeGender(c.gender) === 'FEMALE' ? 'بنات' : 'بنين'})
                </option>
              ))}
            </select>
          </div>

          {/* Dropdown 2: Pilih Kategori Status Soal yang Mau Di-print */}
          <div className="md:col-span-5 flex items-center bg-slate-50 border border-slate-300 rounded-xl px-3 h-10">
            <span className="text-xs font-bold text-slate-500 ml-2 shrink-0">فئة الأسئلة:</span>
            <select
              value={bulkPrintCategory}
              onChange={e => setBulkPrintCategory(e.target.value as BulkPrintStatusCategory)}
              className="w-full bg-transparent text-xs font-extrabold text-slate-900 focus:outline-none cursor-pointer truncate"
              aria-label="فئة الأسئلة للطباعة الجماعية"
            >
              <option value="FOR_REVIEW">
                الأسئلة المرسلة للمراجعة — لتسليمها لرئيس اللجنة
              </option>
              <option value="RESUBMITTED_ONLY">
                الأسئلة المعدلة بعد المراجعة فقط
              </option>
              <option value="FINAL_APPROVED">
                الأسئلة المعتمدة النهائية — للمظروف السري
              </option>
              <option value="FINAL_UNPRINTED">
                المعتمدة التي لم توضع في المظروف السري بعد
              </option>
              <option value="ALL_ENTERED">
                جميع الأسئلة المدخلة (الكل)
              </option>
            </select>
          </div>

          {/* Action Buttons: Bulk Print + Mark in Secret Envelope */}
          <div className="md:col-span-3 flex flex-wrap sm:flex-nowrap items-center gap-2">
            <button
              type="button"
              onClick={handleExecuteBulkPrint}
              disabled={bulkPrintablePapers.length === 0}
              className="flex-1 h-10 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
              </svg>
              <span>طباعة المجموعة ({bulkPrintablePapers.length} ورقة)</span>
            </button>

            {(bulkPrintCategory === 'FINAL_APPROVED' || bulkPrintCategory === 'FINAL_UNPRINTED') &&
              bulkPrintablePapers.some(p => p.status === 'APPROVED' && !p.isPrintedInEnvelope) && (
                <button
                  type="button"
                  onClick={handleBulkMarkPrintedInEnvelope}
                  title="تحديد جميع الأوراق المعتمدة في هذه المجموعة كمحفوظة في المظروف السري"
                  className="h-10 px-3 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[#064E3B] text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  حفظ الكل بالمظروف ✓
                </button>
              )}
          </div>
        </div>
      </div>

      {/* 3. Summary Metrics Strip (6 Interactive Status Filters) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => setStatusFilter('ALL')}
          className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
            statusFilter === 'ALL'
              ? 'border-[#064E3B] bg-emerald-50/40'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="text-[11px] font-bold text-slate-500">إجمالي المقررات</div>
          <div className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
            {stats.total}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('SUBMITTED')}
          className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
            statusFilter === 'SUBMITTED'
              ? 'border-blue-600 bg-blue-50/40'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="text-[11px] font-bold text-blue-700">مرسلة (بانتظار الرئيس)</div>
          <div className="text-lg font-extrabold text-blue-900 tabular-nums mt-0.5">
            {stats.submitted}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('RESUBMITTED')}
          className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
            statusFilter === 'RESUBMITTED'
              ? 'border-purple-600 bg-purple-50/50'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="text-[11px] font-bold text-purple-700">تم التعديل (بعد المراجعة)</div>
          <div className="text-lg font-extrabold text-purple-900 tabular-nums mt-0.5">
            {stats.resubmitted}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('REVISION')}
          className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
            statusFilter === 'REVISION'
              ? 'border-amber-600 bg-amber-50/40'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="text-[11px] font-bold text-amber-700">مطلوب تعديل (لدى المدرس)</div>
          <div className="text-lg font-extrabold text-amber-900 tabular-nums mt-0.5">
            {stats.revision}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('APPROVED')}
          className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
            statusFilter === 'APPROVED'
              ? 'border-emerald-600 bg-emerald-50/40'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="text-[11px] font-bold text-emerald-700">
            معتمدة نهائياً (بالمظروف: {stats.inEnvelope})
          </div>
          <div className="text-lg font-extrabold text-emerald-900 tabular-nums mt-0.5">
            {stats.approved}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('EMPTY')}
          className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
            statusFilter === 'EMPTY'
              ? 'border-red-600 bg-red-50/40'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="text-[11px] font-bold text-slate-500">لم يُرسل نهائياً بعد</div>
          <div className="text-lg font-extrabold text-slate-700 tabular-nums mt-0.5">
            {stats.empty}
          </div>
        </button>
      </div>

      {/* 4. Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0 sm:shrink-0">
          {!lockedGender ? (
            <div className="flex items-center gap-0.5 bg-slate-100 p-1 rounded-lg h-9 shrink-0">
              {(['ALL', 'MALE', 'FEMALE'] as const).map(g => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    setSelectedGender(g);
                    setSelectedClassId('ALL');
                    setBulkPrintClassId('ALL');
                  }}
                  className={`h-7 px-2.5 rounded-md text-xs font-extrabold transition-colors whitespace-nowrap cursor-pointer ${
                    selectedGender === g
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {g === 'ALL' ? 'الكل' : g === 'MALE' ? 'بنين' : 'بنات'}
                </button>
              ))}
            </div>
          ) : (
            <span className="h-9 px-3 rounded-lg bg-emerald-50 border border-emerald-200 text-[#064E3B] text-xs font-extrabold whitespace-nowrap inline-flex items-center shrink-0">
              {lockedGender === 'FEMALE' ? 'قسم البنات' : 'قسم البنين'}
            </span>
          )}

          <select
            value={selectedClassId}
            onChange={e => {
              setSelectedClassId(e.target.value);
              setBulkPrintClassId(e.target.value);
            }}
            className="flex-1 sm:flex-initial sm:w-56 min-w-0 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-extrabold text-slate-800 truncate focus:outline-none focus:border-[#064E3B] cursor-pointer"
          >
            <option value="ALL">جميع الفصول والمستويات</option>
            {filteredClasses.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} ({normalizeGender(c.gender) === 'FEMALE' ? 'بنات' : 'بنين'})
              </option>
            ))}
          </select>
        </div>

        <div className="relative flex-1 min-w-0">
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="بحث باسم المقرر، المدرس، أو الفصل..."
            className="w-full h-9 px-3.5 rounded-lg border border-slate-300 text-xs sm:text-sm font-bold text-slate-900 focus:outline-none focus:border-[#064E3B]"
          />
        </div>
      </div>

      {/* 5. Monitoring Table (Desktop) & Responsive Cards (Mobile) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {monitoringRows.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-sm font-bold">
            لا توجد مقررات مطابقة للفلتر المحدد.
          </div>
        ) : (
          <>
            {/* Desktop Table (lg and up) */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs font-extrabold">
                    <th className="py-3 px-4 w-10">#</th>
                    <th className="py-3 px-4">اسم المادة (اضغط على الصف لعرض الأسئلة)</th>
                    <th className="py-3 px-4 whitespace-nowrap">السنة / الفصل</th>
                    <th className="py-3 px-4 whitespace-nowrap">مدرس المادة</th>
                    <th className="py-3 px-4 text-center whitespace-nowrap">الأسئلة</th>
                    <th className="py-3 px-4 whitespace-nowrap">الحالة والمظروف</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">قرار اللجنة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                  {monitoringRows.map((row, idx) => (
                    <tr
                      key={row.subject.id}
                      onClick={() => handleOpenAdminDirectEditor(row)}
                      title="اضغط لعرض الأسئلة (السؤال الأول، الثاني...) أو تعديلها وطباعتها"
                      className="group hover:bg-emerald-50/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4 font-bold text-slate-400 tabular-nums align-middle">
                        {idx + 1}
                      </td>
                      <td className="py-3.5 px-4 align-middle">
                        <div className="inline-flex items-center gap-1.5 font-extrabold text-slate-900 group-hover:text-[#064E3B] transition-colors">
                          <span className="group-hover:underline">{row.subject.subjectName}</span>
                          <span className="text-[11px] font-bold text-slate-400 group-hover:text-[#064E3B] transition-colors">
                            ← عرض الأسئلة
                          </span>
                        </div>
                        {row.paper && row.paper.editRequestStatus === 'PENDING' && (
                          <div className="mt-1.5 text-[11px] font-bold text-amber-950 bg-amber-50/90 border border-amber-300 rounded-lg p-2 whitespace-pre-line max-w-md">
                            <span className="font-extrabold">طلب فتح التعديل من المدرس: </span>
                            {row.paper.editRequestReason || 'يرجى فتح قفل التعديل'}
                          </div>
                        )}
                        {row.paper && row.effectiveStatus === 'REVISION' && row.paper.revisionNotes && (
                          <div className="mt-1.5 text-[11px] font-bold text-red-900 bg-red-50/90 border border-red-200 rounded-lg p-2 whitespace-pre-line max-w-md">
                            <span className="font-extrabold">ملاحظات المراجعة الحالية: </span>
                            {row.paper.revisionNotes}
                          </div>
                        )}
                        {row.paper &&
                          row.effectiveStatus === 'RESUBMITTED' &&
                          (row.paper.previousRevisionNotes || row.paper.revisionNotes) && (
                            <div className="mt-1.5 text-[11px] font-bold text-purple-900 bg-purple-50/90 border border-purple-200 rounded-lg p-2 whitespace-pre-line max-w-md">
                              <span className="font-extrabold">ملاحظات الرئيس السابقة (للمقارنة): </span>
                              {row.paper.previousRevisionNotes || row.paper.revisionNotes}
                            </div>
                          )}
                      </td>
                      <td className="py-3.5 px-4 font-bold text-slate-700 align-middle whitespace-nowrap">
                        {row.className} · {row.gender === 'FEMALE' ? 'بنات' : 'بنين'}
                      </td>
                      <td className="py-3.5 px-4 font-bold text-slate-700 align-middle whitespace-nowrap">
                        {row.isMultiLecturerGroup ? (
                          <div>
                            <div className="text-[#064E3B] font-extrabold">{row.displayLecturerName}</div>
                            <div className="text-[11px] font-bold text-slate-400">إعداد: {row.lecturerName}</div>
                          </div>
                        ) : (
                          row.lecturerName
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center font-extrabold tabular-nums text-slate-800 align-middle whitespace-nowrap">
                        {row.hasQuestions ? (
                          <span className="inline-flex items-center justify-center min-w-[26px] h-6 px-2 rounded-md bg-slate-100 text-slate-800 text-xs font-extrabold">
                            {row.questionCount}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                        <div className="flex flex-col items-start gap-1">
                          {row.effectiveStatus === 'APPROVED' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                              <span>معتمد نهائياً</span>
                            </span>
                          )}
                          {row.effectiveStatus === 'RESUBMITTED' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-purple-50 border border-purple-200 text-purple-800 text-xs font-extrabold">
                              <span className="w-1.5 h-1.5 rounded-full bg-purple-600" />
                              <span>تم التعديل بعد المراجعة</span>
                            </span>
                          )}
                          {row.effectiveStatus === 'SUBMITTED' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-50 border border-blue-200 text-blue-800 text-xs font-extrabold">
                              <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                              <span>تم الإرسال للمراجعة</span>
                            </span>
                          )}
                          {row.effectiveStatus === 'REVISION' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-50 border border-red-200 text-red-800 text-xs font-extrabold">
                              <span className="w-1.5 h-1.5 rounded-full bg-red-600" />
                              <span>مطلوب تعديل</span>
                            </span>
                          )}
                          {row.effectiveStatus === 'DRAFT' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-xs font-extrabold">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                              <span>
                                {row.paper?.editRequestStatus === 'APPROVED'
                                  ? 'مفتوح للتعديل (بموافقة)'
                                  : 'مسودة الإدارة'}
                              </span>
                            </span>
                          )}
                          {row.effectiveStatus === 'EMPTY' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold">
                              <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                              <span>لم يُرسل نهائياً</span>
                            </span>
                          )}

                          {row.paper?.editRequestStatus === 'PENDING' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-950 text-[11px] font-extrabold">
                              <span>طلب فتح تعديل</span>
                            </span>
                          )}

                          {row.effectiveStatus === 'APPROVED' && (
                            <span
                              className={`text-[11px] font-extrabold pr-1 ${
                                row.isPrintedInEnvelope ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              {row.isPrintedInEnvelope ? '• محفوظ في المظروف السري ✓' : '• بانتظار الحفظ بالمظروف'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td
                        className="py-3.5 px-4 align-middle whitespace-nowrap"
                        onClick={e => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-end gap-1.5 flex-nowrap">
                          {row.hasQuestions && row.paper ? (
                            <>
                              {row.paper.editRequestStatus === 'PENDING' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleApproveUnlockRequest(row.paper!)}
                                    title="الموافقة على طلب المدرس وفتح قفل التعديل"
                                    className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                                  >
                                    <span>موافقة وفتح</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRejectUnlockRequest(row.paper!)}
                                    title="رفض طلب فتح التعديل"
                                    className="h-8 px-2.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-extrabold transition-colors inline-flex items-center cursor-pointer"
                                  >
                                    رفض
                                  </button>
                                </>
                              )}
                              {row.effectiveStatus === 'DRAFT' && row.paper.editRequestStatus === 'APPROVED' ? (
                                <span className="h-8 px-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-extrabold inline-flex items-center">
                                  بانتظار إعادة الإرسال
                                </span>
                              ) : row.effectiveStatus !== 'APPROVED' ? (
                                <button
                                  type="button"
                                  onClick={() => handleApproveSingle(row.paper!)}
                                  title="اعتماد الأسئلة نهائياً"
                                  className="h-8 px-3.5 rounded-lg bg-[#064E3B] hover:bg-emerald-800 text-white text-xs font-extrabold transition-colors inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
                                >
                                  <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                                  </svg>
                                  <span>اعتماد</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleToggleSingleEnvelopeStatus(row.paper!)}
                                  title="تحديد أن هذه الورقة النهائية قد تمت طباعتها ووضعها في المظروف السري"
                                  className={`h-8 px-3 rounded-lg border text-xs font-extrabold transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                                    row.isPrintedInEnvelope
                                      ? 'border-emerald-600 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
                                  </svg>
                                  <span>{row.isPrintedInEnvelope ? 'بالمظروف ✓' : 'حفظ بالمظروف'}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => handleOpenRevisionModal(row.paper!)}
                                title="إرسال ملاحظات المراجعة وفتح القفل للمدرس"
                                className="h-8 px-3 rounded-lg border border-amber-300 bg-amber-50/90 hover:bg-amber-100 text-amber-900 text-xs font-extrabold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <svg className="w-3.5 h-3.5 shrink-0 text-amber-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                </svg>
                                <span>{row.effectiveStatus === 'REVISION' ? 'الملاحظات' : 'طلب تعديل'}</span>
                              </button>

                              {(row.effectiveStatus === 'REVISION' || row.paper.revisionNotes) && (
                                <button
                                  type="button"
                                  onClick={() => handleSendWhatsAppForPaperRow(row.paper!)}
                                  title="إرسال ملاحظات المراجعة إلى واتساب المدرس مباشرة"
                                  className="h-8 px-2.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-extrabold transition-colors inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <svg className="w-3.5 h-3.5 shrink-0 text-emerald-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                                  </svg>
                                  <span>واتساب</span>
                                </button>
                              )}
                            </>
                          ) : (
                            <span
                              onClick={() => handleOpenAdminDirectEditor(row)}
                              className="text-xs font-extrabold text-slate-400 group-hover:text-[#064E3B] transition-colors cursor-pointer"
                            >
                              اضغط لإدخال الأسئلة ←
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Card List (< lg) */}
            <div className="lg:hidden divide-y divide-slate-200">
              {monitoringRows.map(row => (
                <div
                  key={row.subject.id}
                  onClick={() => handleOpenAdminDirectEditor(row)}
                  className="p-4 space-y-3 hover:bg-emerald-50/30 active:bg-emerald-50/50 transition-colors cursor-pointer"
                >
                  {/* Card Top: Subject, Class/Lecturer, Status Badge & Question Count */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
                        <span className="truncate">{row.subject.subjectName}</span>
                        <span className="text-[11px] font-bold text-[#064E3B]">← عرض الأسئلة</span>
                      </div>
                      <div className="text-xs font-bold text-slate-500 mt-0.5">
                        {row.className} ({row.gender === 'FEMALE' ? 'بنات' : 'بنين'}) ·{' '}
                        {row.isMultiLecturerGroup
                          ? `${row.displayLecturerName} (إعداد: ${row.lecturerName})`
                          : row.lecturerName}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <div className="flex items-center gap-1.5">
                        {row.hasQuestions && (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-extrabold tabular-nums">
                            {row.questionCount} أسئلة
                          </span>
                        )}
                        {row.effectiveStatus === 'APPROVED' && (
                          <span className="px-2.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold">
                            معتمد
                          </span>
                        )}
                        {row.effectiveStatus === 'RESUBMITTED' && (
                          <span className="px-2.5 py-0.5 rounded-md bg-purple-50 border border-purple-200 text-purple-800 text-xs font-extrabold">
                            تم التعديل
                          </span>
                        )}
                        {row.effectiveStatus === 'SUBMITTED' && (
                          <span className="px-2.5 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-800 text-xs font-extrabold">
                            تم الإرسال
                          </span>
                        )}
                        {row.effectiveStatus === 'REVISION' && (
                          <span className="px-2.5 py-0.5 rounded-md bg-red-50 border border-red-200 text-red-800 text-xs font-extrabold">
                            مطلوب تعديل
                          </span>
                        )}
                        {row.effectiveStatus === 'DRAFT' && (
                          <span className="px-2.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-xs font-extrabold">
                            {row.paper?.editRequestStatus === 'APPROVED' ? 'مفتوح للتعديل' : 'مسودة الإدارة'}
                          </span>
                        )}
                        {row.effectiveStatus === 'EMPTY' && (
                          <span className="px-2.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold">
                            لم يُرسل
                          </span>
                        )}
                      </div>
                      {row.paper?.editRequestStatus === 'PENDING' && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-950 text-[10px] font-extrabold">
                          طلب فتح تعديل
                        </span>
                      )}
                      {row.effectiveStatus === 'APPROVED' && row.isPrintedInEnvelope && (
                        <span className="text-[11px] font-extrabold text-emerald-800">
                          في المظروف السري ✓
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Pending Unlock Request Box (Mobile/Tablet) */}
                  {row.paper && row.paper.editRequestStatus === 'PENDING' && (
                    <div
                      onClick={e => e.stopPropagation()}
                      className="bg-amber-50 border border-amber-300 rounded-xl p-2.5 space-y-2"
                    >
                      <div className="text-xs font-bold text-amber-950">
                        <span className="font-extrabold">طلب فتح التعديل: </span>
                        {row.paper.editRequestReason || 'يرجى فتح قفل التعديل'}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleApproveUnlockRequest(row.paper!)}
                          className="h-9 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <span>موافقة وفتح</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRejectUnlockRequest(row.paper!)}
                          className="h-9 px-3 rounded-xl border border-red-300 bg-white hover:bg-red-50 text-red-700 text-xs font-extrabold inline-flex items-center justify-center cursor-pointer"
                        >
                          رفض
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Revision Notes Box (if any) */}
                  {row.paper && row.effectiveStatus === 'REVISION' && row.paper.revisionNotes && (
                    <div className="text-xs font-bold text-red-900 bg-red-50 border border-red-200 rounded-xl p-2.5 whitespace-pre-line">
                      <span className="font-extrabold">ملاحظات المراجعة: </span>
                      {row.paper.revisionNotes}
                    </div>
                  )}

                  {row.paper &&
                    row.effectiveStatus === 'RESUBMITTED' &&
                    (row.paper.previousRevisionNotes || row.paper.revisionNotes) && (
                      <div className="text-xs font-bold text-purple-900 bg-purple-50 border border-purple-200 rounded-xl p-2.5 whitespace-pre-line">
                        <span className="font-extrabold">الملاحظات السابقة: </span>
                        {row.paper.previousRevisionNotes || row.paper.revisionNotes}
                      </div>
                    )}

                  {/* Clean Mobile Action Row: Only Approve & Revision Buttons */}
                  {row.hasQuestions && row.paper && (
                    <div
                      onClick={e => e.stopPropagation()}
                      className={`pt-2 border-t border-slate-100 grid gap-2 ${
                        row.effectiveStatus === 'REVISION' || row.paper.revisionNotes
                          ? 'grid-cols-3'
                          : 'grid-cols-2'
                      }`}
                    >
                      {row.effectiveStatus === 'DRAFT' && row.paper.editRequestStatus === 'APPROVED' ? (
                        <span className="h-9 px-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-extrabold inline-flex items-center justify-center">
                          بانتظار الإرسال
                        </span>
                      ) : row.effectiveStatus !== 'APPROVED' ? (
                        <button
                          type="button"
                          onClick={() => handleApproveSingle(row.paper!)}
                          className="h-9 px-3 rounded-xl bg-[#064E3B] hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                          </svg>
                          <span>اعتماد</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleToggleSingleEnvelopeStatus(row.paper!)}
                          className={`h-9 px-3 rounded-xl border text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                            row.isPrintedInEnvelope
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                              : 'border-slate-300 bg-white text-slate-700'
                          }`}
                        >
                          <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
                          </svg>
                          <span>{row.isPrintedInEnvelope ? 'بالمظروف ✓' : 'حفظ بالمظروف'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleOpenRevisionModal(row.paper!)}
                        className="h-9 px-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <svg className="w-3.5 h-3.5 shrink-0 text-amber-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                        </svg>
                        <span>{row.effectiveStatus === 'REVISION' ? 'الملاحظات' : 'طلب تعديل'}</span>
                      </button>

                      {(row.effectiveStatus === 'REVISION' || row.paper.revisionNotes) && (
                        <button
                          type="button"
                          onClick={() => handleSendWhatsAppForPaperRow(row.paper!)}
                          className="h-9 px-3 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-900 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <svg className="w-3.5 h-3.5 shrink-0 text-emerald-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                          </svg>
                          <span>واتساب</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
        </>
      )}

      {/* Modal 1: Unlock / Request Revision for Lecturer */}
      {revisionModalPaper && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => setRevisionModalPaper(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200/80 max-w-lg w-full overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 leading-snug">
                  طلب تعديل الأسئلة — {revisionModalPaper.subjectName}
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-500 font-bold mt-1 truncate">
                  {revisionModalPaper.lecturerName} · {revisionModalPaper.className} (
                  {revisionModalPaper.classGender === 'FEMALE' ? 'بنات' : 'بنين'})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRevisionModalPaper(null)}
                aria-label="إغلاق"
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-6 space-y-4">
              {/* Revision Notes Textarea */}
              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-slate-800">
                  تفاصيل التعديلات المطلوبة من المدرس:
                </label>
                <textarea
                  rows={4}
                  value={revisionNotesInput}
                  onChange={e => setRevisionNotesInput(e.target.value)}
                  placeholder="اكتب ملاحظات التعديل هنا (مثلاً: السؤال الثاني يحتاج تصحيح إملائي...)"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#064E3B] focus:ring-2 focus:ring-emerald-500/15 leading-relaxed resize-y"
                />
              </div>

              {/* Optional Lecturer WhatsApp Number */}
              <div className="bg-slate-50 border border-slate-200/90 rounded-xl p-3 space-y-1.5">
                <label className="block text-[11px] sm:text-xs font-extrabold text-slate-700">
                  رقم واتساب المدرس <span className="font-bold text-slate-400">(اختياري — يُحفظ تلقائياً)</span>
                </label>
                <input
                  type="tel"
                  dir="ltr"
                  value={lecturerPhoneInput}
                  onChange={e => setLecturerPhoneInput(e.target.value)}
                  placeholder="0812xxxxxxxx / 62812xxxxxxxx"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm font-mono font-bold text-slate-900 text-left focus:outline-none focus:border-[#064E3B]"
                />
              </div>
            </div>

            {/* Footer Actions — Clean Responsive Layout across Mobile, Tablet & Desktop */}
            <div className="px-4 sm:px-6 py-3.5 bg-slate-50/70 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <button
                type="button"
                onClick={() => setRevisionModalPaper(null)}
                className="w-full sm:w-auto h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-extrabold transition-colors whitespace-nowrap cursor-pointer"
              >
                إلغاء
              </button>

              <div className="grid grid-cols-1 sm:flex sm:items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleConfirmRequestRevision(false)}
                  className="w-full sm:w-auto h-10 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs"
                >
                  <span>حفظ وفتح القفل</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmRequestRevision(true)}
                  className="w-full sm:w-auto h-10 px-4 rounded-xl bg-[#064E3B] hover:bg-emerald-800 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs"
                >
                  <span>حفظ وإرسال واتساب</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Step-by-Step Google Docs Template Guide & Link Input */}
      {showTemplateGuideModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                دليل وإعداد قالب Google Docs لورقة الأسئلة (A4)
              </h3>
              <button
                type="button"
                onClick={() => setShowTemplateGuideModal(false)}
                className="text-slate-500 hover:text-slate-800 text-sm font-extrabold"
              >
                إغلاق
              </button>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-slate-700 leading-relaxed">
              <p className="font-bold text-slate-800">
                النظام يحتوي بالفعل على محرك طباعة فوري لصفحة واحدة A4. وإذا أردت استخدام تصميمك الخاص في Google Docs، اتبع الخطوات التالية:
              </p>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                <div className="font-extrabold text-[#064E3B]">
                  الرموز التلقائية (Placeholders) التي تضعها داخل ملف Google Docs:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                  <div className="bg-white border border-slate-200 rounded p-2 flex justify-between">
                    <span>{'{{TAHUN_AJARAN}}'}</span>
                    <span className="font-tajawal text-slate-500">العام الجامعي</span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-2 flex justify-between">
                    <span>{'{{SEMESTER}}'}</span>
                    <span className="font-tajawal text-slate-500">الفصل الدراسي</span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-2 flex justify-between">
                    <span>{'{{JENIS_UJIAN}}'}</span>
                    <span className="font-tajawal text-slate-500">النهائي / التكميلي</span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-2 flex justify-between">
                    <span>{'{{MATA_KULIAH}}'}</span>
                    <span className="font-tajawal text-slate-500">اسم المقرر</span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-2 flex justify-between">
                    <span>{'{{KELAS}}'}</span>
                    <span className="font-tajawal text-slate-500">المستوى / الفصل</span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-2 flex justify-between">
                    <span>{'{{BAGIAN}}'}</span>
                    <span className="font-tajawal text-slate-500">بنين / بنات</span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-2 flex justify-between">
                    <span>{'{{DOSEN}}'}</span>
                    <span className="font-tajawal text-slate-500">أستاذ المادة</span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-2 flex justify-between">
                    <span>{'{{WAKTU}}'}</span>
                    <span className="font-tajawal text-slate-500">زمن الاختبار</span>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-2 flex justify-between sm:col-span-2">
                    <span>{'{{PETUNJUK}}'}</span>
                    <span className="font-tajawal text-slate-500">نص التوجيه أعلى الأسئلة</span>
                  </div>
                  <div className="bg-emerald-50 border border-emerald-200 rounded p-2 flex justify-between sm:col-span-2 font-bold">
                    <span>{'{{ISI_SOAL}}'}</span>
                    <span className="font-tajawal text-[#064E3B]">مكان إدراج جميع الأسئلة والأبيات والنقاط تلقائياً</span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <label className="block text-xs font-extrabold text-slate-800">
                  رابط أو معرّف ملف قالب Google Docs (اختياري):
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={templateIdInput}
                  onChange={e => setTemplateIdInput(e.target.value)}
                  placeholder="https://docs.google.com/document/d/1abc.../edit"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:border-[#064E3B]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowTemplateGuideModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-extrabold"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleSaveTemplateSettings}
                className="px-5 py-2 rounded-lg bg-[#064E3B] hover:bg-emerald-800 text-white text-xs font-extrabold"
              >
                حفظ إعدادات القالب
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

