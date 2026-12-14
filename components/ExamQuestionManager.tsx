/**
 * Unified Exam Question Manager Barrel
 * Re-exports modular exam helpers, print engine, preview card, editor form, lecturer view, and admin view.
 */

export {
  EXAM_KOP_IMAGE_URL,
  EXAM_KOP_FALLBACK_URL,
  EXAM_PERIOD_OPTIONS,
  getQuestionOrdinalTitle,
  getSubPointPrefix,
  hasQuranBracketText,
  questionHasQuranVerse,
  valueToRichEditorHtml,
  serializeRichEditorDom,
  renderTextWithQuranFont,
  computeAutoFitA4Metrics,
  RichExamTextInput
} from './exam/examHelpers';
export type { ExamPrintLayoutMode, AutoFitMetrics } from './exam/examHelpers';

export {
  openSinglePageA4PrintWindow,
  openBulkA4PrintWindow,
  buildRevisionWhatsAppUrl,
  buildExamUnlockRequestWhatsAppUrl
} from './exam/examPrintEngine';

export { SinglePageA4PreviewCard } from './exam/SinglePageA4PreviewCard';
export { ExamPaperEditorForm } from './exam/ExamPaperEditorForm';
export { LecturerExamEditor } from './exam/LecturerExamEditor';
export { AdminExamManager } from './exam/AdminExamManager';
