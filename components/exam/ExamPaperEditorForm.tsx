import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ExamPaperRecord,
  ExamQuestionItem,
  ExamPoetryVerse
} from '../../types';
import {
  DEFAULT_EXAM_INSTRUCTION,
  DEFAULT_EXAM_DURATION,
  getExamPeriodArabicLabel,
  MULTI_LECTURER_LABEL
} from '../../services/dataService';
import { showSuccess, showError, confirmAction } from '../../utils/swal';
import {
  downloadExamWordTemplate,
  parseExamQuestionsFromWordFile
} from '../../utils/examWordHelper';
import {
  EXAM_KOP_IMAGE_URL,
  ExamPrintLayoutMode,
  RichExamTextInput,
  QURAN_CARET_SENTINEL,
  renderRichHtmlAndRestoreCaret,
  serializeRichEditorDom,
  stripFormattingMarkers,
  detectFormatsAtSelectionInElement,
  computeAutoFitA4Metrics,
  getQuestionOrdinalTitle,
  getSubPointPrefix,
  questionHasQuranVerse,
  renderTextWithQuranFont
} from './examHelpers';
import {
  openSinglePageA4PrintWindow,
  buildExamUnlockRequestWhatsAppUrl
} from './examPrintEngine';
import { SinglePageA4PreviewCard } from './SinglePageA4PreviewCard';
import {
  AUTO_SAVE_IDLE_MS,
  AUTO_SAVE_MAX_WAIT_MS,
  AUTO_SAVE_RETRY_MS,
  normalizeExamInstructionText,
  normalizeExamDurationText,
  createBlankExamQuestion,
  getInitialQuestionsFromPaper,
  cleanExamQuestionsForSave,
  buildDraftSnapshotKey,
  hasDraftDiffFromPaper,
  resolveAutoSaveStatus,
  canAutoSavePaperToServer,
  shouldHydrateFromServerPaper,
  isLocalDraftApplicable,
  loadLocalExamDraft,
  saveLocalExamDraft,
  clearLocalExamDraft
} from './examDraftStorage';

type AutoSaveUiState =
  | { status: 'idle' }
  | { status: 'local' }
  | { status: 'saving' }
  | { status: 'saved'; timeLabel: string }
  | { status: 'retry' };

// ============================================================================
// QUESTION BUILDER EDITOR (SHARED BY LECTURER & ADMIN DIRECT EDIT)
// ============================================================================
interface ExamPaperEditorFormProps {
  paper: ExamPaperRecord;
  yearName: string;
  isLocked: boolean;
  isAdminMode?: boolean;
  subjectSelector?: React.ReactNode;
  periodSelector?: React.ReactNode;
  onSaveDraft: (updated: ExamPaperRecord) => Promise<void>;
  onAutoSaveDraft?: (updated: ExamPaperRecord) => Promise<ExamPaperRecord>;
  onSubmitFinal: (updated: ExamPaperRecord) => Promise<void>;
  onApproveDirectly?: (updated: ExamPaperRecord) => Promise<void>;
  onRequestRevision?: (paper: ExamPaperRecord) => void;
  onRequestEditUnlock?: (paper: ExamPaperRecord, reason: string) => Promise<void>;
  onApproveEditUnlock?: (paper: ExamPaperRecord) => Promise<void>;
  onRejectEditUnlock?: (paper: ExamPaperRecord) => Promise<void>;
  onBack?: () => void;
  copyablePapers?: ExamPaperRecord[];
}

