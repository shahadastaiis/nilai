import { ExamPaperRecord, ExamPaperStatus, ExamQuestionItem } from '../../types';
import {
  DEFAULT_EXAM_INSTRUCTION,
  DEFAULT_EXAM_DURATION
} from '../../services/dataService';

export const AUTO_SAVE_IDLE_MS = 4000;
export const AUTO_SAVE_MAX_WAIT_MS = 30000;
export const AUTO_SAVE_RETRY_MS = 15000;

export interface LocalExamDraft {
  paperId: string;
  baseUpdatedAt: string;
  savedAt: string;
  instructionText: string;
  durationText: string;
  questions: ExamQuestionItem[];
}

export type ServerHydrationAction =
  | 'SWITCH_PAPER'
  | 'SYNC_SERVER'
  | 'CONFLICT_KEEP_LOCAL'
  | 'IGNORE';

const STORAGE_PREFIX = 'siakad_exam_draft_v1_';

export const getExamDraftStorageKey = (paperId: string): string =>
  `${STORAGE_PREFIX}${paperId}`;

export const normalizeExamInstructionText = (raw?: string): string =>
  !raw || raw === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
    ? DEFAULT_EXAM_INSTRUCTION
    : raw;

export const normalizeExamDurationText = (raw?: string): string =>
  raw || DEFAULT_EXAM_DURATION;

export const createBlankExamQuestion = (suffix: string = '1'): ExamQuestionItem => ({
  id: `Q_${Date.now()}_${suffix}`,
  questionText: '',
  poetryVerses: [],
  subPoints: [],
  subPointStyle: 'ABJAD'
});

export const getInitialQuestionsFromPaper = (
  paperQuestions?: ExamQuestionItem[]
): ExamQuestionItem[] =>
  paperQuestions && paperQuestions.length > 0
    ? paperQuestions
    : [createBlankExamQuestion('1')];

export const cleanExamQuestionsForSave = (
  questions: ExamQuestionItem[]
): ExamQuestionItem[] =>
  (questions || [])
    .map(q => ({
      ...q,
      questionText: (q.questionText || '').trim(),
      poetryVerses: (q.poetryVerses || [])
        .map(v => ({
          ...v,
          firstHemistich: (v.firstHemistich || '').trim(),
          secondHemistich: (v.secondHemistich || '').trim()
        }))
        .filter(v => v.firstHemistich.length > 0 || v.secondHemistich.length > 0),
      subPoints: (q.subPoints || []).map(sp => (sp || '').trim()).filter(sp => sp.length > 0)
    }))
    .filter(
      q =>
        q.questionText.length > 0 ||
        (q.poetryVerses && q.poetryVerses.length > 0) ||
        (q.subPoints && q.subPoints.length > 0)
    );

const canonicalizeQuestionsForComparison = (questions: ExamQuestionItem[]): string => {
  const normalized = cleanExamQuestionsForSave(questions).map(q => ({
    questionText: q.questionText,
    poetryVerses: (q.poetryVerses || []).map(v => ({
      firstHemistich: v.firstHemistich,
      secondHemistich: v.secondHemistich
    })),
    subPoints: q.subPoints || [],
    subPointStyle: q.subPointStyle || 'ABJAD'
  }));

  return JSON.stringify(normalized);
};

export const buildDraftSnapshotKey = (draft: {
  instructionText: string;
  durationText: string;
  questions: ExamQuestionItem[];
}): string =>
  JSON.stringify({
    instructionText: normalizeExamInstructionText(draft.instructionText).trim(),
    durationText: normalizeExamDurationText(draft.durationText).trim(),
    questions: canonicalizeQuestionsForComparison(draft.questions)
  });

export const hasDraftDiffFromPaper = (
  draft: {
    instructionText: string;
    durationText: string;
    questions: ExamQuestionItem[];
  },
  serverPaper: Pick<ExamPaperRecord, 'instructionText' | 'durationText' | 'questions'>
): boolean => {
  const normDraftInstruction = normalizeExamInstructionText(draft.instructionText).trim();
  const normServerInstruction = normalizeExamInstructionText(serverPaper.instructionText).trim();
  if (normDraftInstruction !== normServerInstruction) return true;

  const normDraftDuration = normalizeExamDurationText(draft.durationText).trim();
  const normServerDuration = normalizeExamDurationText(serverPaper.durationText).trim();
  if (normDraftDuration !== normServerDuration) return true;

  return (
    canonicalizeQuestionsForComparison(draft.questions) !==
    canonicalizeQuestionsForComparison(serverPaper.questions || [])
  );
};