export const ExamPaperEditorForm: React.FC<ExamPaperEditorFormProps> = ({
  paper,
  yearName,
  isLocked,
  isAdminMode = false,
  subjectSelector,
  periodSelector,
  onSaveDraft,
  onAutoSaveDraft,
  onSubmitFinal,
  onApproveDirectly,
  onRequestRevision,
  onRequestEditUnlock,
  onApproveEditUnlock,
  onRejectEditUnlock,
  onBack,
  copyablePapers = []
}) => {
  const initialLocalDraft = useMemo(() => {
    if (isLocked) return null;
    const saved = loadLocalExamDraft(paper.id);
    return isLocalDraftApplicable(saved, paper) ? saved : null;
  }, []);

  const [instructionText, setInstructionText] = useState<string>(() =>
    initialLocalDraft
      ? normalizeExamInstructionText(initialLocalDraft.instructionText)
      : normalizeExamInstructionText(paper.instructionText)
  );
  const [durationText, setDurationText] = useState<string>(() =>
    initialLocalDraft
      ? normalizeExamDurationText(initialLocalDraft.durationText)
      : normalizeExamDurationText(paper.durationText)
  );
  const [questions, setQuestions] = useState<ExamQuestionItem[]>(() =>
    initialLocalDraft
      ? getInitialQuestionsFromPaper(initialLocalDraft.questions)
      : getInitialQuestionsFromPaper(paper.questions)
  );
  const [isDirty, setIsDirty] = useState<boolean>(() => Boolean(initialLocalDraft));
  const [restoredLocalDraft, setRestoredLocalDraft] = useState<boolean>(() =>
    Boolean(initialLocalDraft)
  );
  const [hasNewerServerVersion, setHasNewerServerVersion] = useState<boolean>(false);
  const [autoSaveUi, setAutoSaveUi] = useState<AutoSaveUiState>(() =>
    initialLocalDraft ? { status: 'local' } : { status: 'idle' }
  );
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [showPaperSettings, setShowPaperSettings] = useState<boolean>(false);
  const [showWordMenu, setShowWordMenu] = useState<boolean>(false);
  const [showCopyMenu, setShowCopyMenu] = useState<boolean>(false);
  const [printLayoutMode, setPrintLayoutMode] = useState<ExamPrintLayoutMode>('AUTO');
  const [showUnlockModal, setShowUnlockModal] = useState<boolean>(false);
  const [unlockReasonInput, setUnlockReasonInput] = useState<string>('');
  const [submittingUnlock, setSubmittingUnlock] = useState<boolean>(false);
  const [unlockWaClicked, setUnlockWaClicked] = useState<boolean>(false);
  const wordFileInputRef = useRef<HTMLInputElement>(null);
  const wordMenuRef = useRef<HTMLDivElement>(null);
  const copyMenuRef = useRef<HTMLDivElement>(null);
  const hydratedPaperIdRef = useRef<string>(paper.id);
  const lastSyncedUpdatedAtRef = useRef<string>(paper.updatedAt || '');
  const latestServerUpdatedAtRef = useRef<string>(paper.updatedAt || '');
  const isSavingRef = useRef<boolean>(false);
  const isAutoSavingRef = useRef<boolean>(false);
  const pendingDraftTimerRef = useRef<number | null>(null);
  const autoSaveIdleTimerRef = useRef<number | null>(null);
  const autoSaveMaxWaitTimerRef = useRef<number | null>(null);
  const autoSaveRetryTimerRef = useRef<number | null>(null);
  const onAutoSaveDraftRef = useRef(onAutoSaveDraft);
  const latestLiveStateRef = useRef({
    paper,
    instructionText,
    durationText,
    questions,
    isDirty,
    isLocked,
    hasNewerServerVersion
  });

  latestServerUpdatedAtRef.current = paper.updatedAt || '';
  onAutoSaveDraftRef.current = onAutoSaveDraft;
  latestLiveStateRef.current = {
    paper,
    instructionText,
    durationText,
    questions,
    isDirty,
    isLocked,
    hasNewerServerVersion
  };
  // Menyimpan elemen input/textarea terakhir yang aktif pada masing-masing kartu soal (soal utama, bait syi'ir, atau sub-poin)
  const activeFieldByQuestionRef = useRef<
    Record<
      number,
      | { type: 'question' }
      | { type: 'poetry'; vIndex: number; field: 'firstHemistich' | 'secondHemistich' }
      | { type: 'subpoint'; sIndex: number }
    >
  >({});

  // Menyimpan status aktif Bold (B), Italic (I), dan Underline (U) pada posisi kursor saat ini di setiap kartu soal
  const [activeFormatsByQuestion, setActiveFormatsByQuestion] = useState<
    Record<number, { bold: boolean; italic: boolean; underline: boolean }>
  >({});

  const updateQuestionActiveFormats = (
    qIdx: number,
    formats: { bold: boolean; italic: boolean; underline: boolean }
  ) => {
    setActiveFormatsByQuestion(prev => {
      const existing = prev[qIdx];
      if (
        existing &&
        existing.bold === formats.bold &&
        existing.italic === formats.italic &&
        existing.underline === formats.underline
      ) {
        return prev;
      }
      return { ...prev, [qIdx]: formats };
    });
  };

  useEffect(() => {
    const handleOutsideClick = (ev: MouseEvent) => {
      if (wordMenuRef.current && !wordMenuRef.current.contains(ev.target as Node)) {
        setShowWordMenu(false);
      }
      if (copyMenuRef.current && !copyMenuRef.current.contains(ev.target as Node)) {
        setShowCopyMenu(false);
      }
    };
    if (showWordMenu || showCopyMenu) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showWordMenu, showCopyMenu]);

  const handleCopyFromPaper = async (sourcePaper: ExamPaperRecord) => {
    setShowCopyMenu(false);
    if (isLocked) return;
    const confirmed = await confirmAction(
      'نسخ الأسئلة من فصل آخر؟',
      `سيتم نسخ (${sourcePaper.questions.length}) أسئلة من "${sourcePaper.subjectName} — ${sourcePaper.className}" واستبدال الأسئلة الحالية في هذه المسودة.`,
      'نعم، انسخ الأسئلة'
    );
    if (!confirmed) return;

    const nowStamp = Date.now();
    const clonedQuestions: ExamQuestionItem[] = sourcePaper.questions.map((q, idx) => ({
      ...q,
      id: `Q_${nowStamp}_${idx + 1}`,
      subPoints: q.subPoints ? [...q.subPoints] : undefined,
      poetryVerses: q.poetryVerses
        ? q.poetryVerses.map((v, vIdx) => ({
            ...v,
            id: `V_${nowStamp}_${idx + 1}_${vIdx + 1}`
          }))
        : undefined
    }));

    setInstructionText(normalizeExamInstructionText(sourcePaper.instructionText));
    setDurationText(normalizeExamDurationText(sourcePaper.durationText));
    setQuestions(clonedQuestions);
    setIsDirty(true);
    setRestoredLocalDraft(false);
    showSuccess(`تم نسخ (${clonedQuestions.length}) أسئلة من فصل "${sourcePaper.className}" بنجاح.`);
  };

  const handleDownloadWordTemplateClick = async () => {
    setShowWordMenu(false);
    try {
      await downloadExamWordTemplate(draftPaperPreview, yearName);
    } catch (err) {
      showError('تعذر إنشاء قالب Word، يرجى المحاولة مرة أخرى.');
    }
  };

  const handleWordFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setShowWordMenu(false);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const parsed = await parseExamQuestionsFromWordFile(file);
      if (!parsed.questions || parsed.questions.length === 0) {
        showError('لم يتم العثور على أسئلة داخل ملف Word. تأكد من بدء كل سؤال بـ (س1: أو السؤال الأول:).');
        return;
      }

      if (parsed.instructionText) {
        setInstructionText(parsed.instructionText);
      }
      setQuestions(parsed.questions);
      setIsDirty(true);
      setRestoredLocalDraft(false);
      showSuccess(
        `تم استيراد (${parsed.questions.length}) أسئلة من ملف Word بنجاح، وتم حذف ملاحظات وإرشادات القالب تلقائياً.`
      );
    } catch (err) {
      showError('تعذر قراءة ملف Word. يرجى التأكد من أن الملف بصيغة (.docx).');
    }
  };

  const clearAllAutoSaveTimers = () => {
    if (autoSaveIdleTimerRef.current !== null) {
      window.clearTimeout(autoSaveIdleTimerRef.current);
      autoSaveIdleTimerRef.current = null;
    }
    if (autoSaveMaxWaitTimerRef.current !== null) {
      window.clearTimeout(autoSaveMaxWaitTimerRef.current);
      autoSaveMaxWaitTimerRef.current = null;
    }
    if (autoSaveRetryTimerRef.current !== null) {
      window.clearTimeout(autoSaveRetryTimerRef.current);
      autoSaveRetryTimerRef.current = null;
    }
  };

  const applyServerPaperToForm = (targetPaper: ExamPaperRecord, shouldClearDraft: boolean = false) => {
    clearAllAutoSaveTimers();
    if (pendingDraftTimerRef.current !== null) {
      window.clearTimeout(pendingDraftTimerRef.current);
      pendingDraftTimerRef.current = null;
    }
    if (shouldClearDraft) {
      clearLocalExamDraft(targetPaper.id);
    }
    hydratedPaperIdRef.current = targetPaper.id;
    lastSyncedUpdatedAtRef.current = targetPaper.updatedAt || '';
    setInstructionText(normalizeExamInstructionText(targetPaper.instructionText));
    setDurationText(normalizeExamDurationText(targetPaper.durationText));
    setQuestions(getInitialQuestionsFromPaper(targetPaper.questions));
    setIsDirty(false);
    setRestoredLocalDraft(false);
    setHasNewerServerVersion(false);
    setAutoSaveUi({ status: 'idle' });
  };

  useEffect(() => {
    const action = shouldHydrateFromServerPaper({
      prevPaperId: hydratedPaperIdRef.current,
      prevServerUpdatedAt: lastSyncedUpdatedAtRef.current,
      nextPaperId: paper.id,
      nextServerUpdatedAt: paper.updatedAt || '',
      isDirty,
      isSaving: isSavingRef.current || isAutoSavingRef.current
    });

    if (action === 'IGNORE') return;

    if (action === 'CONFLICT_KEEP_LOCAL') {
      setHasNewerServerVersion(true);
      return;
    }

    if (action === 'SWITCH_PAPER') {
      clearAllAutoSaveTimers();
      if (!isLocked) {
        const localDraft = loadLocalExamDraft(paper.id);
        if (isLocalDraftApplicable(localDraft, paper)) {
          hydratedPaperIdRef.current = paper.id;
          lastSyncedUpdatedAtRef.current = paper.updatedAt || '';
          setInstructionText(normalizeExamInstructionText(localDraft.instructionText));
          setDurationText(normalizeExamDurationText(localDraft.durationText));
          setQuestions(getInitialQuestionsFromPaper(localDraft.questions));
          setIsDirty(true);
          setRestoredLocalDraft(true);
          setHasNewerServerVersion(false);
          setAutoSaveUi({ status: 'local' });
          return;
        }
      }
      applyServerPaperToForm(paper, false);
      return;
    }

    if (action === 'SYNC_SERVER') {
      applyServerPaperToForm(paper, false);
    }
  }, [paper.id, paper.updatedAt, isLocked, isDirty]);

  // Auto-save unsaved edits to localStorage so accidental refreshes or subject switches never lose typed questions
  useEffect(() => {
    if (hydratedPaperIdRef.current !== paper.id || isLocked) return;
    if (!isDirty) {
      if (pendingDraftTimerRef.current !== null) {
        window.clearTimeout(pendingDraftTimerRef.current);
        pendingDraftTimerRef.current = null;
      }
      return;
    }

    const capturedPaperId = paper.id;
    const capturedBaseUpdatedAt = lastSyncedUpdatedAtRef.current;
    const capturedInstruction = instructionText;
    const capturedDuration = durationText;
    const capturedQuestions = questions;

    if (
      !hasDraftDiffFromPaper(
        {
          instructionText: capturedInstruction,
          durationText: capturedDuration,
          questions: capturedQuestions
        },
        paper
      )
    ) {
      clearLocalExamDraft(capturedPaperId);
      return;
    }

    let flushed = false;
    const flushDraft = () => {
      if (flushed || isSavingRef.current) return;
      flushed = true;
      saveLocalExamDraft({
        paperId: capturedPaperId,
        baseUpdatedAt: capturedBaseUpdatedAt,
        savedAt: new Date().toISOString(),
        instructionText: capturedInstruction,
        durationText: capturedDuration,
        questions: capturedQuestions
      });
    };

    const timerId = window.setTimeout(() => {
      pendingDraftTimerRef.current = null;
      flushDraft();
    }, 250);
    pendingDraftTimerRef.current = timerId;

    return () => {
      if (pendingDraftTimerRef.current === timerId) {
        window.clearTimeout(timerId);
        pendingDraftTimerRef.current = null;
        flushDraft();
      }
    };
  }, [instructionText, durationText, questions, isDirty, isLocked, paper.id]);

  // Layer 2: Silent, low-frequency server auto-save (25s idle or 2m max wait) for DRAFT/REVISION papers
  const triggerServerAutoSave = async () => {
    clearAllAutoSaveTimers();
    const live = latestLiveStateRef.current;
    const handler = onAutoSaveDraftRef.current;
    const cleaned = cleanExamQuestionsForSave(live.questions);

    if (
      !canAutoSavePaperToServer({
        isLocked: live.isLocked,
        status: live.paper.status,
        hasHandler: Boolean(handler),
        isDirty: live.isDirty,
        isManualSaving: isSavingRef.current,
        isAutoSaving: isAutoSavingRef.current,
        hasNewerServerVersion: live.hasNewerServerVersion,
        cleanedQuestionCount: cleaned.length
      })
    ) {
      return;
    }

    const savedInstruction = live.instructionText.trim() || DEFAULT_EXAM_INSTRUCTION;
    const savedDuration = live.durationText.trim() || DEFAULT_EXAM_DURATION;

    if (
      !hasDraftDiffFromPaper(
        {
          instructionText: savedInstruction,
          durationText: savedDuration,
          questions: cleaned
        },
        live.paper
      )
    ) {
      clearLocalExamDraft(live.paper.id);
      setIsDirty(false);
      setRestoredLocalDraft(false);
      return;
    }

    const targetPaperId = live.paper.id;
    const snapshotBeforeSave = buildDraftSnapshotKey({
      instructionText: live.instructionText,
      durationText: live.durationText,
      questions: live.questions
    });

    isAutoSavingRef.current = true;
    setAutoSaveUi({ status: 'saving' });

    try {
      const savedPaper = await handler!({
        ...live.paper,
        instructionText: savedInstruction,
        durationText: savedDuration,
        questions: cleaned,
        status: resolveAutoSaveStatus(live.paper.status)
      });

      const stillSamePaper = hydratedPaperIdRef.current === targetPaperId;
      if (!stillSamePaper) {
        const storedDraft = loadLocalExamDraft(targetPaperId);
        if (storedDraft && buildDraftSnapshotKey(storedDraft) === snapshotBeforeSave) {
          clearLocalExamDraft(targetPaperId);
        }
        return;
      }

      lastSyncedUpdatedAtRef.current = savedPaper?.updatedAt || latestServerUpdatedAtRef.current;
      const latestAfterSave = latestLiveStateRef.current;
      const snapshotAfterSave = buildDraftSnapshotKey({
        instructionText: latestAfterSave.instructionText,
        durationText: latestAfterSave.durationText,
        questions: latestAfterSave.questions
      });
      const timeLabel = new Date().toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit'
      });

      if (snapshotAfterSave === snapshotBeforeSave) {
        clearLocalExamDraft(targetPaperId);
        setIsDirty(false);
        setRestoredLocalDraft(false);
        setHasNewerServerVersion(false);
        setAutoSaveUi({ status: 'saved', timeLabel });
      } else {
        setAutoSaveUi({ status: 'saved', timeLabel });
        autoSaveIdleTimerRef.current = window.setTimeout(() => {
          autoSaveIdleTimerRef.current = null;
          void triggerServerAutoSave();
        }, AUTO_SAVE_IDLE_MS);
      }
    } catch {
      if (hydratedPaperIdRef.current === targetPaperId) {
        setAutoSaveUi({ status: 'retry' });
        autoSaveRetryTimerRef.current = window.setTimeout(() => {
          autoSaveRetryTimerRef.current = null;
          void triggerServerAutoSave();
        }, AUTO_SAVE_RETRY_MS);
      }
    } finally {
      isAutoSavingRef.current = false;
    }
  };

  useEffect(() => {
    if (hydratedPaperIdRef.current !== paper.id) return;

    const cleanedCount = cleanExamQuestionsForSave(questions).length;
    const eligible = canAutoSavePaperToServer({
      isLocked,
      status: paper.status,
      hasHandler: Boolean(onAutoSaveDraftRef.current),
      isDirty,
      isManualSaving: isSavingRef.current,
      isAutoSaving: isAutoSavingRef.current,
      hasNewerServerVersion,
      cleanedQuestionCount: cleanedCount
    });

    if (!eligible) {
      if (!isDirty || isLocked || hasNewerServerVersion) {
        clearAllAutoSaveTimers();
      }
      return;
    }

    setAutoSaveUi(prev =>
      prev.status === 'idle' || prev.status === 'saved' ? { status: 'local' } : prev
    );

    if (autoSaveIdleTimerRef.current !== null) {
      window.clearTimeout(autoSaveIdleTimerRef.current);
    }
    autoSaveIdleTimerRef.current = window.setTimeout(() => {
      autoSaveIdleTimerRef.current = null;
      void triggerServerAutoSave();
    }, AUTO_SAVE_IDLE_MS);

    if (autoSaveMaxWaitTimerRef.current === null) {
      autoSaveMaxWaitTimerRef.current = window.setTimeout(() => {
        autoSaveMaxWaitTimerRef.current = null;
        void triggerServerAutoSave();
      }, AUTO_SAVE_MAX_WAIT_MS);
    }
  }, [
    instructionText,
    durationText,
    questions,
    isDirty,
    isLocked,
    hasNewerServerVersion,
    paper.id,
    paper.status
  ]);

  // Retry silent auto-save promptly when network connectivity returns
  useEffect(() => {
    const handleOnline = () => {
      const live = latestLiveStateRef.current;
      if (!live.isDirty || live.isLocked || !onAutoSaveDraftRef.current) return;
      if (autoSaveRetryTimerRef.current !== null) {
        window.clearTimeout(autoSaveRetryTimerRef.current);
      }
      autoSaveRetryTimerRef.current = window.setTimeout(() => {
        autoSaveRetryTimerRef.current = null;
        void triggerServerAutoSave();
      }, 1500);
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
      clearAllAutoSaveTimers();
    };
  }, []);

  // Warn user before closing/reloading browser tab if there are unsaved local edits
  useEffect(() => {
    if (!isDirty || isLocked) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty, isLocked]);

  // Otomatis sesuaikan tinggi kotak penulisan soal & sub-poin agar tidak pernah perlu digulir (scroll)
  const adjustTextareaHeight = (el: HTMLTextAreaElement | null, minHeightPx: number = 64) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(minHeightPx, el.scrollHeight)}px`;
  };

  useEffect(() => {
    const allQuestionTextareas = document.querySelectorAll<HTMLTextAreaElement>(
      'textarea[data-auto-expand="question"]'
    );
    allQuestionTextareas.forEach(el => adjustTextareaHeight(el, 68));

    const allSubpointTextareas = document.querySelectorAll<HTMLTextAreaElement>(
      'textarea[data-auto-expand="subpoint"]'
    );
    allSubpointTextareas.forEach(el => adjustTextareaHeight(el, 38));
  }, [questions, paper.id]);

  const draftPaperPreview: ExamPaperRecord = useMemo(
    () => ({
      ...paper,
      instructionText,
      durationText,
      questions
    }),
    [paper, instructionText, durationText, questions]
  );

  const addQuestion = () => {
    if (isLocked) return;
    setIsDirty(true);
    setQuestions(prev => [...prev, createBlankExamQuestion(String(prev.length + 1))]);
  };

  const removeQuestion = (qIndex: number) => {
    if (isLocked) return;
    setIsDirty(true);
    if (questions.length <= 1) {
      setQuestions([createBlankExamQuestion('1')]);
      return;
    }
    setQuestions(prev => prev.filter((_, idx) => idx !== qIndex));
  };

  const updateQuestionText = (qIndex: number, text: string) => {
    if (isLocked) return;
    setIsDirty(true);
    setQuestions(prev => prev.map((q, idx) => (idx === qIndex ? { ...q, questionText: text } : q)));
  };

  // Sisipkan kurung ayat Al-Qur'an ﴿ ... ﴾ langsung di dalam area pengetikan WYSIWYG (aktif seketika dengan khat Mushaf & kursor di dalam kurung)
  const insertQuranIntoRichElement = (
    elId: string,
    currentVal: string,
    onUpdate: (nextVal: string) => void,
    emptyPrefix: string = ''
  ) => {
    const el = document.getElementById(elId) as HTMLElement | null;
    if (el) {
      const sel = window.getSelection();
      const selectionInsideEl = Boolean(
        sel && sel.rangeCount > 0 && sel.anchorNode && el.contains(sel.anchorNode)
      );

      if (selectionInsideEl && sel) {
        const selectedText = sel.toString();
        if (selectedText.trim().length > 0) {
          const inner = selectedText.replace(/^[﴿\s]+|[﴾\s]+$/g, '').trim();
          document.execCommand('insertText', false, `﴿ ${inner} ﴾ ${QURAN_CARET_SENTINEL}`);
          const finalValue = renderRichHtmlAndRestoreCaret(el, serializeRichEditorDom(el));
          onUpdate(finalValue);
          return;
        }

        const cleanCurrent = stripFormattingMarkers(currentVal).trim();
        const snippetWithSentinel =
          cleanCurrent.length === 0
            ? `${emptyPrefix}﴿ ${QURAN_CARET_SENTINEL} ﴾`
            : `﴿ ${QURAN_CARET_SENTINEL} ﴾`;
        document.execCommand('insertText', false, snippetWithSentinel);
        const finalValue = renderRichHtmlAndRestoreCaret(el, serializeRichEditorDom(el));
        onUpdate(finalValue);
        return;
      }

      const clean = stripFormattingMarkers(currentVal).trim();
      const rawWithSentinel =
        clean.length === 0
          ? `${emptyPrefix}﴿ ${QURAN_CARET_SENTINEL} ﴾`
          : `${currentVal} ﴿ ${QURAN_CARET_SENTINEL} ﴾`;
      const finalValue = renderRichHtmlAndRestoreCaret(el, rawWithSentinel);
      onUpdate(finalValue);
      return;
    }

    const clean = stripFormattingMarkers(currentVal).trim();
    const snippet =
      clean.length === 0
        ? `${emptyPrefix}﴿  ﴾`
        : `${currentVal} ﴿  ﴾`;
    onUpdate(snippet);
  };

  const insertQuranVerseBracket = (qIndex: number) => {
    if (isLocked) return;
    const targetInfo = activeFieldByQuestionRef.current[qIndex] || { type: 'question' };

    if (targetInfo.type === 'subpoint') {
      const subElId = `subpoint-input-${qIndex}-${targetInfo.sIndex}`;
      if (document.getElementById(subElId)) {
        insertQuranIntoRichElement(
          subElId,
          questions[qIndex]?.subPoints?.[targetInfo.sIndex] || '',
          nextVal => updateSubPoint(qIndex, targetInfo.sIndex, nextVal),
          ''
        );
        return;
      }
    } else if (targetInfo.type === 'poetry') {
      const poetryElId = `poetry-input-${qIndex}-${targetInfo.vIndex}-${targetInfo.field}`;
      if (document.getElementById(poetryElId)) {
        insertQuranIntoRichElement(
          poetryElId,
          questions[qIndex]?.poetryVerses?.[targetInfo.vIndex]?.[targetInfo.field] || '',
          nextVal => updatePoetryVerse(qIndex, targetInfo.vIndex, targetInfo.field, nextVal),
          ''
        );
        return;
      }
    }

    insertQuranIntoRichElement(
      `question-textarea-${qIndex}`,
      questions[qIndex]?.questionText || '',
      nextText => updateQuestionText(qIndex, nextText),
      'قال الله تعالى: '
    );
  };

  // Sisipkan kurung ayat Al-Qur'an ﴿ ... ﴾ pada sub-poin (أ، ب، ج / 1، 2، 3)
  const insertQuranBracketInSubPoint = (qIndex: number, sIndex: number) => {
    if (isLocked) return;
    activeFieldByQuestionRef.current[qIndex] = { type: 'subpoint', sIndex };
    insertQuranIntoRichElement(
      `subpoint-input-${qIndex}-${sIndex}`,
      questions[qIndex]?.subPoints?.[sIndex] || '',
      nextVal => updateSubPoint(qIndex, sIndex, nextVal),
      ''
    );
  };

  // Terapkan format Bold, Italic, atau Underline secara langsung (WYSIWYG) di dalam area pengetikan aktif
  const applyInlineFormatToQuestion = (
    qIndex: number,
    formatType: 'bold' | 'italic' | 'underline'
  ) => {
    if (isLocked) return;
    const targetInfo = activeFieldByQuestionRef.current[qIndex] || { type: 'question' };

    let elId = `question-textarea-${qIndex}`;
    let applyValue = (nextVal: string) => updateQuestionText(qIndex, nextVal);

    if (targetInfo.type === 'poetry') {
      elId = `poetry-input-${qIndex}-${targetInfo.vIndex}-${targetInfo.field}`;
      applyValue = (nextVal: string) =>
        updatePoetryVerse(qIndex, targetInfo.vIndex, targetInfo.field, nextVal);
    } else if (targetInfo.type === 'subpoint') {
      elId = `subpoint-input-${qIndex}-${targetInfo.sIndex}`;
      applyValue = (nextVal: string) => updateSubPoint(qIndex, targetInfo.sIndex, nextVal);
    }

    let editorEl = document.getElementById(elId) as HTMLElement | null;
    if (!editorEl) {
      editorEl = document.getElementById(`question-textarea-${qIndex}`) as HTMLElement | null;
      applyValue = (nextVal: string) => updateQuestionText(qIndex, nextVal);
    }
    if (!editorEl) return;

    editorEl.focus();

    // Jika kursor berada di tengah kata/kalimat yang sudah di-bold/italic/underline tanpa mem-blok (collapsed caret),
    // pilih otomatis elemen format tersebut agar klik tombol B/I/U langsung mematikan format pada kata/kalimat itu.
    const sel = window.getSelection();
    const tagMap: Record<'bold' | 'italic' | 'underline', string[]> = {
      bold: ['B', 'STRONG'],
      italic: ['I', 'EM'],
      underline: ['U']
    };
    if (sel && sel.rangeCount > 0 && sel.isCollapsed && editorEl.contains(sel.anchorNode)) {
      let node: Node | null = sel.anchorNode;
      let matchingAncestor: HTMLElement | null = null;
      while (node && node !== editorEl) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as HTMLElement;
          if (tagMap[formatType].includes(el.tagName.toUpperCase())) {
            matchingAncestor = el;
            break;
          }
        }
        node = node.parentNode;
      }
      if (matchingAncestor) {
        const range = document.createRange();
        range.selectNodeContents(matchingAncestor);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }

    try {
      document.execCommand('styleWithCSS', false, 'false');
    } catch {
      // ignore if unsupported
    }
    document.execCommand(formatType, false);
    const serialized = serializeRichEditorDom(editorEl);
    applyValue(serialized);

    const detected = detectFormatsAtSelectionInElement(editorEl);
    if (detected) {
      updateQuestionActiveFormats(qIndex, detected);
    }
  };

  const handleFormattingKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    qIndex: number
  ) => {
    if (isLocked) return;
    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        applyInlineFormatToQuestion(qIndex, 'bold');
      } else if (key === 'i') {
        e.preventDefault();
        applyInlineFormatToQuestion(qIndex, 'italic');
      } else if (key === 'u') {
        e.preventDefault();
        applyInlineFormatToQuestion(qIndex, 'underline');
      }
    }
  };

  const addPoetryVerse = (qIndex: number) => {
    if (isLocked) return;
    setIsDirty(true);
    setQuestions(prev =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        const existingVerses = q.poetryVerses || [];
        return {
          ...q,
          poetryVerses: [
            ...existingVerses,
            {
              id: `V_${Date.now()}_${existingVerses.length + 1}`,
              firstHemistich: '',
              secondHemistich: ''
            }
          ]
        };
      })
    );
  };

  const updatePoetryVerse = (
    qIndex: number,
    vIndex: number,
    field: 'firstHemistich' | 'secondHemistich',
    value: string
  ) => {
    if (isLocked) return;
    setIsDirty(true);
    setQuestions(prev =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        const verses = [...(q.poetryVerses || [])];
        if (verses[vIndex]) {
          verses[vIndex] = { ...verses[vIndex], [field]: value };
        }
        return { ...q, poetryVerses: verses };
      })
    );
  };

  const removePoetryVerse = (qIndex: number, vIndex: number) => {
    if (isLocked) return;
    setIsDirty(true);
    setQuestions(prev =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        return {
          ...q,
          poetryVerses: (q.poetryVerses || []).filter((_, i) => i !== vIndex)
        };
      })
    );
  };

  const addSubPoint = (qIndex: number) => {
    if (isLocked) return;
    setIsDirty(true);
    setQuestions(prev =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        return {
          ...q,
          subPoints: [...(q.subPoints || []), '']
        };
      })
    );
  };

  const updateSubPoint = (qIndex: number, sIndex: number, value: string) => {
    if (isLocked) return;
    setIsDirty(true);
    setQuestions(prev =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        const nextSubs = [...(q.subPoints || [])];
        nextSubs[sIndex] = value;
        return { ...q, subPoints: nextSubs };
      })
    );
  };

  const removeSubPoint = (qIndex: number, sIndex: number) => {
    if (isLocked) return;
    setIsDirty(true);
    setQuestions(prev =>
      prev.map((q, idx) => {
        if (idx !== qIndex) return q;
        return {
          ...q,
          subPoints: (q.subPoints || []).filter((_, i) => i !== sIndex)
        };
      })
    );
  };

  const toggleSubPointStyle = (qIndex: number, style: 'ABJAD' | 'NUMERIC') => {
    if (isLocked) return;
    setIsDirty(true);
    setQuestions(prev =>
      prev.map((q, idx) => (idx === qIndex ? { ...q, subPointStyle: style } : q))
    );
  };

  const validateHasQuestions = (): ExamQuestionItem[] | null => {
    const cleaned = cleanExamQuestionsForSave(questions);

    if (cleaned.length === 0) {
      showError('يرجى كتابة سؤال واحد على الأقل قبل الحفظ.');
      return null;
    }
    return cleaned;
  };

  const finalizeSuccessfulSave = (
    cleaned: ExamQuestionItem[],
    savedInstruction: string,
    savedDuration: string
  ) => {
    clearAllAutoSaveTimers();
    if (pendingDraftTimerRef.current !== null) {
      window.clearTimeout(pendingDraftTimerRef.current);
      pendingDraftTimerRef.current = null;
    }
    clearLocalExamDraft(paper.id);
    lastSyncedUpdatedAtRef.current = latestServerUpdatedAtRef.current;
    setInstructionText(savedInstruction);
    setDurationText(savedDuration);
    setQuestions(cleaned);
    setIsDirty(false);
    setRestoredLocalDraft(false);
    setHasNewerServerVersion(false);
    setAutoSaveUi({ status: 'idle' });
  };

  const handleSaveDraftClick = async () => {
    const cleaned = validateHasQuestions();
    if (!cleaned) return;
    const savedInstruction = instructionText.trim() || DEFAULT_EXAM_INSTRUCTION;
    const savedDuration = durationText.trim() || DEFAULT_EXAM_DURATION;
    clearAllAutoSaveTimers();
    if (pendingDraftTimerRef.current !== null) {
      window.clearTimeout(pendingDraftTimerRef.current);
      pendingDraftTimerRef.current = null;
    }
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      await onSaveDraft({
        ...paper,
        instructionText: savedInstruction,
        durationText: savedDuration,
        questions: cleaned,
        status: isAdminMode ? paper.status : resolveAutoSaveStatus(paper.status)
      });
      finalizeSuccessfulSave(cleaned, savedInstruction, savedDuration);
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSubmitFinalClick = async () => {
    const cleaned = validateHasQuestions();
    if (!cleaned) return;

    const confirmed = await confirmAction(
      isAdminMode ? 'حفظ التعديلات؟' : 'إرسال الأسئلة النهائية؟',
      isAdminMode
        ? 'سيتم حفظ التعديلات مباشرة في قاعدة البيانات.'
        : 'بعد الإرسال النهائي سيتم قفل التعديل حتى تتم مراجعتها من قبل اللجنة والرئيس.',
      isAdminMode ? 'نعم، احفظ' : 'نعم، أرسل النهائي'
    );
    if (!confirmed) return;

    const savedInstruction = instructionText.trim() || DEFAULT_EXAM_INSTRUCTION;
    const savedDuration = durationText.trim() || DEFAULT_EXAM_DURATION;
    clearAllAutoSaveTimers();
    if (pendingDraftTimerRef.current !== null) {
      window.clearTimeout(pendingDraftTimerRef.current);
      pendingDraftTimerRef.current = null;
    }
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      await onSubmitFinal({
        ...paper,
        instructionText: savedInstruction,
        durationText: savedDuration,
        questions: cleaned,
        status: 'SUBMITTED'
      });
      finalizeSuccessfulSave(cleaned, savedInstruction, savedDuration);
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleApproveDirectClick = async () => {
    if (!onApproveDirectly) return;
    const cleaned = validateHasQuestions();
    if (!cleaned) return;

    const savedInstruction = instructionText.trim() || DEFAULT_EXAM_INSTRUCTION;
    const savedDuration = durationText.trim() || DEFAULT_EXAM_DURATION;
    clearAllAutoSaveTimers();
    if (pendingDraftTimerRef.current !== null) {
      window.clearTimeout(pendingDraftTimerRef.current);
      pendingDraftTimerRef.current = null;
    }
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      await onApproveDirectly({
        ...paper,
        instructionText: savedInstruction,
        durationText: savedDuration,
        questions: cleaned,
        status: 'APPROVED'
      });
      finalizeSuccessfulSave(cleaned, savedInstruction, savedDuration);
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleReloadServerVersionClick = async () => {
    const confirmed = await confirmAction(
      'تحميل نسخة الخادم؟',
      'سيتم استبدال التعديلات المحلية غير المحفوظة بالنسخة المحفوظة حالياً على الخادم.',
      'نعم، حمّل نسخة الخادم'
    );
    if (!confirmed) return;
    applyServerPaperToForm(paper, true);
  };

  const periodInfo = getExamPeriodArabicLabel(paper.period);
  const statusBadgeInfo = useMemo(() => {
    switch (paper.status) {
      case 'APPROVED':
        return { label: 'معتمد نهائي', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
      case 'RESUBMITTED':
        return { label: 'تم التعديل (قيد الاعتماد)', cls: 'bg-purple-50 text-purple-800 border-purple-200' };
      case 'SUBMITTED':
        return { label: 'قيد المراجعة', cls: 'bg-blue-50 text-blue-800 border-blue-200' };
      case 'REVISION':
        return { label: 'مطلوب تعديل', cls: 'bg-red-50 text-red-800 border-red-200' };
      default:
        return { label: 'مسودة', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    }
  }, [paper.status]);

  return (
    <div className="space-y-3 sm:space-y-4 pb-24 sm:pb-6 font-tajawal" dir="rtl">
      {/* Responsive RTL Command Bar — Clean on Mobile, Tablet, and Desktop */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-3 sm:px-4 sm:py-3 shadow-2xs space-y-2.5 overflow-visible">
        <input
          ref={wordFileInputRef}
          type="file"
          accept=".docx,.txt"
          onChange={handleWordFileSelected}
          className="hidden"
        />

        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          {/* TOP SECTION: Subject/Period Selectors (Lecturer) or Back + Subject Info + Status Badge (Admin) */}
          {subjectSelector && periodSelector ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full xl:w-auto min-w-0">
              <div className="w-full sm:w-auto sm:min-w-[240px] min-w-0">{subjectSelector}</div>
              <div className="w-full sm:w-auto sm:min-w-[210px] min-w-0">{periodSelector}</div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {onBack && (
                  <button
                    type="button"
                    onClick={onBack}
                    className="h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#064E3B] text-xs font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <span>→</span>
                    <span>رجوع</span>
                  </button>
                )}
                <div className="min-w-0 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                    {paper.subjectName}
                  </h3>
                  <span className="text-[11px] sm:text-xs font-bold text-slate-500 truncate">
                    · {paper.className} ({paper.classGender === 'FEMALE' ? 'بنات' : 'بنين'}) · {periodInfo.shortLabel}
                  </span>
                  {paper.isMultiLecturerGroup && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[#064E3B] text-[10px] font-extrabold">
                      {MULTI_LECTURER_LABEL}
                    </span>
                  )}
                </div>
              </div>

              {/* Status Badge pinned neatly on the left of the top header row in Admin/Direct view */}
              <span
                className={`h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl border text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center shrink-0 ${statusBadgeInfo.cls}`}
              >
                {statusBadgeInfo.label}
              </span>
            </div>
          )}

          {/* BOTTOM SECTION: Separated into 2 Clean Rows on Mobile, Responsive Flex on Tablet/Desktop */}
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between xl:justify-end gap-2 pt-2 xl:pt-0 border-t xl:border-t-0 border-slate-100">
            {/* Row 1 (Main Action Row): Fits 100% inside card on Mobile & Tablet without overflow */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
              {subjectSelector && periodSelector && (
                <span
                  className={`h-9 px-3 rounded-xl border text-xs font-extrabold inline-flex items-center justify-center shrink-0 ${statusBadgeInfo.cls}`}
                >
                  {statusBadgeInfo.label}
                </span>
              )}

              {!isLocked && (
                <>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleSaveDraftClick}
                    className="h-9 px-3 sm:px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1 whitespace-nowrap flex-1 sm:flex-initial disabled:opacity-50 cursor-pointer"
                    title={isAdminMode ? 'حفظ التعديلات' : 'حفظ كمسودة'}
                  >
                    <span>حفظ</span>
                  </button>

                  {!isAdminMode && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleSubmitFinalClick}
                      className="h-9 px-3.5 sm:px-4 rounded-xl bg-[#064E3B] hover:bg-emerald-800 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap flex-[1.4] sm:flex-initial disabled:opacity-50 cursor-pointer"
                      title="إرسال الأسئلة النهائية للجنة الاختبارات"
                    >
                      <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                      </svg>
                      <span>{paper.status === 'REVISION' ? 'إرسال بعد التعديل' : 'إرسال النهائي'}</span>
                    </button>
                  )}

                  {isAdminMode && onRequestRevision && (
                    <button
                      type="button"
                      onClick={() => onRequestRevision(draftPaperPreview)}
                      className="h-9 px-2.5 sm:px-3.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap flex-1 sm:flex-initial cursor-pointer"
                      title="طلب تعديل من المدرس مع إرسال ملاحظات المراجعة"
                    >
                      <svg className="w-3.5 h-3.5 shrink-0 text-amber-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                      <span>{paper.status === 'REVISION' ? 'الملاحظات' : 'طلب تعديل'}</span>
                    </button>
                  )}

                  {isAdminMode && onApproveDirectly && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={handleApproveDirectClick}
                      className="h-9 px-3 sm:px-4 rounded-xl bg-[#064E3B] hover:bg-emerald-800 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap flex-[1.35] sm:flex-initial disabled:opacity-50 cursor-pointer"
                    >
                      <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                      </svg>
                      <span>حفظ واعتماد</span>
                    </button>
                  )}
                </>
              )}
            </div>

            {/* Row 2 (Export & Tools Row): Copy from class, "Word" Dropdown, "طباعة", and Settings Icon Button */}
            <div className="flex items-center gap-2 w-full sm:w-auto">
              {!isLocked && copyablePapers.length > 0 && (
                <div ref={copyMenuRef} className="relative flex-1 sm:flex-initial">
                  <button
                    type="button"
                    onClick={() => setShowCopyMenu(prev => !prev)}
                    className={`w-full sm:w-auto h-9 px-3 rounded-xl border text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      showCopyMenu
                        ? 'border-[#064E3B] bg-emerald-50/70 text-[#064E3B]'
                        : 'border-slate-200/90 bg-slate-50 hover:bg-slate-100 text-slate-700'
                    }`}
                    title="نسخ الأسئلة من فصل آخر لتوحيد الورقة"
                  >
                    <svg className="w-3.5 h-3.5 text-[#064E3B] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                    </svg>
                    <span>نسخ من فصل</span>
                  </button>

                  {showCopyMenu && (
                    <div className="absolute right-0 sm:left-0 sm:right-auto top-full mt-1.5 w-64 max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 z-30 space-y-1 custom-scrollbar">
                      <div className="px-2 py-1 text-[10px] font-extrabold text-slate-400 border-b border-slate-100">
                        اختر فصلاً لنسخ أسئلته:
                      </div>
                      {copyablePapers.map(src => (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => handleCopyFromPaper(src)}
                          className="w-full px-2.5 py-2 rounded-lg hover:bg-emerald-50 text-right transition-colors cursor-pointer"
                        >
                          <div className="text-xs font-extrabold text-slate-800 truncate">
                            {src.subjectName} — {src.className}
                          </div>
                          <div className="text-[10px] font-bold text-slate-500 mt-0.5">
                            {src.classGender === 'FEMALE' ? 'بنات' : 'بنين'} · {src.questions.length} أسئلة
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Interactive Word Dropdown Menu */}
              <div ref={wordMenuRef} className="relative flex-1 sm:flex-initial">
                <button
                  type="button"
                  onClick={() => setShowWordMenu(prev => !prev)}
                  className={`w-full sm:w-auto h-9 px-3 rounded-xl border text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    showWordMenu
                      ? 'border-[#064E3B] bg-emerald-50/70 text-[#064E3B]'
                      : 'border-slate-200/90 bg-slate-50 hover:bg-slate-100 text-slate-700'
                  }`}
                  title="قالب ورفع ملف Word (.docx)"
                >
                  <svg className="w-3.5 h-3.5 text-slate-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  <span>Word</span>
                  <svg className="w-3 h-3 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                {showWordMenu && (
                  <div className="absolute right-0 sm:left-0 sm:right-auto top-full mt-1.5 w-48 bg-white border border-slate-200 rounded-xl shadow-lg p-1 z-30 space-y-0.5">
                    <button
                      type="button"
                      onClick={handleDownloadWordTemplateClick}
                      className="w-full px-2.5 py-2 rounded-lg hover:bg-slate-50 text-slate-700 text-xs font-extrabold flex items-center gap-2 text-right cursor-pointer"
                    >
                      <svg className="w-4 h-4 text-[#064E3B] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                      <span>تحميل قالب Word</span>
                    </button>

                    {!isLocked && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowWordMenu(false);
                          wordFileInputRef.current?.click();
                        }}
                        className="w-full px-2.5 py-2 rounded-lg hover:bg-slate-50 text-slate-700 text-xs font-extrabold flex items-center gap-2 text-right cursor-pointer"
                      >
                        <svg className="w-4 h-4 text-blue-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                        </svg>
                        <span>رفع واستيراد Word</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Print & Preview A4 PDF Button */}
              <button
                type="button"
                onClick={() =>
                  openSinglePageA4PrintWindow(
                    draftPaperPreview,
                    yearName,
                    EXAM_KOP_IMAGE_URL,
                    printLayoutMode
                  )
                }
                className="flex-1 sm:flex-initial h-9 px-3 rounded-xl border border-slate-200/90 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                title="معاينة الورقة وطباعة PDF (A4)"
              >
                <svg className="w-3.5 h-3.5 text-slate-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
                <span>طباعة</span>
              </button>

              {/* Settings Icon Toggle Button */}
              <button
                type="button"
                onClick={() => setShowPaperSettings(prev => !prev)}
                title="إعدادات التوجيه وتخطيط الطباعة (ورقة كاملة أو ورقتان في A4)"
                aria-label="إعدادات الورقة"
                className={`h-9 w-9 rounded-xl border text-xs font-extrabold transition-colors inline-flex items-center justify-center shrink-0 cursor-pointer ${
                  showPaperSettings
                    ? 'border-[#064E3B] bg-[#064E3B] text-white'
                    : 'border-slate-200/90 bg-slate-50 hover:bg-slate-100 text-slate-600'
                }`}
              >
                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
                </svg>
              </button>
            </div>
          </div>
        </div>

        {/* Collapsible Header Instruction & Layout Settings Panel (Compact Inline-Labeled Pills) */}
        {showPaperSettings && (
          <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="flex items-center bg-slate-50 border border-slate-200/90 rounded-xl px-3 h-9 focus-within:border-[#064E3B] focus-within:bg-white transition-colors">
              <span className="text-[11px] font-bold text-slate-400 ml-1.5 shrink-0">
                التوجيه:
              </span>
              <input
                type="text"
                disabled={isLocked}
                value={instructionText}
                onChange={e => {
                  setIsDirty(true);
                  setInstructionText(e.target.value);
                }}
                placeholder="أجب عما يلي:"
                className="w-full bg-transparent text-xs font-extrabold text-slate-900 focus:outline-none disabled:text-slate-500"
              />
            </div>

            <div className="flex items-center bg-slate-50 border border-slate-200/90 rounded-xl px-3 h-9 focus-within:border-[#064E3B] focus-within:bg-white transition-colors">
              <span className="text-[11px] font-bold text-slate-400 ml-1.5 shrink-0">
                الطباعة:
              </span>
              <select
                value={printLayoutMode}
                onChange={e => setPrintLayoutMode(e.target.value as ExamPrintLayoutMode)}
                className="w-full bg-transparent text-xs font-extrabold text-slate-900 focus:outline-none cursor-pointer truncate"
              >
                <option value="AUTO">تلقائي (ورقتان في A4 إذا كانت قصيرة)</option>
                <option value="TWO_PER_PAGE">ورقتان في صفحة A4 (أعلى وأسفل)</option>
                <option value="SINGLE_PAGE">ورقة كاملة A4 (نسخة واحدة)</option>
              </select>
            </div>
          </div>
        )}

        {!isLocked &&
          onAutoSaveDraft &&
          (paper.status === 'DRAFT' || paper.status === 'REVISION') &&
          autoSaveUi.status !== 'idle' && (
            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] font-bold">
              {autoSaveUi.status === 'saving' && (
                <span className="text-slate-500 inline-flex items-center gap-1.5">
                  <svg className="w-3.5 h-3.5 animate-spin text-[#064E3B] shrink-0" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
                  </svg>
                  <span>جارٍ الحفظ التلقائي في الخادم...</span>
                </span>
              )}
              {autoSaveUi.status === 'saved' && (
                <span className="text-emerald-700 inline-flex items-center gap-1.5">
                  <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                  </svg>
                  <span>تم الحفظ التلقائي في الخادم ({autoSaveUi.timeLabel})</span>
                </span>
              )}
              {autoSaveUi.status === 'local' && (
                <span className="text-slate-500">
                  محفوظة مؤقتاً في هذا الجهاز — سيُحفظ تلقائياً في الخادم بعد التوقف عن الكتابة
                </span>
              )}
              {autoSaveUi.status === 'retry' && (
                <span className="text-amber-700">
                  محفوظة بأمان في هذا الجهاز — تعذر الوصول للخادم وسيُعاد الحفظ التلقائي قريباً
                </span>
              )}
            </div>
          )}
      </div>

      {/* Restored Local Draft Notice (Non-destructive Recovery Banner) */}
      {restoredLocalDraft && !isLocked && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-amber-950">
          <div className="text-xs font-bold leading-relaxed">
            تم استعادة مسودة محلية غير محفوظة على الخادم تلقائياً. يرجى الضغط على «حفظ» لحفظها في قاعدة البيانات.
          </div>
          <button
            type="button"
            onClick={handleReloadServerVersionClick}
            className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 text-[11px] font-extrabold transition-colors shrink-0 cursor-pointer"
          >
            العودة لنسخة الخادم
          </button>
        </div>
      )}

      {/* Server Update Notice While User Has Unsaved Local Edits */}
      {hasNewerServerVersion && !isLocked && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-blue-950">
          <div className="text-xs font-bold leading-relaxed">
            وصل تحديث من الخادم لهذا المقرر، وتم الإبقاء على كتابتك الحالية حتى لا تضيع.
          </div>
          <button
            type="button"
            onClick={handleReloadServerVersionClick}
            className="px-2.5 py-1.5 rounded-lg border border-blue-300 bg-white hover:bg-blue-100 text-blue-900 text-[11px] font-extrabold transition-colors shrink-0 cursor-pointer"
          >
            تحميل نسخة الخادم
          </button>
        </div>
      )}

      {/* Revision Alert Banner if Status === REVISION */}
      {paper.status === 'REVISION' && paper.revisionNotes && (
        <div className="bg-red-50 border border-red-300 rounded-xl p-3.5 text-red-950">
          <div className="text-xs font-extrabold text-red-900 mb-1">
            ملاحظات رئيس لجنة الاختبارات (يرجى تعديل الأسئلة وفق الملاحظات أدناه ثم الضغط على "إرسال بعد التعديل"):
          </div>
          <p className="text-xs sm:text-sm font-bold leading-relaxed whitespace-pre-line bg-white/80 border border-red-200 rounded-lg p-2.5">
            {paper.revisionNotes}
          </p>
        </div>
      )}

      {/* Previous Revision History Info for Admin or Resubmitted Paper */}
      {(paper.status === 'RESUBMITTED' || isAdminMode) && (paper.previousRevisionNotes || paper.revisionNotes) && paper.status !== 'REVISION' && (
        <div className="bg-purple-50 border border-purple-200 rounded-xl p-3 text-purple-950">
          <div className="text-xs font-extrabold text-purple-900 mb-0.5">
            ملاحظات المراجعة السابقة على هذه الورقة:
          </div>
          <p className="text-xs font-bold leading-relaxed whitespace-pre-line">
            {paper.previousRevisionNotes || paper.revisionNotes}
          </p>
        </div>
      )}

      {/* Admin Mode: Pending Unlock Request Alert inside Editor */}
      {isAdminMode && paper.editRequestStatus === 'PENDING' && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="text-xs sm:text-sm font-extrabold text-amber-950 flex items-center gap-1.5 flex-wrap">
              <span className="inline-block w-2 h-2 rounded-full bg-amber-500 shrink-0" />
              <span>طلب فتح قفل التعديل من المدرس ({paper.editRequestBy || paper.lecturerName})</span>
            </div>
            {paper.editRequestReason && (
              <p className="text-xs font-bold text-amber-900 bg-white/80 border border-amber-200 rounded-xl px-3 py-2 leading-relaxed">
                السبب: {paper.editRequestReason}
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0 w-full sm:w-auto">
            {onApproveEditUnlock && (
              <button
                type="button"
                onClick={() => onApproveEditUnlock(paper)}
                className="h-9 px-3.5 rounded-xl bg-[#064E3B] hover:bg-emerald-800 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs"
              >
                <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                </svg>
                <span>موافقة وفتح</span>
              </button>
            )}
            {onRejectEditUnlock && (
              <button
                type="button"
                onClick={() => onRejectEditUnlock(paper)}
                className="h-9 px-3.5 rounded-xl border border-red-300 bg-white hover:bg-red-50 text-red-700 text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <span>رفض الطلب</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Unlocked by Admin Banner for Lecturer */}
      {!isLocked && !isAdminMode && paper.status === 'DRAFT' && paper.editRequestStatus === 'APPROVED' && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-3 sm:p-3.5 flex items-start gap-2.5 text-xs font-bold text-emerald-950">
          <svg className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
          </svg>
          <span className="leading-relaxed">
            تمت الموافقة على فتح قفل التعديل من قبل مسؤول الأسئلة — يمكنك الآن تعديل الأسئلة ثم الضغط على <strong>&quot;إرسال النهائي&quot;</strong> لإعادة إرسالها.
          </span>
        </div>
      )}

      {/* Locked Info Banner for Lecturer */}
      {isLocked && !isAdminMode && (
        <div className={`border rounded-2xl p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs font-bold ${
          paper.editRequestStatus === 'PENDING'
            ? 'bg-amber-50 border-amber-300 text-amber-950'
            : 'bg-slate-100 border-slate-300 text-slate-700'
        }`}>
          <div className="min-w-0 space-y-1">
            <div className="leading-relaxed">
              {paper.status === 'APPROVED'
                ? 'تم اعتماد هذه الأسئلة رسمياً من قبل لجنة الاختبارات وهي جاهزة للطباعة.'
                : paper.status === 'RESUBMITTED'
                ? 'تم إرسال الأسئلة المعدلة بعد المراجعة إلى لجنة الاختبارات وهي بانتظار الاعتماد النهائي.'
                : paper.status === 'SUBMITTED'
                ? 'تم إرسال الأسئلة النهائية للجنة الاختبارات وهي قيد المراجعة.'
                : 'إدخال الأسئلة لهذه الفترة مغلق حالياً من قبل الإدارة.'}
            </div>
            {paper.editRequestStatus === 'PENDING' && (
              <div className="text-[11px] font-extrabold text-amber-800">
                طلب فتح التعديل قيد المراجعة لدى مسؤول الأسئلة
                {paper.editRequestReason ? ` — السبب: ${paper.editRequestReason}` : ''}
              </div>
            )}
            {paper.editRequestStatus === 'REJECTED' && (
              <div className="text-[11px] font-extrabold text-red-700">
                تم رفض طلب فتح التعديل السابق. يمكنك التواصل مع مسؤول الأسئلة أو تقديم طلب جديد عند الحاجة.
              </div>
            )}
          </div>

          {(paper.status === 'SUBMITTED' || paper.status === 'RESUBMITTED' || paper.status === 'APPROVED') && onRequestEditUnlock && (
            <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
              {paper.editRequestStatus === 'PENDING' ? (
                <a
                  href={buildExamUnlockRequestWhatsAppUrl(paper, yearName, paper.editRequestReason || '', paper.lecturerName)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full sm:w-auto h-9 px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shadow-2xs"
                >
                  <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                  </svg>
                  <span>متابعة عبر واتساب</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setUnlockReasonInput('');
                    setUnlockWaClicked(false);
                    setShowUnlockModal(true);
                  }}
                  className="w-full sm:w-auto h-9 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs"
                >
                  <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                  </svg>
                  <span>طلب فتح التعديل</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Full-Width Distraction-Free Question Cards (Preview is available via Print) */}
      <div className="space-y-2.5">
        {questions.map((q, qIdx) => (
            <div
              key={q.id || qIdx}
              className="bg-white border border-slate-200/90 rounded-2xl p-3 sm:p-3.5 space-y-2.5 shadow-2xs transition-colors focus-within:border-[#064E3B]/50"
            >
              {/* Responsive Question Header:
                  - On Mobile (<640px):
                    Row 1: [س1] + [خط المصحف مفعّل] on Right | [🗑️ Delete] on Left
                    Row 2: [﴿آية﴾ | + بيت | + فرع] on Right | [B | I | U] on Left
                  - On Tablet & Desktop (>=640px):
                    Single clean row with [س1] on Right and [﴿آية﴾ | + بيت | + فرع] + [B | I | U] + [🗑️] on Left */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-center justify-between sm:justify-start gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-lg bg-[#064E3B] text-white text-xs font-extrabold tabular-nums shrink-0"
                      title={`يُطبع في الورقة: ${getQuestionOrdinalTitle(qIdx)}`}
                    >
                      س{qIdx + 1}
                    </span>
                    {questionHasQuranVerse(q) && (
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 rounded-md truncate">
                        خط المصحف مفعّل ﴿...﴾
                      </span>
                    )}
                  </div>

                  {!isLocked && questions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeQuestion(qIdx)}
                      title="حذف السؤال"
                      aria-label="حذف السؤال"
                      className="sm:hidden w-7 h-7 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  )}
                </div>

                {!isLocked && (
                  <div className="flex items-center justify-between sm:justify-end gap-1.5 w-full sm:w-auto bg-slate-50/70 sm:bg-transparent p-1 sm:p-0 rounded-xl border border-slate-200/70 sm:border-0">
                    {/* Insert Tools: ﴿آية﴾ | + بيت | + فرع */}
                    <div className="inline-flex items-center bg-white sm:bg-slate-50 border border-slate-200/80 rounded-lg p-0.5 shadow-2xs sm:shadow-none">
                      <button
                        type="button"
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => insertQuranVerseBracket(qIdx)}
                        title="إدراج آية قرآنية بخط المصحف العثماني (أو اكتبها بين قوسين مزدوجين (( ... )))"
                        className="h-6 px-2 rounded-md hover:bg-emerald-50/60 hover:text-[#064E3B] text-slate-700 text-[11px] font-extrabold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        ﴿آية﴾
                      </button>
                      <span className="w-px h-3.5 bg-slate-200" />
                      <button
                        type="button"
                        onClick={() => addPoetryVerse(qIdx)}
                        title="إضافة بيت شعري (صدر وعجز)"
                        className="h-6 px-2 rounded-md hover:bg-emerald-50/60 hover:text-[#064E3B] text-slate-700 text-[11px] font-extrabold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        + بيت
                      </button>
                      <span className="w-px h-3.5 bg-slate-200" />
                      <button
                        type="button"
                        onClick={() => addSubPoint(qIdx)}
                        title="إضافة فرع (أ، ب، ج)"
                        className="h-6 px-2 rounded-md hover:bg-emerald-50/60 hover:text-[#064E3B] text-slate-700 text-[11px] font-extrabold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        + فرع
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      {/* Tombol Format Teks: Bold (B), Italic (I), Underline (U) dengan Indikator Status Aktif */}
                      <div
                        className="inline-flex items-center bg-white sm:bg-slate-50 border border-slate-200/80 rounded-lg p-0.5 gap-0.5 shadow-2xs sm:shadow-none"
                        dir="ltr"
                      >
                        <button
                          type="button"
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => applyInlineFormatToQuestion(qIdx, 'bold')}
                          title={
                            activeFormatsByQuestion[qIdx]?.bold
                              ? 'خط عريض (مفعّل ✓) — اضغط لإلغاء التغميق (Ctrl+B)'
                              : 'خط عريض — Bold (Ctrl+B)'
                          }
                          aria-label="Bold"
                          aria-pressed={Boolean(activeFormatsByQuestion[qIdx]?.bold)}
                          className={`h-6 w-6 rounded-md text-xs font-serif font-black transition-all flex items-center justify-center cursor-pointer ${
                            activeFormatsByQuestion[qIdx]?.bold
                              ? 'bg-[#064E3B] text-white shadow-2xs ring-1 ring-[#064E3B]'
                              : 'hover:bg-slate-100 hover:text-[#064E3B] text-slate-700'
                          }`}
                        >
                          B
                        </button>
                        <span className="w-px h-3.5 bg-slate-200" />
                        <button
                          type="button"
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => applyInlineFormatToQuestion(qIdx, 'italic')}
                          title={
                            activeFormatsByQuestion[qIdx]?.italic
                              ? 'خط مائل (مفعّل ✓) — اضغط لإلغاء الإمالة (Ctrl+I)'
                              : 'خط مائل — Italic (Ctrl+I)'
                          }
                          aria-label="Italic"
                          aria-pressed={Boolean(activeFormatsByQuestion[qIdx]?.italic)}
                          className={`h-6 w-6 rounded-md text-xs font-serif italic font-bold transition-all flex items-center justify-center cursor-pointer ${
                            activeFormatsByQuestion[qIdx]?.italic
                              ? 'bg-[#064E3B] text-white shadow-2xs ring-1 ring-[#064E3B]'
                              : 'hover:bg-slate-100 hover:text-[#064E3B] text-slate-700'
                          }`}
                        >
                          I
                        </button>
                        <span className="w-px h-3.5 bg-slate-200" />
                        <button
                          type="button"
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => applyInlineFormatToQuestion(qIdx, 'underline')}
                          title={
                            activeFormatsByQuestion[qIdx]?.underline
                              ? 'تحته خط (مفعّل ✓) — اضغط لإلغاء الخط السفلي (Ctrl+U)'
                              : 'تحته خط — Underline (Ctrl+U)'
                          }
                          aria-label="Underline"
                          aria-pressed={Boolean(activeFormatsByQuestion[qIdx]?.underline)}
                          className={`h-6 w-6 rounded-md text-xs font-serif underline underline-offset-2 font-bold transition-all flex items-center justify-center cursor-pointer ${
                            activeFormatsByQuestion[qIdx]?.underline
                              ? 'bg-[#064E3B] text-white shadow-2xs ring-1 ring-[#064E3B]'
                              : 'hover:bg-slate-100 hover:text-[#064E3B] text-slate-700'
                          }`}
                        >
                          U
                        </button>
                      </div>

                      {questions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeQuestion(qIdx)}
                          title="حذف السؤال"
                          aria-label="حذف السؤال"
                          className="hidden sm:flex w-7 h-7 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 items-center justify-center transition-colors shrink-0 cursor-pointer"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Main Question WYSIWYG Input Area (Auto-Expanding, Direct Inline Formatting) */}
              <RichExamTextInput
                id={`question-textarea-${qIdx}`}
                disabled={isLocked}
                value={q.questionText}
                minHeightPx={60}
                onFocus={() => {
                  activeFieldByQuestionRef.current[qIdx] = { type: 'question' };
                }}
                onCursorFormatChange={fmt => updateQuestionActiveFormats(qIdx, fmt)}
                onKeyDown={e => handleFormattingKeyDown(e, qIdx)}
                onChange={nextText => updateQuestionText(qIdx, nextText)}
                placeholder={`اكتب نص السؤال (${getQuestionOrdinalTitle(qIdx)}) هنا...`}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50/40 focus:bg-white text-sm sm:text-base font-turath font-normal text-slate-900 focus:outline-none focus:border-[#064E3B] leading-relaxed transition-colors whitespace-pre-wrap break-words"
              />

              {/* Arabic Poetry Verses Section (الأبيات الشعرية - الشطر الأول والشطر الثاني) */}
              {q.poetryVerses && q.poetryVerses.length > 0 && (
                <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-600">
                      الأبيات الشعرية (الصدر ... العجز)
                    </span>
                    {!isLocked && (
                      <button
                        type="button"
                        onClick={() => addPoetryVerse(qIdx)}
                        className="text-[11px] font-extrabold text-[#064E3B] hover:underline cursor-pointer"
                      >
                        + بيت آخر
                      </button>
                    )}
                  </div>

                  {q.poetryVerses.map((verse, vIdx) => (
                    <div
                      key={verse.id || vIdx}
                      className="flex flex-col sm:grid sm:grid-cols-[1fr_auto_1fr_auto] items-stretch sm:items-center gap-1.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <RichExamTextInput
                          id={`poetry-input-${qIdx}-${vIdx}-firstHemistich`}
                          singleLine
                          disabled={isLocked}
                          value={verse.firstHemistich}
                          onFocus={() => {
                            activeFieldByQuestionRef.current[qIdx] = {
                              type: 'poetry',
                              vIndex: vIdx,
                              field: 'firstHemistich'
                            };
                          }}
                          onCursorFormatChange={fmt => updateQuestionActiveFormats(qIdx, fmt)}
                          onKeyDown={e => handleFormattingKeyDown(e, qIdx)}
                          onChange={nextVal =>
                            updatePoetryVerse(qIdx, vIdx, 'firstHemistich', nextVal)
                          }
                          placeholder="الشطر الأول (الصدر)..."
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-sm font-turath font-normal text-slate-900 focus:outline-none focus:border-[#064E3B]"
                        />
                        {!isLocked && (
                          <button
                            type="button"
                            onClick={() => removePoetryVerse(qIdx, vIdx)}
                            className="sm:hidden text-slate-400 hover:text-red-600 w-6 h-7 rounded flex items-center justify-center text-xs font-extrabold shrink-0"
                            title="حذف البيت"
                          >
                            ×
                          </button>
                        )}
                      </div>
                      <span className="hidden sm:inline-block text-xs font-extrabold text-slate-400 tracking-widest">
                        ...
                      </span>
                      <RichExamTextInput
                        id={`poetry-input-${qIdx}-${vIdx}-secondHemistich`}
                        singleLine
                        disabled={isLocked}
                        value={verse.secondHemistich}
                        onFocus={() => {
                          activeFieldByQuestionRef.current[qIdx] = {
                            type: 'poetry',
                            vIndex: vIdx,
                            field: 'secondHemistich'
                          };
                        }}
                        onCursorFormatChange={fmt => updateQuestionActiveFormats(qIdx, fmt)}
                        onKeyDown={e => handleFormattingKeyDown(e, qIdx)}
                        onChange={nextVal =>
                          updatePoetryVerse(qIdx, vIdx, 'secondHemistich', nextVal)
                        }
                        placeholder="الشطر الثاني (العجز)..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-sm font-turath font-normal text-slate-900 focus:outline-none focus:border-[#064E3B]"
                      />
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={() => removePoetryVerse(qIdx, vIdx)}
                          className="hidden sm:inline-flex text-slate-400 hover:text-red-600 px-1.5 py-1 rounded text-xs font-extrabold cursor-pointer"
                          title="حذف البيت"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Sub-Points Section (الفروع) */}
              {q.subPoints && q.subPoints.length > 0 && (
                <div className="bg-slate-50/80 border border-slate-200/80 rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-slate-600">
                      الفروع:
                    </span>
                    {!isLocked && (
                      <div className="flex items-center gap-2">
                        <select
                          value={q.subPointStyle || 'ABJAD'}
                          onChange={e =>
                            toggleSubPointStyle(
                              qIdx,
                              e.target.value as 'ABJAD' | 'NUMERIC'
                            )
                          }
                          aria-label="نوع ترقيم الفروع"
                          className="px-2 py-0.5 rounded-md border border-slate-200 bg-white text-[11px] font-extrabold text-slate-700 focus:outline-none focus:border-[#064E3B]"
                        >
                          <option value="ABJAD">أ. ، ب. ، ج.</option>
                          <option value="NUMERIC">1. ، 2. ، 3.</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => addSubPoint(qIdx)}
                          className="text-[11px] font-extrabold text-[#064E3B] hover:underline cursor-pointer"
                        >
                          + فرع
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {q.subPoints.map((sp, sIdx) => (
                      <div key={sIdx} className="flex items-start gap-1.5">
                        <span className="w-5 pt-1.5 text-xs font-extrabold text-slate-600 text-left shrink-0">
                          {getSubPointPrefix(sIdx, q.subPointStyle)}
                        </span>
                        <div className="flex-1 min-w-0">
                          <RichExamTextInput
                            id={`subpoint-input-${qIdx}-${sIdx}`}
                            disabled={isLocked}
                            value={sp}
                            minHeightPx={34}
                            onFocus={() => {
                              activeFieldByQuestionRef.current[qIdx] = {
                                type: 'subpoint',
                                sIndex: sIdx
                              };
                            }}
                            onCursorFormatChange={fmt => updateQuestionActiveFormats(qIdx, fmt)}
                            onKeyDown={e => handleFormattingKeyDown(e, qIdx)}
                            onChange={nextVal => updateSubPoint(qIdx, sIdx, nextVal)}
                            placeholder={`فرع (${getSubPointPrefix(sIdx, q.subPointStyle)})...`}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-sm font-turath font-normal text-slate-900 focus:outline-none focus:border-[#064E3B] leading-relaxed whitespace-pre-wrap break-words"
                          />
                        </div>
                        {!isLocked && (
                          <div className="flex items-center gap-1 shrink-0 pt-0.5">
                            <button
                              type="button"
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => insertQuranBracketInSubPoint(qIdx, sIdx)}
                              title="إدراج آية قرآنية بخط المصحف العثماني في هذا الفرع (أو اكتبها بين (( ... )))"
                              className="h-8 px-2 rounded-lg border border-emerald-200/90 bg-emerald-50/70 hover:bg-emerald-100 text-[#064E3B] text-[11px] font-extrabold shrink-0 transition-colors cursor-pointer"
                            >
                              ﴿آية﴾
                            </button>
                            <button
                              type="button"
                              onClick={() => removeSubPoint(qIdx, sIdx)}
                              className="text-slate-400 hover:text-red-600 hover:bg-red-50 w-7 h-8 rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0 transition-colors cursor-pointer"
                              title="حذف الفرع"
                            >
                              ×
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}

          {/* Add Question Button */}
          {!isLocked && (
            <button
              type="button"
              onClick={addQuestion}
              className="w-full py-2.5 rounded-2xl border-2 border-dashed border-slate-300 hover:border-[#064E3B] bg-white hover:bg-emerald-50/30 text-slate-700 hover:text-[#064E3B] text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M12 4v16m8-8H4" />
              </svg>
              <span>إضافة سؤال جديد (س{questions.length + 1})</span>
            </button>
          )}
      </div>

      {/* Lecturer Unlock Request Modal (Responsive across Mobile, Tablet, Desktop) */}
      {showUnlockModal && onRequestEditUnlock && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => !submittingUnlock && setShowUnlockModal(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200/80 max-w-md w-full overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-100 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 leading-snug">
                  طلب فتح تعديل الأسئلة
                </h3>
                <p className="text-[11px] sm:text-xs font-bold text-slate-500 mt-0.5 truncate">
                  {paper.subjectName} · {paper.className} ({paper.classGender === 'FEMALE' ? 'بنات' : 'بنين'})
                </p>
              </div>
              <button
                type="button"
                disabled={submittingUnlock}
                onClick={() => setShowUnlockModal(false)}
                aria-label="إغلاق"
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3.5">
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 text-[11px] sm:text-xs font-bold text-emerald-950 leading-relaxed">
                سيتم توجيه طلبك إلى{' '}
                <strong>
                  {paper.classGender === 'FEMALE'
                    ? 'مسؤولة الأسئلة والاختبارات (قسم البنات)'
                    : 'مسؤول الأسئلة والاختبارات (قسم البنين)'}
                </strong>{' '}
                عبر الواتساب وتسجيله في النظام للموافقة وفتح القفل.
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-slate-800">
                  سبب طلب فتح التعديل <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={3}
                  value={unlockReasonInput}
                  onChange={e => setUnlockReasonInput(e.target.value)}
                  placeholder="مثال: يوجد خطأ إملائي في السؤال الثاني أو تعديل صيغة السؤال..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#064E3B] focus:ring-2 focus:ring-emerald-500/15 leading-relaxed resize-y"
                />
              </div>

              {/* Step 1: Direct WhatsApp link (never blocked on mobile browsers) */}
              <a
                href={buildExamUnlockRequestWhatsAppUrl(
                  paper,
                  yearName,
                  unlockReasonInput.trim() || 'تصحيح خطأ في الأسئلة النهائية',
                  paper.lecturerName
                )}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setUnlockWaClicked(true)}
                className={`w-full h-10 px-4 rounded-xl border text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-2 ${
                  unlockWaClicked
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-emerald-600 bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                }`}
              >
                <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                </svg>
                <span>
                  {unlockWaClicked
                    ? 'تم فتح واتساب ✓ (اضغط لإعادة الإرسال)'
                    : '1. مراسلة مسؤول الأسئلة عبر واتساب'}
                </span>
              </a>
            </div>

            <div className="px-4 sm:px-5 py-3.5 bg-slate-50/70 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
              <button
                type="button"
                disabled={submittingUnlock}
                onClick={() => setShowUnlockModal(false)}
                className="w-full sm:w-auto h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-extrabold transition-colors cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={submittingUnlock}
                onClick={async () => {
                  const cleanReason = unlockReasonInput.trim();
                  if (!cleanReason) {
                    showError('يرجى كتابة سبب طلب فتح التعديل أولاً.');
                    return;
                  }
                  setSubmittingUnlock(true);
                  try {
                    await onRequestEditUnlock(paper, cleanReason);
                    setShowUnlockModal(false);
                    if (!unlockWaClicked) {
                      const waUrl = buildExamUnlockRequestWhatsAppUrl(
                        paper,
                        yearName,
                        cleanReason,
                        paper.lecturerName
                      );
                      const link = document.createElement('a');
                      link.href = waUrl;
                      link.target = '_blank';
                      link.rel = 'noopener noreferrer';
                      document.body.appendChild(link);
                      link.click();
                      document.body.removeChild(link);
                    }
                  } catch (err: any) {
                    showError(err?.message || 'فشل إرسال طلب فتح التعديل.');
                  } finally {
                    setSubmittingUnlock(false);
                  }
                }}
                className="w-full sm:w-auto h-10 px-5 rounded-xl bg-[#064E3B] hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-extrabold transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <span>{submittingUnlock ? 'جاري الإرسال...' : '2. تأكيد وتسجيل الطلب في النظام'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