export const resolveAutoSaveStatus = (currentStatus: ExamPaperStatus): ExamPaperStatus =>
  currentStatus === 'REVISION' ? 'REVISION' : 'DRAFT';

export const canAutoSavePaperToServer = (params: {
  isLocked: boolean;
  status: ExamPaperStatus;
  hasHandler: boolean;
  isDirty: boolean;
  isManualSaving: boolean;
  isAutoSaving: boolean;
  hasNewerServerVersion: boolean;
  cleanedQuestionCount: number;
}): boolean => {
  if (params.isLocked) return false;
  if (params.status !== 'DRAFT' && params.status !== 'REVISION') return false;
  if (!params.hasHandler) return false;
  if (!params.isDirty) return false;
  if (params.isManualSaving || params.isAutoSaving) return false;
  if (params.hasNewerServerVersion) return false;
  return params.cleanedQuestionCount > 0;
};

export const shouldHydrateFromServerPaper = (params: {
  prevPaperId: string | null;
  prevServerUpdatedAt: string;
  nextPaperId: string;
  nextServerUpdatedAt: string;
  isDirty: boolean;
  isSaving: boolean;
}): ServerHydrationAction => {
  const {
    prevPaperId,
    prevServerUpdatedAt,
    nextPaperId,
    nextServerUpdatedAt,
    isDirty,
    isSaving
  } = params;

  if (prevPaperId !== nextPaperId) {
    return 'SWITCH_PAPER';
  }

  if (isSaving) {
    return 'IGNORE';
  }

  if (!nextServerUpdatedAt || nextServerUpdatedAt === prevServerUpdatedAt) {
    return 'IGNORE';
  }

  return isDirty ? 'CONFLICT_KEEP_LOCAL' : 'SYNC_SERVER';
};

export const isLocalDraftApplicable = (
  draft: LocalExamDraft | null,
  serverPaper: Pick<ExamPaperRecord, 'id' | 'updatedAt' | 'instructionText' | 'durationText' | 'questions'>
): draft is LocalExamDraft => {
  if (!draft || draft.paperId !== serverPaper.id) return false;
  if (!Array.isArray(draft.questions) || draft.questions.length === 0) return false;
  if (!hasDraftDiffFromPaper(draft, serverPaper)) return false;

  const serverUpdatedAt = serverPaper.updatedAt || '';
  if (!serverUpdatedAt) return true;
  if (draft.baseUpdatedAt === serverUpdatedAt) return true;

  const draftSavedMs = Date.parse(draft.savedAt || '');
  const serverUpdatedMs = Date.parse(serverUpdatedAt);
  if (!Number.isNaN(draftSavedMs) && !Number.isNaN(serverUpdatedMs)) {
    return draftSavedMs > serverUpdatedMs;
  }

  return false;
};

export const loadLocalExamDraft = (paperId: string): LocalExamDraft | null => {
  if (typeof window === 'undefined' || !window.localStorage || !paperId) return null;
  try {
    const raw = window.localStorage.getItem(getExamDraftStorageKey(paperId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalExamDraft>;
    if (
      !parsed ||
      parsed.paperId !== paperId ||
      !Array.isArray(parsed.questions) ||
      typeof parsed.instructionText !== 'string' ||
      typeof parsed.durationText !== 'string'
    ) {
      return null;
    }
    return {
      paperId: parsed.paperId,
      baseUpdatedAt: typeof parsed.baseUpdatedAt === 'string' ? parsed.baseUpdatedAt : '',
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      instructionText: parsed.instructionText,
      durationText: parsed.durationText,
      questions: parsed.questions
    };
  } catch {
    return null;
  }
};

export const saveLocalExamDraft = (draft: LocalExamDraft): void => {
  if (typeof window === 'undefined' || !window.localStorage || !draft.paperId) return;
  try {
    window.localStorage.setItem(getExamDraftStorageKey(draft.paperId), JSON.stringify(draft));
  } catch {
    // Ignore quota or private-browsing storage errors silently
  }
};

export const clearLocalExamDraft = (paperId: string): void => {
  if (typeof window === 'undefined' || !window.localStorage || !paperId) return;
  try {
    window.localStorage.removeItem(getExamDraftStorageKey(paperId));
  } catch {
    // Ignore storage removal errors silently
  }
};
