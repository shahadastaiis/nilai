import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  User,
  Role,
  AcademicYear,
  Class,
  SubjectView,
  ExamPeriodType,
  ExamPaperStatus,
  ExamPoetryVerse,
  ExamQuestionItem,
  ExamPaperRecord,
  ExamSettings
} from '../types';
import {
  DEFAULT_LOGO_URL,
  DEFAULT_EXAM_INSTRUCTION,
  DEFAULT_EXAM_DURATION,
  API_URL,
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
  requestExamPaperEditUnlock,
  approveExamPaperEditUnlock,
  rejectExamPaperEditUnlock,
  resolveAdminWhatsAppNumber,
  subscribeToData
} from '../services/mockData';
import { showSuccess, showError, confirmAction } from '../utils/swal';
import { EXAM_KOP_DATA_URI } from '../utils/examKopDataUri';
import { UTHMANIC_FONT_DATA_URI } from '../utils/uthmanicFontDataUri';
import {
  downloadExamWordTemplate,
  parseExamQuestionsFromWordFile,
  normalizeQuranBrackets
} from '../utils/examWordHelper';

// ============================================================================
// HELPER: ARABIC ORDINALS & ABJAD LABELS
// ============================================================================
const ARABIC_ORDINALS = [
  'السؤال الأول',
  'السؤال الثاني',
  'السؤال الثالث',
  'السؤال الرابع',
  'السؤال الخامس',
  'السؤال السادس',
  'السؤال السابع',
  'السؤال الثامن',
  'السؤال التاسع',
  'السؤال العاشر',
  'السؤال الحادي عشر',
  'السؤال الثاني عشر',
  'السؤال الثالث عشر',
  'السؤال الرابع عشر',
  'السؤال الخامس عشر',
  'السؤال السادس عشر',
  'السؤال السابع عشر',
  'السؤال الثامن عشر',
  'السؤال التاسع عشر',
  'السؤال العشرون'
];

const ABJAD_LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي', 'ك', 'ل', 'م', 'ن'];

export const getQuestionOrdinalTitle = (index: number): string => {
  if (index < ARABIC_ORDINALS.length) {
    return ARABIC_ORDINALS[index];
  }
  return `السؤال (${index + 1})`;
};

export const getSubPointPrefix = (index: number, style?: 'ABJAD' | 'NUMERIC'): string => {
  if (style === 'NUMERIC') {
    return `${index + 1}.`;
  }
  return `${ABJAD_LETTERS[index] || index + 1}.`;
};

const EXAM_PERIOD_OPTIONS: Array<{
  id: ExamPeriodType;
  label: string;
  shortLabel: string;
  semester: 1 | 2;
  isRemidi: boolean;
}> = [
  { id: 'UAS_SEM1', label: 'الامتحان النهائي - الفصل الأول', shortLabel: 'نهائي ف1', semester: 1, isRemidi: false },
  { id: 'UAS_SEM2', label: 'الامتحان النهائي - الفصل الثاني', shortLabel: 'نهائي ف2', semester: 2, isRemidi: false },
  { id: 'REMIDI_SEM1', label: 'الاختبار التكميلي - الفصل الأول', shortLabel: 'تكميلي ف1', semester: 1, isRemidi: true },
  { id: 'REMIDI_SEM2', label: 'الاختبار التكميلي - الفصل الثاني', shortLabel: 'تكميلي ف2', semester: 2, isRemidi: true }
];

export type ExamPrintLayoutMode = 'AUTO' | 'TWO_PER_PAGE' | 'SINGLE_PAGE';

export const EXAM_KOP_IMAGE_URL = EXAM_KOP_DATA_URI;
export const EXAM_KOP_FALLBACK_URL = '/kop-soal.png';

// ============================================================================
// AUTO-FIT 1-PAGE A4 & HALF-PAGE (2-IN-1) SCALING ENGINE
// ============================================================================
const DEFAULT_EXAM_FONT_PT = 16;
const MIN_EXAM_FONT_PT = 8.5;
const PT_TO_PX = 96 / 72;
const A4_WIDTH_PX = 793.7;

interface AutoFitMetrics {
  virtualLines: number;
  canFitHalfPage: boolean;
  baseFontSizePt: number;
  baseFontSizePx: number;
  subPointFontSizePx: number;
  poetryFontSizePx: number;
  lineHeight: number;
  questionGapPx: number;
  useTwoColumnQuestions: boolean;
  useInlineSubPoints: boolean;
  headerCompact: boolean;
}

// ============================================================================
// ============================================================================
// HELPER: QURANIC VERSE ﴿...﴾ & WYSIWYG INLINE FORMATTING (BOLD / ITALIC / UNDERLINE)
// ============================================================================
export const hasQuranBracketText = (text?: string): boolean => {
  if (!text) return false;
  const normalized = normalizeQuranBrackets(text);
  return /﴿[^﴾]*﴾/.test(normalized);
};

export const questionHasQuranVerse = (q?: ExamQuestionItem): boolean => {
  if (!q) return false;
  if (hasQuranBracketText(q.questionText)) return true;
  if ((q.subPoints || []).some(sp => hasQuranBracketText(sp))) return true;
  if (
    (q.poetryVerses || []).some(
      v => hasQuranBracketText(v.firstHemistich) || hasQuranBracketText(v.secondHemistich)
    )
  ) {
    return true;
  }
  return false;
};

const QURAN_CARET_SENTINEL = '\uE001';

// Render HTML WYSIWYG (termasuk <span class="font-quran"> untuk ﴿...﴾) lalu tempatkan kursor tepat pada posisi sentinel
const renderRichHtmlAndRestoreCaret = (
  el: HTMLElement,
  rawWithSentinel: string
): string => {
  el.innerHTML = valueToRichEditorHtml(rawWithSentinel);
  el.focus();

  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let targetNode: Text | null = null;
  let targetOffset = -1;
  let current = walker.nextNode();
  while (current) {
    const val = current.nodeValue || '';
    const idx = val.indexOf(QURAN_CARET_SENTINEL);
    if (idx !== -1) {
      targetNode = current as Text;
      targetOffset = idx;
      break;
    }
    current = walker.nextNode();
  }

  if (targetNode && targetOffset >= 0) {
    const cleanNodeText = (targetNode.nodeValue || '').split(QURAN_CARET_SENTINEL).join('');
    targetNode.nodeValue = cleanNodeText;
    const clampedOffset = Math.min(targetOffset, cleanNodeText.length);
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.setStart(targetNode, clampedOffset);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  return serializeRichEditorDom(el).split(QURAN_CARET_SENTINEL).join('');
};

const escapeBasicHtml = (str: string): string =>
  String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Konversi string tersimpan (mendukung <b>, <i>, <u> maupun **, *, __ serta ﴿...﴾) menjadi HTML untuk area pengetikan WYSIWYG
export const valueToRichEditorHtml = (rawStr?: string): string => {
  if (!rawStr) return '';
  const normalized = normalizeQuranBrackets(rawStr)
    .replace(/__([^_\r\n]+?)__/g, '<u>$1</u>')
    .replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\r\n]+?)\*(?!\*)/g, '$1<i>$2</i>');

  const withPlaceholders = normalized.replace(
    /<(\/?)(b|strong|i|em|u)\b[^>]*>/gi,
    '\u0001$1$2\u0002'
  );

  const escaped = escapeBasicHtml(withPlaceholders)
    .replace(/\u0001(b|strong)\u0002/gi, '<b>')
    .replace(/\u0001\/(b|strong)\u0002/gi, '</b>')
    .replace(/\u0001(i|em)\u0002/gi, '<i>')
    .replace(/\u0001\/(i|em)\u0002/gi, '</i>')
    .replace(/\u0001u\u0002/gi, '<u>')
    .replace(/\u0001\/u\u0002/gi, '</u>');

  const withQuran = escaped.replace(
    /﴿([^﴾]*)﴾/g,
    '<span class="font-quran text-[#064E3B] font-normal text-[0.875em]" style="font-family:\'UthmanicHafs\',\'KFGQPC Uthmanic Script HAFS\',\'Amiri Quran\',serif;font-weight:400;">﴿$1﴾</span>'
  );

  return withQuran.replace(/\r?\n/g, '<br>');
};

// Serialisasi DOM contentEditable kembali ke string tersimpan dengan tag <b>, <i>, <u> dan \n
export const serializeRichEditorDom = (rootEl: HTMLElement): string => {
  const serializeChildren = (parent: Node): string => {
    let out = '';
    const children = Array.from(parent.childNodes);
    children.forEach((node, idx) => {
      if (node.nodeType === Node.TEXT_NODE) {
        out += (node.nodeValue || '').replace(/\u00A0/g, ' ');
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const tag = el.tagName.toUpperCase();
        if (tag === 'BR') {
          out += '\n';
          return;
        }
        const isBlock = tag === 'DIV' || tag === 'P';
        if (isBlock && idx > 0 && !out.endsWith('\n')) {
          out += '\n';
        }
        let inner = serializeChildren(el);
        if (isBlock && inner === '\n') {
          return;
        }
        if (inner.length > 0) {
          const styleWeight = el.style?.fontWeight || '';
          const isBold =
            tag === 'B' ||
            tag === 'STRONG' ||
            styleWeight === 'bold' ||
            Number(styleWeight) >= 700;
          const isItalic =
            tag === 'I' || tag === 'EM' || el.style?.fontStyle === 'italic';
          const isUnderline =
            tag === 'U' || (el.style?.textDecoration || '').includes('underline');

          if (isUnderline) inner = `<u>${inner}</u>`;
          if (isItalic) inner = `<i>${inner}</i>`;
          if (isBold) inner = `<b>${inner}</b>`;
        }
        out += inner;
      }
    });
    return out;
  };

  const raw = serializeChildren(rootEl);
  return raw.replace(/\n$/, '');
};

export const renderTextWithQuranFont = (text?: string): React.ReactNode => {
  if (!text) return null;
  return (
    <span
      className="whitespace-pre-line"
      dangerouslySetInnerHTML={{ __html: valueToRichEditorHtml(text) }}
    />
  );
};

const stripFormattingMarkers = (text: string): string =>
  String(text || '')
    .replace(/<\/?(?:b|strong|i|em|u|span)\b[^>]*>/gi, '')
    .replace(/\*\*|__/g, '')
    .replace(/(^|[^*])\*(?!\*)/g, '$1');

interface RichExamTextInputProps {
  id: string;
  value: string;
  onChange: (nextValue: string) => void;
  onFocus?: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onCursorFormatChange?: (formats: { bold: boolean; italic: boolean; underline: boolean }) => void;
  placeholder?: string;
  disabled?: boolean;
  singleLine?: boolean;
  minHeightPx?: number;
  className?: string;
}

const detectFormatsAtSelectionInElement = (
  rootEl: HTMLElement | null
): { bold: boolean; italic: boolean; underline: boolean } | null => {
  if (!rootEl) return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const anchor = sel.anchorNode;
  if (!anchor || !rootEl.contains(anchor)) return null;

  let bold = false;
  let italic = false;
  let underline = false;

  try {
    bold = document.queryCommandState('bold');
    italic = document.queryCommandState('italic');
    underline = document.queryCommandState('underline');
  } catch {
    // fallback to DOM ancestor walk
  }

  let node: Node | null = anchor;
  while (node && node !== rootEl) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.tagName.toUpperCase();
      const fw = el.style?.fontWeight || '';
      if (tag === 'B' || tag === 'STRONG' || fw === 'bold' || Number(fw) >= 700) {
        bold = true;
      }
      if (tag === 'I' || tag === 'EM' || el.style?.fontStyle === 'italic') {
        italic = true;
      }
      if (tag === 'U' || (el.style?.textDecoration || '').includes('underline')) {
        underline = true;
      }
    }
    node = node.parentNode;
  }

  return { bold, italic, underline };
};

const RichExamTextInput: React.FC<RichExamTextInputProps> = ({
  id,
  value,
  onChange,
  onFocus,
  onKeyDown,
  onCursorFormatChange,
  placeholder = '',
  disabled = false,
  singleLine = false,
  minHeightPx = 60,
  className = ''
}) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const lastEmittedValueRef = useRef<string>(value);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const currentSerialized = serializeRichEditorDom(el);
    if (value !== currentSerialized || (el.innerHTML === '' && value !== '')) {
      const nextHtml = valueToRichEditorHtml(value);
      if (el.innerHTML !== nextHtml) {
        el.innerHTML = nextHtml;
      }
    }
    lastEmittedValueRef.current = value;
  }, [value]);

  const reportCursorFormat = () => {
    if (!onCursorFormatChange) return;
    const detected = detectFormatsAtSelectionInElement(editorRef.current);
    if (detected) {
      onCursorFormatChange(detected);
    }
  };

  useEffect(() => {
    if (!onCursorFormatChange) return;
    const handleSelectionChange = () => {
      const el = editorRef.current;
      if (!el || document.activeElement !== el) return;
      const detected = detectFormatsAtSelectionInElement(el);
      if (detected) {
        onCursorFormatChange(detected);
      }
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [onCursorFormatChange]);

  const handleInput = () => {
    const el = editorRef.current;
    if (!el || disabled) return;
    const serialized = serializeRichEditorDom(el);
    lastEmittedValueRef.current = serialized;
    onChange(serialized);
    reportCursorFormat();
  };

  const handleKeyDownInternal = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (singleLine && e.key === 'Enter') {
      e.preventDefault();
      return;
    }
    if (onKeyDown) {
      onKeyDown(e);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const plain = e.clipboardData.getData('text/plain');
    const cleanText = singleLine ? plain.replace(/\r?\n/g, ' ') : plain;
    const el = editorRef.current;
    if (el && hasQuranBracketText(cleanText)) {
      document.execCommand('insertText', false, `${cleanText}${QURAN_CARET_SENTINEL}`);
      const serialized = renderRichHtmlAndRestoreCaret(el, serializeRichEditorDom(el));
      lastEmittedValueRef.current = serialized;
      onChange(serialized);
      reportCursorFormat();
      return;
    }
    document.execCommand('insertText', false, cleanText);
  };

  const handleBlur = () => {
    const el = editorRef.current;
    if (!el || disabled) return;
    const currentSerialized = serializeRichEditorDom(el);
    if (hasQuranBracketText(currentSerialized)) {
      const nextHtml = valueToRichEditorHtml(currentSerialized);
      if (el.innerHTML !== nextHtml) {
        el.innerHTML = nextHtml;
      }
    }
  };

  const isEmpty = stripFormattingMarkers(value).trim().length === 0;

  return (
    <div className="relative w-full">
      {isEmpty && placeholder && (
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute inset-x-3 top-2 text-slate-400 font-turath text-sm sm:text-base truncate"
        >
          {placeholder}
        </div>
      )}
      <div
        id={id}
        ref={editorRef}
        role="textbox"
        aria-multiline={!singleLine}
        contentEditable={!disabled}
        suppressContentEditableWarning
        dir="rtl"
        style={{ minHeight: singleLine ? undefined : `${minHeightPx}px` }}
        onFocus={() => {
          if (onFocus) onFocus();
          setTimeout(reportCursorFormat, 0);
        }}
        onBlur={handleBlur}
        onMouseUp={reportCursorFormat}
        onKeyUp={reportCursorFormat}
        onTouchEnd={() => setTimeout(reportCursorFormat, 10)}
        onInput={handleInput}
        onKeyDown={handleKeyDownInternal}
        onPaste={handlePaste}
        className={`${className} [&_b]:font-bold [&_b]:text-black [&_strong]:font-bold [&_strong]:text-black [&_i]:italic [&_em]:italic [&_u]:underline [&_u]:underline-offset-4 [&_u]:decoration-[1.5px]`}
      />
    </div>
  );
};

const countTextVirtualLines = (text: string, charsPerLine: number): number => {
  const raw = stripFormattingMarkers(String(text || ''));
  if (!raw.trim()) return 0;
  const paragraphs = raw.split(/\r?\n/);
  let lines = 0;
  paragraphs.forEach(p => {
    const trimmed = p.trim();
    if (!trimmed) {
      lines += 0.85; // Baris kosong dari tombol Enter
    } else {
      lines += Math.max(1, Math.ceil(trimmed.length / charsPerLine));
    }
  });
  return lines;
};

const computeAutoFitA4Metrics = (
  questions: ExamQuestionItem[],
  forceHalfPage: boolean = false
): AutoFitMetrics => {
  let virtualLines = 0;

  questions.forEach(q => {
    const qText = q.questionText || '';
    const qLines = countTextVirtualLines(qText, 70);
    virtualLines += Math.max(1.15, qLines);
    if (hasQuranBracketText(qText)) {
      virtualLines += 0.35;
    }

    if (q.poetryVerses && q.poetryVerses.length > 0) {
      q.poetryVerses.forEach(v => {
        if ((v.firstHemistich || '').trim() || (v.secondHemistich || '').trim()) {
          virtualLines += 1.25;
        }
      });
    }

    if (q.subPoints && q.subPoints.length > 0) {
      const nonEmptySub = q.subPoints.filter(sp => (sp || '').trim().length > 0);
      const allShort =
        nonEmptySub.every(sp => !sp.includes('\n') && sp.trim().length <= 34) &&
        nonEmptySub.length >= 2;
      if (allShort && (forceHalfPage || questions.length >= 4)) {
        virtualLines += Math.ceil(nonEmptySub.length / 2) * 0.95;
      } else {
        nonEmptySub.forEach(sp => {
          virtualLines += Math.max(1, countTextVirtualLines(sp, 74));
          if (hasQuranBracketText(sp)) {
            virtualLines += 0.25;
          }
        });
      }
    }
  });

  const qCount = questions.length;
  // Soal dianggap muat setengah halaman A4 (2 lembar soal dalam 1 kertas A4) jika <= 9.5 baris virtual & <= 5 soal
  const canFitHalfPage = qCount > 0 && qCount <= 5 && virtualLines <= 9.5;
  const defaultPx = Number((DEFAULT_EXAM_FONT_PT * PT_TO_PX).toFixed(2));

  // Default selalu dimulai dari ukuran font 16pt (standar Traditional Arabic);
  // jika isi soal melebihi 1 halaman, mesin auto-fit (fitSlotToViewport / SinglePageA4PreviewCard)
  // akan mengecilkan ukuran font secara bertahap agar tetap muat rapi dalam 1 halaman A4.
  if (forceHalfPage) {
    return {
      virtualLines,
      canFitHalfPage,
      baseFontSizePt: DEFAULT_EXAM_FONT_PT,
      baseFontSizePx: defaultPx,
      subPointFontSizePx: Number((defaultPx * 0.95).toFixed(2)),
      poetryFontSizePx: Number((defaultPx * 0.96).toFixed(2)),
      lineHeight: 1.38,
      questionGapPx: 6,
      useTwoColumnQuestions: qCount >= 6,
      useInlineSubPoints: true,
      headerCompact: true
    };
  }

  return {
    virtualLines,
    canFitHalfPage,
    baseFontSizePt: DEFAULT_EXAM_FONT_PT,
    baseFontSizePx: defaultPx,
    subPointFontSizePx: Number((defaultPx * 0.95).toFixed(2)),
    poetryFontSizePx: Number((defaultPx * 0.96).toFixed(2)),
    lineHeight: virtualLines <= 16 ? 1.52 : 1.44,
    questionGapPx: virtualLines <= 16 ? 10 : 8,
    useTwoColumnQuestions: virtualLines > 34 && qCount >= 10,
    useInlineSubPoints: virtualLines > 18,
    headerCompact: virtualLines > 22
  };
};

// ============================================================================
// DIRECT 1-PAGE A4 PRINT / PDF WINDOW GENERATOR (SUPPORTS 1-UP & 2-UP HALF-PAGE)
// ============================================================================
export const openSinglePageA4PrintWindow = (
  paper: ExamPaperRecord,
  yearName: string,
  kopUrl: string = EXAM_KOP_IMAGE_URL,
  initialMode: ExamPrintLayoutMode = 'AUTO'
) => {
  const periodInfo = getExamPeriodArabicLabel(paper.period);
  const genderLabel = paper.classGender === 'FEMALE' ? 'بنات' : 'بنين';
  const validQuestions = (paper.questions || []).filter(
    q =>
      (q.questionText && q.questionText.trim().length > 0) ||
      (q.poetryVerses && q.poetryVerses.some(v => v.firstHemistich.trim() || v.secondHemistich.trim())) ||
      (q.subPoints && q.subPoints.some(sp => sp.trim().length > 0))
  );

  const fullMetrics = computeAutoFitA4Metrics(validQuestions, false);
  const halfMetrics = computeAutoFitA4Metrics(validQuestions, true);
  const defaultIsTwoUp =
    initialMode === 'TWO_PER_PAGE' || (initialMode === 'AUTO' && fullMetrics.canFitHalfPage);

  // Gunakan Base64 Data URI resmi Kop Soal agar 100% langsung tampil saat cetak PDF di semua browser & perangkat
  const resolvedKopUrl =
    !kopUrl || kopUrl === DEFAULT_LOGO_URL || kopUrl.includes('kop-soal')
      ? EXAM_KOP_DATA_URI
      : kopUrl.startsWith('data:') || kopUrl.startsWith('http')
      ? kopUrl
      : `${window.location.origin}${kopUrl.startsWith('/') ? '' : '/'}${kopUrl}`;
  const resolvedFallbackKopUrl = `${window.location.origin}${EXAM_KOP_FALLBACK_URL}`;

  const escapeHtml = (str: string) =>
    String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  // Render teks dengan mempertahankan tombol Enter (\n -> <br/>), Bold (<b> / **), Italic (<i> / *), Underline (<u> / __), serta kurung ayat Al-Qur'an ﴿ ... ﴾ dengan Khat Mushaf Uthmani
  const formatQuranAndNewlinesHtml = (rawStr: string) => {
    const normalized = normalizeQuranBrackets(rawStr)
      .replace(/__([^_\r\n]+?)__/g, '<u>$1</u>')
      .replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\r\n]+?)\*(?!\*)/g, '$1<i>$2</i>');
    const withPlaceholders = normalized.replace(
      /<(\/?)(b|strong|i|em|u)\b[^>]*>/gi,
      '\u0001$1$2\u0002'
    );
    const escaped = escapeHtml(withPlaceholders)
      .replace(/\u0001(b|strong)\u0002/gi, '<strong class="fmt-bold">')
      .replace(/\u0001\/(b|strong)\u0002/gi, '</strong>')
      .replace(/\u0001(i|em)\u0002/gi, '<em class="fmt-italic">')
      .replace(/\u0001\/(i|em)\u0002/gi, '</em>')
      .replace(/\u0001u\u0002/gi, '<u class="fmt-underline">')
      .replace(/\u0001\/u\u0002/gi, '</u>');
    const withQuran = escaped.replace(
      /﴿([^﴾]*)﴾/g,
      '<span class="quran-verse" style="font-family:\'UthmanicHafs\',\'KFGQPC Uthmanic Script HAFS\',\'Amiri Quran\',serif !important; font-weight:400 !important;">﴿$1﴾</span>'
    );
    return withQuran.replace(/\r?\n/g, '<br/>');
  };

  const buildQuestionsHtml = (useInlineSubs: boolean) =>
    validQuestions
      .map((q, qIdx) => {
        const ordinal = getQuestionOrdinalTitle(qIdx);
        const mainText = formatQuranAndNewlinesHtml(q.questionText || '');

        const poetryRows = (q.poetryVerses || [])
          .filter(v => (v.firstHemistich || '').trim() || (v.secondHemistich || '').trim())
          .map(
            v => `
            <div class="poetry-row">
              <div class="hemistich hemistich-first">${formatQuranAndNewlinesHtml(v.firstHemistich)}</div>
              <div class="poetry-sep">...</div>
              <div class="hemistich hemistich-second">${formatQuranAndNewlinesHtml(v.secondHemistich)}</div>
            </div>
          `
          )
          .join('');

        const nonEmptySubPoints = (q.subPoints || []).filter(sp => (sp || '').trim().length > 0);
        const isShortSubs =
          nonEmptySubPoints.every(
            sp => !sp.includes('\n') && !hasQuranBracketText(sp) && sp.trim().length <= 36
          ) &&
          nonEmptySubPoints.length >= 2;
        const renderInline = useInlineSubs && isShortSubs;

        const subPointsHtml =
          nonEmptySubPoints.length > 0
            ? `<div class="subpoints-container ${renderInline ? 'subpoints-inline' : 'subpoints-stack'}">
                ${nonEmptySubPoints
                  .map(
                    (sp, sIdx) => `
                    <div class="subpoint-item">
                      <span class="subpoint-prefix">${escapeHtml(getSubPointPrefix(sIdx, q.subPointStyle))}</span>
                      <span class="subpoint-text">${formatQuranAndNewlinesHtml(sp)}</span>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
            : '';

        return `
          <div class="question-block">
            <div class="question-main">
              <span class="question-ordinal">${escapeHtml(ordinal)}:</span>
              <span class="question-text">${mainText}</span>
            </div>
            ${poetryRows ? `<div class="poetry-container">${poetryRows}</div>` : ''}
            ${subPointsHtml}
          </div>
        `;
      })
      .join('');

  const buildSingleExamSheetHtml = (slotIndex: number, isHalfMode: boolean) => {
    const m = isHalfMode ? halfMetrics : fullMetrics;
    return `
      <div class="outer-frame ${isHalfMode ? 'frame-half' : 'frame-full'}">
        <div class="sheet-top-section">
          <div class="header-box">
            <div class="header-top">
              <div class="kop-banner-wrap">
                <img
                  src="${resolvedKopUrl}"
                  alt="جامعة الإمام الشافعي"
                  onerror="if(this.src!=='${escapeHtml(resolvedFallbackKopUrl)}'){this.src='${escapeHtml(resolvedFallbackKopUrl)}';}"
                />
              </div>
              <div class="exam-title-left">
                <div class="exam-badge">${escapeHtml(periodInfo.examTypeLabel)} - ${escapeHtml(periodInfo.semesterLabel)}</div>
                <div class="year-label">العام الدراسي: ${escapeHtml(yearName)}</div>
              </div>
            </div>

            <table class="meta-table">
              <tr>
                <td class="meta-label">اسم المادة:</td>
                <td class="meta-value">${escapeHtml(paper.subjectName)}</td>
                <td class="meta-label">السنة:</td>
                <td class="meta-value">${escapeHtml(paper.className)} (${escapeHtml(genderLabel)})</td>
              </tr>
              <tr>
                <td class="meta-label">مدرس المادة:</td>
                <td class="meta-value">${escapeHtml(paper.lecturerName)}</td>
                <td class="meta-label">اسم الطالب:</td>
                <td class="meta-value student-name-blank">&nbsp;</td>
              </tr>
            </table>
          </div>

          <div class="instruction-bar">
            ${escapeHtml(
              !paper.instructionText || paper.instructionText === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
                ? DEFAULT_EXAM_INSTRUCTION
                : paper.instructionText
            )}
          </div>
        </div>

        <div class="questions-viewport" id="viewportBox_${slotIndex}">
          <div
            class="questions-content"
            id="contentBox_${slotIndex}"
            data-base-font-pt="${m.baseFontSizePt}"
            data-line-height="${m.lineHeight}"
            data-gap="${m.questionGapPx}"
            style="font-size:${m.baseFontSizePt}pt; line-height:${m.lineHeight}; gap:${m.questionGapPx}px; ${
              m.useTwoColumnQuestions
                ? 'display:grid; grid-template-columns:1fr 1fr; column-gap:14px; row-gap:6px;'
                : 'display:flex; flex-direction:column;'
            }"
          >
            ${buildQuestionsHtml(m.useInlineSubPoints)}
          </div>
        </div>

        <div class="footer-blessing">
          وفقكم الله تعالى
        </div>
      </div>
    `;
  };

  const singlePageMarkup = buildSingleExamSheetHtml(1, false);
  const twoPerPageMarkup = `
    ${buildSingleExamSheetHtml(1, true)}
    <div class="cut-line-divider">
      <span>✂ خط القص (ورقتان في صفحة واحدة A4 لتوفير الورق) ✂</span>
    </div>
    ${buildSingleExamSheetHtml(2, true)}
  `;

  const htmlContent = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>أسئلة ${escapeHtml(paper.subjectName)} - ${escapeHtml(periodInfo.shortLabel)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Amiri+Quran&family=Amiri:wght@400;700&family=Scheherazade+New:wght@400;700&display=swap" rel="stylesheet">
  <style>
    @font-face {
      font-family: 'UthmanicHafs';
      src: url('${UTHMANIC_FONT_DATA_URI}') format('woff2');
      font-weight: normal;
      font-style: normal;
    }
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: 210mm;
      height: 297mm;
      background: #ffffff;
      color: #000000;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      overflow: hidden;
    }
    .toolbar-no-print {
      position: fixed;
      top: 10px;
      left: 10px;
      right: 10px;
      z-index: 9999;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      background: rgba(15, 23, 42, 0.92);
      padding: 8px 14px;
      border-radius: 10px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      color: #ffffff;
      box-shadow: 0 8px 20px rgba(0, 0, 0, 0.25);
    }
    .toolbar-group {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .btn-print {
      background: #064E3B;
      color: #fff;
      border: 1px solid #10B981;
      padding: 6px 16px;
      border-radius: 7px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 700;
      font-size: 16px;
      cursor: pointer;
    }
    .btn-mode {
      background: #1e293b;
      color: #e2e8f0;
      border: 1px solid #475569;
      padding: 5px 12px;
      border-radius: 7px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 700;
      font-size: 15px;
      cursor: pointer;
    }
    .btn-mode.active {
      background: #fef3c7;
      color: #78350f;
      border-color: #f59e0b;
    }
    .btn-close {
      background: #334155;
      color: #ffffff;
      border: 1px solid #64748b;
      padding: 5px 12px;
      border-radius: 7px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 700;
      font-size: 15px;
      cursor: pointer;
    }
    @media print {
      .toolbar-no-print {
        display: none !important;
      }
      html, body {
        width: 210mm;
        height: 297mm;
        overflow: hidden !important;
      }
    }
    .a4-page {
      width: 210mm;
      height: 297mm;
      padding: 8mm 10mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      font-family: 'Traditional Arabic', 'Amiri', serif;
    }
    .a4-page.mode-two-up {
      padding: 6mm 9mm;
    }
    .outer-frame {
      width: 100%;
      border: 2px solid #000000;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      position: relative;
      font-family: 'Traditional Arabic', 'Amiri', serif;
    }
    .frame-full {
      height: 100%;
      padding: ${fullMetrics.headerCompact ? '6px 10px' : '10px 14px'};
    }
    .frame-half {
      height: 138.5mm;
      padding: 6px 10px;
    }
    .cut-line-divider {
      height: 7mm;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      color: #475569;
      font-size: 12px;
      font-weight: 700;
    }
    .cut-line-divider::before {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      top: 50%;
      border-top: 1.5px dashed #64748b;
      z-index: 1;
    }
    .cut-line-divider span {
      background: #ffffff;
      padding: 0 10px;
      position: relative;
      z-index: 2;
    }
    .header-box {
      border-bottom: 2px double #000000;
      padding-bottom: 5px;
      margin-bottom: 6px;
      flex-shrink: 0;
    }
    .header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 5px;
    }
    .kop-banner-wrap {
      flex: 1.4;
      display: flex;
      align-items: center;
      justify-content: flex-start;
    }
    .kop-banner-wrap img {
      max-height: 52px;
      width: auto;
      max-width: 100%;
      object-fit: contain;
    }
    .frame-half .kop-banner-wrap img {
      max-height: 38px;
    }
    .exam-title-left {
      flex: 1;
      text-align: left;
      font-family: 'Traditional Arabic', 'Amiri', serif;
    }
    .exam-badge {
      display: inline-block;
      border: 1.5px solid #000000;
      padding: 1px 10px;
      border-radius: 6px;
      font-size: 16px;
      font-weight: 700;
      background: #f8fafc;
      line-height: 1.3;
    }
    .frame-half .exam-badge {
      font-size: 14px;
      padding: 1px 8px;
    }
    .year-label {
      font-size: 14px;
      font-weight: 700;
      color: #000000;
      margin-top: 1px;
    }
    .frame-half .year-label {
      font-size: 12.5px;
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 15.5px;
      line-height: 1.25;
    }
    .frame-half .meta-table {
      font-size: 13.5px;
    }
    .meta-table td {
      border: 1px solid #000000;
      padding: 2px 8px;
    }
    .frame-half .meta-table td {
      padding: 1.5px 6px;
    }
    .meta-label {
      background: #f1f5f9;
      font-weight: 700;
      width: 15%;
      white-space: nowrap;
    }
    .meta-value {
      font-weight: 700;
      width: 35%;
    }
    .student-name-blank {
      min-width: 140px;
    }
    .instruction-bar {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 16px;
      font-weight: 700;
      background: #f8fafc;
      border: 1px solid #94a3b8;
      border-radius: 4px;
      padding: 2px 10px;
      margin-bottom: 6px;
      flex-shrink: 0;
    }
    .frame-half .instruction-bar {
      font-size: 14px;
      padding: 1px 8px;
      margin-bottom: 4px;
    }
    .questions-viewport {
      flex: 1;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
    }
    .questions-content {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      transform-origin: top right;
    }
    .question-block {
      page-break-inside: avoid;
      break-inside: avoid;
      padding-bottom: 1px;
    }
    .question-main {
      font-weight: 400;
      text-align: right;
    }
    .question-ordinal {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 700;
      color: #000000;
      margin-left: 6px;
      text-decoration: underline;
    }
    .question-text {
      font-weight: 400;
      white-space: pre-line;
    }
    .fmt-bold {
      font-weight: 700 !important;
      text-shadow: 0.25px 0 0 currentColor;
    }
    .fmt-italic {
      font-style: italic !important;
    }
    .fmt-underline {
      text-decoration: underline !important;
      text-underline-offset: 3px;
      text-decoration-thickness: 1.5px;
    }
    .quran-verse {
      font-family: 'UthmanicHafs', 'KFGQPC Uthmanic Script HAFS', 'Amiri Quran', 'Scheherazade New', serif !important;
      font-weight: 400 !important;
      font-size: 0.875em;
      line-height: 1.85;
      color: #000000;
      padding: 0 2px;
    }
    .poetry-container {
      margin: 3px auto;
      width: 94%;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .poetry-row {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 12px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 1em;
      font-weight: 400;
      text-align: center;
      background: #fcfdfd;
      padding: 1px 6px;
    }
    .hemistich-first {
      text-align: left;
    }
    .hemistich-second {
      text-align: right;
    }
    .poetry-sep {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 400;
      color: #334155;
      letter-spacing: 2px;
    }
    .subpoints-container {
      margin-top: 2px;
      padding-right: 14px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 1em;
      font-weight: 400;
    }
    .subpoints-stack {
      display: flex;
      flex-direction: column;
      gap: 1.5px;
    }
    .subpoints-inline {
      display: flex;
      flex-wrap: wrap;
      column-gap: 18px;
      row-gap: 2px;
    }
    .subpoint-item {
      display: flex;
      align-items: baseline;
      gap: 5px;
      font-weight: 400;
    }
    .subpoint-prefix {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 400;
      color: #000000;
      flex-shrink: 0;
    }
    .subpoint-text {
      font-weight: 400;
      white-space: pre-line;
    }
    .footer-blessing {
      flex-shrink: 0;
      border-top: 1px solid #94a3b8;
      padding-top: 2px;
      margin-top: 3px;
      text-align: center;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 13.5px;
      font-weight: 700;
      color: #1e293b;
    }
    .frame-half .footer-blessing {
      font-size: 12px;
      padding-top: 1px;
    }
  </style>
</head>
<body>
  <div class="toolbar-no-print">
    <div class="toolbar-group">
      <button class="btn-print" onclick="window.print()">طباعة / حفظ PDF (A4)</button>
      <button id="btnSingleMode" class="btn-mode ${!defaultIsTwoUp ? 'active' : ''}" onclick="setPrintMode(false)">
        ورقة كاملة A4 (نسخة واحدة)
      </button>
      <button id="btnTwoUpMode" class="btn-mode ${defaultIsTwoUp ? 'active' : ''}" onclick="setPrintMode(true)">
        ورقتان في صفحة A4 (توفير الورق - أعلى وأسفل)
      </button>
    </div>
    <button class="btn-close" onclick="window.close()">إغلاق</button>
  </div>

  <div id="a4Container" class="a4-page ${defaultIsTwoUp ? 'mode-two-up' : ''}">
    ${defaultIsTwoUp ? twoPerPageMarkup : singlePageMarkup}
  </div>

  <template id="tplSinglePage">${singlePageMarkup}</template>
  <template id="tplTwoPerPage">${twoPerPageMarkup}</template>

  <script>
    function fitSlotToViewport(slotIndex) {
      var viewport = document.getElementById('viewportBox_' + slotIndex);
      var content = document.getElementById('contentBox_' + slotIndex);
      if (!viewport || !content) return;

      content.style.zoom = '1';
      var currentFontPt = parseFloat(content.getAttribute('data-base-font-pt') || '16');
      var currentLineHeight = parseFloat(content.getAttribute('data-line-height') || '1.5');
      var currentGap = parseFloat(content.getAttribute('data-gap') || '10');
      content.style.fontSize = currentFontPt + 'pt';
      content.style.lineHeight = String(currentLineHeight);
      content.style.gap = currentGap + 'px';

      var safety = 0;
      while (content.scrollHeight > viewport.clientHeight && currentFontPt > 8.5 && safety < 32) {
        currentFontPt = Math.max(8.5, Number((currentFontPt - 0.35).toFixed(2)));
        currentLineHeight = Math.max(1.12, Number((currentLineHeight - 0.025).toFixed(3)));
        currentGap = Math.max(2, Number((currentGap - 0.5).toFixed(2)));
        content.style.fontSize = currentFontPt + 'pt';
        content.style.lineHeight = String(currentLineHeight);
        content.style.gap = currentGap + 'px';
        safety++;
      }

      if (content.scrollHeight > viewport.clientHeight && viewport.clientHeight > 0) {
        var ratio = viewport.clientHeight / content.scrollHeight;
        content.style.zoom = String(Math.max(0.6, ratio));
      }
    }

    function fitAllSlots() {
      fitSlotToViewport(1);
      fitSlotToViewport(2);
    }

    function setPrintMode(isTwoUp) {
      var container = document.getElementById('a4Container');
      var tplSingle = document.getElementById('tplSinglePage');
      var tplTwo = document.getElementById('tplTwoPerPage');
      var btnSingle = document.getElementById('btnSingleMode');
      var btnTwo = document.getElementById('btnTwoUpMode');
      if (!container || !tplSingle || !tplTwo) return;

      if (isTwoUp) {
        container.className = 'a4-page mode-two-up';
        container.innerHTML = tplTwo.innerHTML;
        if (btnTwo) btnTwo.className = 'btn-mode active';
        if (btnSingle) btnSingle.className = 'btn-mode';
      } else {
        container.className = 'a4-page';
        container.innerHTML = tplSingle.innerHTML;
        if (btnSingle) btnSingle.className = 'btn-mode active';
        if (btnTwo) btnTwo.className = 'btn-mode';
      }
      setTimeout(fitAllSlots, 30);
    }

    window.addEventListener('load', function() {
      fitAllSlots();
      setTimeout(fitAllSlots, 250);
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(fitAllSlots);
      }
    });
  </script>
</body>
</html>`;

  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// ============================================================================
// BULK MULTI-PAPER A4 PRINT ENGINE (FOR COMMITTEE REVIEW & SECRET ENVELOPES)
// ============================================================================
export const openBulkA4PrintWindow = (
  papers: ExamPaperRecord[],
  yearName: string,
  batchTitle: string,
  kopUrl: string = EXAM_KOP_IMAGE_URL
) => {
  if (!papers || papers.length === 0) return;

  const resolvedKopUrl =
    !kopUrl || kopUrl === DEFAULT_LOGO_URL || kopUrl.includes('kop-soal')
      ? EXAM_KOP_DATA_URI
      : kopUrl.startsWith('data:') || kopUrl.startsWith('http')
      ? kopUrl
      : `${window.location.origin}${kopUrl.startsWith('/') ? '' : '/'}${kopUrl}`;
  const resolvedFallbackKopUrl = `${window.location.origin}${EXAM_KOP_FALLBACK_URL}`;

  const escapeHtml = (str: string) =>
    String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const formatQuranAndNewlinesHtml = (rawStr: string) => {
    const normalized = normalizeQuranBrackets(rawStr)
      .replace(/__([^_\r\n]+?)__/g, '<u>$1</u>')
      .replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\r\n]+?)\*(?!\*)/g, '$1<i>$2</i>');
    const withPlaceholders = normalized.replace(
      /<(\/?)(b|strong|i|em|u)\b[^>]*>/gi,
      '\u0001$1$2\u0002'
    );
    const escaped = escapeHtml(withPlaceholders)
      .replace(/\u0001(b|strong)\u0002/gi, '<strong class="fmt-bold">')
      .replace(/\u0001\/(b|strong)\u0002/gi, '</strong>')
      .replace(/\u0001(i|em)\u0002/gi, '<em class="fmt-italic">')
      .replace(/\u0001\/(i|em)\u0002/gi, '</em>')
      .replace(/\u0001u\u0002/gi, '<u class="fmt-underline">')
      .replace(/\u0001\/u\u0002/gi, '</u>');
    const withQuran = escaped.replace(
      /﴿([^﴾]*)﴾/g,
      '<span class="quran-verse" style="font-family:\'UthmanicHafs\',\'KFGQPC Uthmanic Script HAFS\',\'Amiri Quran\',serif !important; font-weight:400 !important;">﴿$1﴾</span>'
    );
    return withQuran.replace(/\r?\n/g, '<br/>');
  };

  let globalSlotCounter = 0;

  const buildPaperSlotHtml = (paper: ExamPaperRecord, isHalfMode: boolean) => {
    globalSlotCounter++;
    const slotId = globalSlotCounter;
    const periodInfo = getExamPeriodArabicLabel(paper.period);
    const genderLabel = paper.classGender === 'FEMALE' ? 'بنات' : 'بنين';
    const validQuestions = (paper.questions || []).filter(
      q =>
        (q.questionText && q.questionText.trim().length > 0) ||
        (q.poetryVerses && q.poetryVerses.some(v => v.firstHemistich.trim() || v.secondHemistich.trim())) ||
        (q.subPoints && q.subPoints.some(sp => sp.trim().length > 0))
    );
    const m = computeAutoFitA4Metrics(validQuestions, isHalfMode);

    const questionsHtml = validQuestions
      .map((q, qIdx) => {
        const ordinal = getQuestionOrdinalTitle(qIdx);
        const mainText = formatQuranAndNewlinesHtml(q.questionText || '');
        const poetryRows = (q.poetryVerses || [])
          .filter(v => (v.firstHemistich || '').trim() || (v.secondHemistich || '').trim())
          .map(
            v => `
            <div class="poetry-row">
              <div class="hemistich hemistich-first">${formatQuranAndNewlinesHtml(v.firstHemistich)}</div>
              <div class="poetry-sep">...</div>
              <div class="hemistich hemistich-second">${formatQuranAndNewlinesHtml(v.secondHemistich)}</div>
            </div>
          `
          )
          .join('');

        const nonEmptySubPoints = (q.subPoints || []).filter(sp => (sp || '').trim().length > 0);
        const isShortSubs =
          nonEmptySubPoints.every(
            sp => !sp.includes('\n') && !hasQuranBracketText(sp) && sp.trim().length <= 36
          ) &&
          nonEmptySubPoints.length >= 2;
        const renderInline = m.useInlineSubPoints && isShortSubs;

        const subPointsHtml =
          nonEmptySubPoints.length > 0
            ? `<div class="subpoints-container ${renderInline ? 'subpoints-inline' : 'subpoints-stack'}">
                ${nonEmptySubPoints
                  .map(
                    (sp, sIdx) => `
                    <div class="subpoint-item">
                      <span class="subpoint-prefix">${escapeHtml(getSubPointPrefix(sIdx, q.subPointStyle))}</span>
                      <span class="subpoint-text">${formatQuranAndNewlinesHtml(sp)}</span>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
            : '';

        return `
          <div class="question-block">
            <div class="question-main">
              <span class="question-ordinal">${escapeHtml(ordinal)}:</span>
              <span class="question-text">${mainText}</span>
            </div>
            ${poetryRows ? `<div class="poetry-container">${poetryRows}</div>` : ''}
            ${subPointsHtml}
          </div>
        `;
      })
      .join('');

    return `
      <div class="outer-frame ${isHalfMode ? 'frame-half' : 'frame-full'}" style="${
        !isHalfMode ? `padding: ${m.headerCompact ? '6px 10px' : '10px 14px'};` : ''
      }">
        <div class="sheet-top-section">
          <div class="header-box">
            <div class="header-top">
              <div class="kop-banner-wrap">
                <img
                  src="${resolvedKopUrl}"
                  alt="جامعة الإمام الشافعي"
                  onerror="if(this.src!=='${escapeHtml(resolvedFallbackKopUrl)}'){this.src='${escapeHtml(resolvedFallbackKopUrl)}';}"
                />
              </div>
              <div class="exam-title-left">
                <div class="exam-badge">${escapeHtml(periodInfo.examTypeLabel)} - ${escapeHtml(periodInfo.semesterLabel)}</div>
                <div class="year-label">العام الدراسي: ${escapeHtml(yearName)}</div>
              </div>
            </div>

            <table class="meta-table">
              <tr>
                <td class="meta-label">اسم المادة:</td>
                <td class="meta-value">${escapeHtml(paper.subjectName)}</td>
                <td class="meta-label">السنة:</td>
                <td class="meta-value">${escapeHtml(paper.className)} (${escapeHtml(genderLabel)})</td>
              </tr>
              <tr>
                <td class="meta-label">مدرس المادة:</td>
                <td class="meta-value">${escapeHtml(paper.lecturerName)}</td>
                <td class="meta-label">اسم الطالب:</td>
                <td class="meta-value student-name-blank">&nbsp;</td>
              </tr>
            </table>
          </div>

          <div class="instruction-bar">
            ${escapeHtml(
              !paper.instructionText || paper.instructionText === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
                ? DEFAULT_EXAM_INSTRUCTION
                : paper.instructionText
            )}
          </div>
        </div>

        <div class="questions-viewport" id="viewportBox_${slotId}">
          <div
            class="questions-content"
            id="contentBox_${slotId}"
            data-base-font-pt="${m.baseFontSizePt}"
            data-line-height="${m.lineHeight}"
            data-gap="${m.questionGapPx}"
            style="font-size:${m.baseFontSizePt}pt; line-height:${m.lineHeight}; gap:${m.questionGapPx}px; ${
              m.useTwoColumnQuestions
                ? 'display:grid; grid-template-columns:1fr 1fr; column-gap:14px; row-gap:6px;'
                : 'display:flex; flex-direction:column;'
            }"
          >
            ${questionsHtml}
          </div>
        </div>

        <div class="footer-blessing">
          وفقكم الله تعالى
        </div>
      </div>
    `;
  };

  // Build Single-Page-Per-Paper Markup (Default for Committee Review & Official Master Print)
  const singlePagesHtml = papers
    .map(
      paper => `
      <div class="a4-page">
        ${buildPaperSlotHtml(paper, false)}
      </div>
    `
    )
    .join('');

  // Build Auto (2-up for short papers, 1-up for normal papers) Markup
  const autoPagesHtml = papers
    .map(paper => {
      const validQ = (paper.questions || []).filter(
        q =>
          (q.questionText && q.questionText.trim().length > 0) ||
          (q.poetryVerses && q.poetryVerses.some(v => v.firstHemistich.trim() || v.secondHemistich.trim())) ||
          (q.subPoints && q.subPoints.some(sp => sp.trim().length > 0))
      );
      const fm = computeAutoFitA4Metrics(validQ, false);
      if (fm.canFitHalfPage) {
        return `
          <div class="a4-page mode-two-up">
            ${buildPaperSlotHtml(paper, true)}
            <div class="cut-line-divider">
              <span>✂ خط القص (نسختان في صفحة واحدة A4 لتوفير الورق) ✂</span>
            </div>
            ${buildPaperSlotHtml(paper, true)}
          </div>
        `;
      }
      return `
        <div class="a4-page">
          ${buildPaperSlotHtml(paper, false)}
        </div>
      `;
    })
    .join('');

  const totalSlots = globalSlotCounter;

  const htmlContent = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>طباعة جماعية (${papers.length} مقرر) — ${escapeHtml(batchTitle)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Amiri+Quran&family=Amiri:wght@400;700&family=Scheherazade+New:wght@400;700&display=swap" rel="stylesheet">
  <style>
    @font-face {
      font-family: 'UthmanicHafs';
      src: url('${UTHMANIC_FONT_DATA_URI}') format('woff2');
      font-weight: normal;
      font-style: normal;
    }
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #e2e8f0;
      color: #000000;
      font-family: 'Traditional Arabic', 'Amiri', serif;
    }
    .toolbar-no-print {
      position: sticky;
      top: 0;
      z-index: 9999;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      background: #0f172a;
      padding: 10px 18px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      color: #ffffff;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
    }
    .toolbar-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .batch-title-badge {
      font-size: 16px;
      font-weight: 700;
      color: #a7f3d0;
      margin-left: 8px;
    }
    .btn-print {
      background: #064E3B;
      color: #fff;
      border: 1px solid #10B981;
      padding: 6px 18px;
      border-radius: 7px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 700;
      font-size: 16px;
      cursor: pointer;
    }
    .btn-mode {
      background: #1e293b;
      color: #e2e8f0;
      border: 1px solid #475569;
      padding: 5px 12px;
      border-radius: 7px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 700;
      font-size: 15px;
      cursor: pointer;
    }
    .btn-mode.active {
      background: #fef3c7;
      color: #78350f;
      border-color: #f59e0b;
    }
    .btn-close {
      background: #334155;
      color: #ffffff;
      border: 1px solid #64748b;
      padding: 5px 14px;
      border-radius: 7px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 700;
      font-size: 15px;
      cursor: pointer;
    }
    #bulkPagesWrapper {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      padding: 16px 0 32px 0;
    }
    .a4-page {
      width: 210mm;
      height: 297mm;
      padding: 8mm 10mm;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.15);
      page-break-after: always;
      break-after: page;
    }
    .a4-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .a4-page.mode-two-up {
      padding: 6mm 9mm;
    }
    @media print {
      html, body {
        background: #ffffff !important;
      }
      .toolbar-no-print {
        display: none !important;
      }
      #bulkPagesWrapper {
        display: block !important;
        padding: 0 !important;
        gap: 0 !important;
      }
      .a4-page {
        box-shadow: none !important;
        margin: 0 !important;
      }
    }
    .outer-frame {
      width: 100%;
      border: 2px solid #000000;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      position: relative;
      font-family: 'Traditional Arabic', 'Amiri', serif;
    }
    .frame-full {
      height: 100%;
      padding: 10px 14px;
    }
    .frame-half {
      height: 138.5mm;
      padding: 6px 10px;
    }
    .cut-line-divider {
      height: 7mm;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      color: #475569;
      font-size: 12px;
      font-weight: 700;
    }
    .cut-line-divider::before {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      top: 50%;
      border-top: 1.5px dashed #64748b;
      z-index: 1;
    }
    .cut-line-divider span {
      background: #ffffff;
      padding: 0 10px;
      position: relative;
      z-index: 2;
    }
    .header-box {
      border-bottom: 2px double #000000;
      padding-bottom: 5px;
      margin-bottom: 6px;
      flex-shrink: 0;
    }
    .header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 5px;
    }
    .kop-banner-wrap {
      flex: 1.4;
      display: flex;
      align-items: center;
      justify-content: flex-start;
    }
    .kop-banner-wrap img {
      max-height: 52px;
      width: auto;
      max-width: 100%;
      object-fit: contain;
    }
    .frame-half .kop-banner-wrap img {
      max-height: 38px;
    }
    .exam-title-left {
      flex: 1;
      text-align: left;
      font-family: 'Traditional Arabic', 'Amiri', serif;
    }
    .exam-badge {
      display: inline-block;
      border: 1.5px solid #000000;
      padding: 1px 10px;
      border-radius: 6px;
      font-size: 16px;
      font-weight: 700;
      background: #f8fafc;
      line-height: 1.3;
    }
    .frame-half .exam-badge {
      font-size: 14px;
      padding: 1px 8px;
    }
    .year-label {
      font-size: 14px;
      font-weight: 700;
      color: #000000;
      margin-top: 1px;
    }
    .frame-half .year-label {
      font-size: 12.5px;
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 15.5px;
      line-height: 1.25;
    }
    .frame-half .meta-table {
      font-size: 13.5px;
    }
    .meta-table td {
      border: 1px solid #000000;
      padding: 2px 8px;
    }
    .frame-half .meta-table td {
      padding: 1.5px 6px;
    }
    .meta-label {
      background: #f1f5f9;
      font-weight: 700;
      width: 15%;
      white-space: nowrap;
    }
    .meta-value {
      font-weight: 700;
      width: 35%;
    }
    .student-name-blank {
      min-width: 140px;
    }
    .instruction-bar {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 16px;
      font-weight: 700;
      background: #f8fafc;
      border: 1px solid #94a3b8;
      border-radius: 4px;
      padding: 2px 10px;
      margin-bottom: 6px;
      flex-shrink: 0;
    }
    .frame-half .instruction-bar {
      font-size: 14px;
      padding: 1px 8px;
      margin-bottom: 4px;
    }
    .questions-viewport {
      flex: 1;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
    }
    .questions-content {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      transform-origin: top right;
    }
    .question-block {
      page-break-inside: avoid;
      break-inside: avoid;
      padding-bottom: 1px;
    }
    .question-main {
      font-weight: 400;
      text-align: right;
    }
    .question-ordinal {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 700;
      color: #000000;
      margin-left: 6px;
      text-decoration: underline;
    }
    .question-text {
      font-weight: 400;
      white-space: pre-line;
    }
    .fmt-bold {
      font-weight: 700 !important;
      text-shadow: 0.25px 0 0 currentColor;
    }
    .fmt-italic {
      font-style: italic !important;
    }
    .fmt-underline {
      text-decoration: underline !important;
      text-underline-offset: 3px;
      text-decoration-thickness: 1.5px;
    }
    .quran-verse {
      font-family: 'UthmanicHafs', 'KFGQPC Uthmanic Script HAFS', 'Amiri Quran', 'Scheherazade New', serif !important;
      font-weight: 400 !important;
      font-size: 0.875em;
      line-height: 1.85;
      color: #000000;
      padding: 0 2px;
    }
    .poetry-container {
      margin: 3px auto;
      width: 94%;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .poetry-row {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 12px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 1em;
      font-weight: 400;
      text-align: center;
      background: #fcfdfd;
      padding: 1px 6px;
    }
    .hemistich-first {
      text-align: left;
    }
    .hemistich-second {
      text-align: right;
    }
    .poetry-sep {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 400;
      color: #334155;
      letter-spacing: 2px;
    }
    .subpoints-container {
      margin-top: 2px;
      padding-right: 14px;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 1em;
      font-weight: 400;
    }
    .subpoints-stack {
      display: flex;
      flex-direction: column;
      gap: 1.5px;
    }
    .subpoints-inline {
      display: flex;
      flex-wrap: wrap;
      column-gap: 18px;
      row-gap: 2px;
    }
    .subpoint-item {
      display: flex;
      align-items: baseline;
      gap: 5px;
      font-weight: 400;
    }
    .subpoint-prefix {
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-weight: 400;
      color: #000000;
      flex-shrink: 0;
    }
    .subpoint-text {
      font-weight: 400;
      white-space: pre-line;
    }
    .footer-blessing {
      flex-shrink: 0;
      border-top: 1px solid #94a3b8;
      padding-top: 2px;
      margin-top: 3px;
      text-align: center;
      font-family: 'Traditional Arabic', 'Amiri', serif;
      font-size: 13.5px;
      font-weight: 700;
      color: #1e293b;
    }
    .frame-half .footer-blessing {
      font-size: 12px;
      padding-top: 1px;
    }
  </style>
</head>
<body>
  <div class="toolbar-no-print">
    <div class="toolbar-group">
      <span class="batch-title-badge">طباعة جماعية (${papers.length} مقرر): ${escapeHtml(batchTitle)}</span>
      <button class="btn-print" onclick="window.print()">طباعة الكل / حفظ PDF (${papers.length} ورقة)</button>
      <button id="btnBulkSingle" class="btn-mode active" onclick="setBulkMode(false)">
        ورقة كاملة A4 لكل مقرر (للمراجعة والمظروف)
      </button>
      <button id="btnBulkAuto" class="btn-mode" onclick="setBulkMode(true)">
        توفير الورق (نسختان في A4 للأسئلة القصيرة)
      </button>
    </div>
    <button class="btn-close" onclick="window.close()">إغلاق</button>
  </div>

  <div id="bulkPagesWrapper">
    ${singlePagesHtml}
  </div>

  <template id="tplBulkSingle">${singlePagesHtml}</template>
  <template id="tplBulkAuto">${autoPagesHtml}</template>

  <script>
    var TOTAL_SLOTS = ${totalSlots};
    function fitSlotToViewport(slotIndex) {
      var viewport = document.getElementById('viewportBox_' + slotIndex);
      var content = document.getElementById('contentBox_' + slotIndex);
      if (!viewport || !content) return;

      content.style.zoom = '1';
      var currentFontPt = parseFloat(content.getAttribute('data-base-font-pt') || '16');
      var currentLineHeight = parseFloat(content.getAttribute('data-line-height') || '1.5');
      var currentGap = parseFloat(content.getAttribute('data-gap') || '10');
      content.style.fontSize = currentFontPt + 'pt';
      content.style.lineHeight = String(currentLineHeight);
      content.style.gap = currentGap + 'px';

      var safety = 0;
      while (content.scrollHeight > viewport.clientHeight && currentFontPt > 8.5 && safety < 32) {
        currentFontPt = Math.max(8.5, Number((currentFontPt - 0.35).toFixed(2)));
        currentLineHeight = Math.max(1.12, Number((currentLineHeight - 0.025).toFixed(3)));
        currentGap = Math.max(2, Number((currentGap - 0.5).toFixed(2)));
        content.style.fontSize = currentFontPt + 'pt';
        content.style.lineHeight = String(currentLineHeight);
        content.style.gap = currentGap + 'px';
        safety++;
      }

      if (content.scrollHeight > viewport.clientHeight && viewport.clientHeight > 0) {
        var ratio = viewport.clientHeight / content.scrollHeight;
        content.style.zoom = String(Math.max(0.6, ratio));
      }
    }

    function fitAllBulkSlots() {
      for (var i = 1; i <= TOTAL_SLOTS; i++) {
        fitSlotToViewport(i);
      }
    }

    function setBulkMode(useAutoTwoUp) {
      var wrapper = document.getElementById('bulkPagesWrapper');
      var tplSingle = document.getElementById('tplBulkSingle');
      var tplAuto = document.getElementById('tplBulkAuto');
      var btnSingle = document.getElementById('btnBulkSingle');
      var btnAuto = document.getElementById('btnBulkAuto');
      if (!wrapper || !tplSingle || !tplAuto) return;

      if (useAutoTwoUp) {
        wrapper.innerHTML = tplAuto.innerHTML;
        if (btnAuto) btnAuto.className = 'btn-mode active';
        if (btnSingle) btnSingle.className = 'btn-mode';
      } else {
        wrapper.innerHTML = tplSingle.innerHTML;
        if (btnSingle) btnSingle.className = 'btn-mode active';
        if (btnAuto) btnAuto.className = 'btn-mode';
      }
      setTimeout(fitAllBulkSlots, 40);
    }

    window.addEventListener('load', function() {
      fitAllBulkSlots();
      setTimeout(fitAllBulkSlots, 250);
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(fitAllBulkSlots);
      }
    });
  </script>
</body>
</html>`;

  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// ============================================================================
// HELPER: WHATSAPP REVISION NOTIFICATION BUILDER FOR LECTURER
// ============================================================================
export const buildRevisionWhatsAppUrl = (
  paper: ExamPaperRecord,
  yearName: string,
  revisionNotes: string,
  rawPhone?: string
): string => {
  const periodInfo = getExamPeriodArabicLabel(paper.period);
  const genderLabel = paper.classGender === 'FEMALE' ? 'بنات' : 'بنين';
  const cleanNotes = (revisionNotes || paper.revisionNotes || 'يرجى مراجعة الأسئلة وتعديلها وفق توجيهات رئيس لجنة الاختبارات.').trim();

  const messageLines = [
    `السلام عليكم ورحمة الله وبركاته`,
    `فضيلة الأستاذ / ${paper.lecturerName} حفظه الله،`,
    ``,
    `بخصوص أسئلة *${periodInfo.fullLabel}* (${yearName})`,
    `• *اسم المادة:* ${paper.subjectName}`,
    `• *السنة:* ${paper.className} (${genderLabel})`,
    ``,
    `بعد مراجعة رئيس لجنة الاختبارات، توجد ملاحظات تعديل على الأسئلة:`,
    `${cleanNotes}`,
    ``,
    `تم فتح قفل التعديل في النظام (SIAKAD). نرجو منكم التكرم بإجراء التعديل وإعادة إرسال الأسئلة النهائية. جزاكم الله خيراً.`
  ];

  const encodedText = encodeURIComponent(messageLines.join('\n'));
  let cleanPhone = String(rawPhone || '').replace(/[^0-9]/g, '');
  if (cleanPhone.startsWith('08')) {
    cleanPhone = '62' + cleanPhone.slice(1);
  }
  if (cleanPhone.length >= 9) {
    return `https://wa.me/${cleanPhone}?text=${encodedText}`;
  }
  return `https://wa.me/?text=${encodedText}`;
};

export const buildExamUnlockRequestWhatsAppUrl = (
  paper: ExamPaperRecord,
  yearName: string,
  reason: string,
  lecturerName?: string
): string => {
  const periodInfo = getExamPeriodArabicLabel(paper.period);
  const genderLabel = paper.classGender === 'FEMALE' ? 'بنات' : 'بنين';
  const adminPhone = resolveAdminWhatsAppNumber('EXAM', paper.classGender);
  const cleanReason = (reason || 'تصحيح خطأ في الأسئلة النهائية').trim();

  const messageLines = [
    `السلام عليكم ورحمة الله وبركاته`,
    `إلى المكرم مسؤول لجنة الاختبارات والأسئلة بجامعة الإمام الشافعي،`,
    ``,
    `المحاضر: ${lecturerName || paper.lecturerName}`,
    `أرجو التكرم بالموافقة على فتح قفل تعديل أسئلة الاختبار النهائية:`,
    `• المقرر: ${paper.subjectName}`,
    `• الفصل: ${paper.className} (${genderLabel})`,
    `• فترة الاختبار: ${periodInfo.fullLabel} (${yearName})`,
    `• السبب: ${cleanReason}`,
    ``,
    `وجزاكم الله خيراً.`
  ];

  const encodedText = encodeURIComponent(messageLines.join('\n'));
  return `https://wa.me/${adminPhone}?text=${encodedText}`;
};

// ============================================================================
// INTERACTIVE A4 PREVIEW COMPONENT (INSIDE APP - SUPPORTS 1-UP & 2-UP PREVIEW)
// ============================================================================
interface SinglePageA4PreviewCardProps {
  paper: ExamPaperRecord;
  yearName: string;
  kopUrl?: string;
  layoutMode?: ExamPrintLayoutMode;
}

export const SinglePageA4PreviewCard: React.FC<SinglePageA4PreviewCardProps> = ({
  paper,
  yearName,
  kopUrl = EXAM_KOP_IMAGE_URL,
  layoutMode = 'AUTO'
}) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [fittedLayout, setFittedLayout] = useState<{
    fontPx: number;
    lineHeight: number;
    gapPx: number;
    zoom: number;
  }>({
    fontPx: 16,
    lineHeight: 1.5,
    gapPx: 8,
    zoom: 1
  });

  const periodInfo = getExamPeriodArabicLabel(paper.period);
  const genderLabel = paper.classGender === 'FEMALE' ? 'بنات' : 'بنين';

  const validQuestions = useMemo(
    () =>
      (paper.questions || []).filter(
        q =>
          (q.questionText && q.questionText.trim().length > 0) ||
          (q.poetryVerses && q.poetryVerses.some(v => v.firstHemistich.trim() || v.secondHemistich.trim())) ||
          (q.subPoints && q.subPoints.some(sp => sp.trim().length > 0))
      ),
    [paper.questions]
  );

  const fullMetrics = useMemo(() => computeAutoFitA4Metrics(validQuestions, false), [validQuestions]);
  const isTwoPerPage =
    layoutMode === 'TWO_PER_PAGE' || (layoutMode === 'AUTO' && fullMetrics.canFitHalfPage);
  const metrics = useMemo(
    () => computeAutoFitA4Metrics(validQuestions, isTwoPerPage),
    [validQuestions, isTwoPerPage]
  );

  useEffect(() => {
    const measureAndFit = () => {
      const sheet = sheetRef.current;
      const viewport = viewportRef.current;
      const content = contentRef.current;
      if (!sheet || !viewport || !content) return;

      const availableH = viewport.clientHeight;
      if (availableH <= 40) return;

      const previewRatio = Math.max(0.35, Math.min(1, sheet.clientWidth / A4_WIDTH_PX));
      let currentPt = metrics.baseFontSizePt; // Default selalu mulai dari 16pt
      let currentLineHeight = metrics.lineHeight;
      let currentGap = metrics.questionGapPx;
      let currentZoom = 1;

      const applyInlineMeasure = () => {
        const fontPx = Number((currentPt * PT_TO_PX * previewRatio).toFixed(2));
        const gapPx = Number((currentGap * previewRatio).toFixed(2));
        content.style.zoom = '1';
        content.style.fontSize = `${fontPx}px`;
        content.style.lineHeight = String(currentLineHeight);
        content.style.gap = `${gapPx}px`;
      };

      applyInlineMeasure();

      let safety = 0;
      while (content.scrollHeight > availableH && currentPt > MIN_EXAM_FONT_PT && safety < 32) {
        currentPt = Math.max(MIN_EXAM_FONT_PT, Number((currentPt - 0.35).toFixed(2)));
        currentLineHeight = Math.max(1.12, Number((currentLineHeight - 0.025).toFixed(3)));
        currentGap = Math.max(2, Number((currentGap - 0.5).toFixed(2)));
        applyInlineMeasure();
        safety++;
      }

      if (content.scrollHeight > availableH && content.scrollHeight > 0) {
        currentZoom = Math.max(0.58, Number((availableH / content.scrollHeight).toFixed(3)));
        content.style.zoom = String(currentZoom);
      }

      setFittedLayout({
        fontPx: Number((currentPt * PT_TO_PX * previewRatio).toFixed(2)),
        lineHeight: currentLineHeight,
        gapPx: Number((currentGap * previewRatio).toFixed(2)),
        zoom: currentZoom
      });
    };

    measureAndFit();
    const timer = setTimeout(measureAndFit, 140);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && sheetRef.current) {
      ro = new ResizeObserver(() => measureAndFit());
      ro.observe(sheetRef.current);
    }
    return () => {
      clearTimeout(timer);
      if (ro) ro.disconnect();
    };
  }, [paper, validQuestions, metrics, isTwoPerPage]);

  const renderExamSheetSlot = (isPrimarySlot: boolean) => (
    <div
      className={`w-full ${
        isTwoPerPage ? 'h-[47.5%] p-2 sm:p-2.5' : 'h-full p-2.5 sm:p-4'
      } border-2 border-slate-900 flex flex-col justify-between overflow-hidden`}
      style={{ fontFamily: "'Traditional Arabic', 'Amiri', serif" }}
    >
      {/* Top Header with Official Kop Banner & Blank Student Name Box */}
      <div className="shrink-0">
        <div className="border-b-2 border-slate-900 pb-1.5 mb-1.5">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <div className="flex-1 flex items-center justify-start">
              <img
                src={kopUrl}
                alt="جامعة الإمام الشافعي"
                onError={e => {
                  const target = e.currentTarget;
                  if (!target.src.includes('Stai_imam_syafi_i_cianjur')) {
                    target.src = EXAM_KOP_FALLBACK_URL;
                  }
                }}
                className={`${
                  isTwoPerPage ? 'max-h-7 sm:max-h-8' : 'max-h-9 sm:max-h-11'
                } w-auto object-contain`}
              />
            </div>

            <div className="text-left shrink-0">
              <span
                className={`inline-block border border-slate-900 bg-slate-50 px-2 py-0.5 rounded ${
                  isTwoPerPage ? 'text-[10px] sm:text-xs' : 'text-xs sm:text-sm'
                } font-bold text-slate-900`}
              >
                {periodInfo.examTypeLabel} - {periodInfo.semesterLabel}
              </span>
              <div className="text-[10px] sm:text-xs font-bold text-slate-800 mt-0.5">
                العام الدراسي: {yearName}
              </div>
            </div>
          </div>

          {/* Metadata Grid (With Blank اسم الطالب Box instead of Duration) */}
          <div
            className={`grid grid-cols-2 border border-slate-900 ${
              isTwoPerPage ? 'text-[10px] sm:text-[11px]' : 'text-xs sm:text-[13px]'
            } leading-tight`}
          >
            <div className="flex border-b border-l border-slate-900">
              <span className="bg-slate-100 font-bold px-1.5 py-0.5 border-l border-slate-900 shrink-0">
                اسم المادة:
              </span>
              <span className="font-bold px-1.5 py-0.5 truncate">{paper.subjectName || '—'}</span>
            </div>
            <div className="flex border-b border-slate-900">
              <span className="bg-slate-100 font-bold px-1.5 py-0.5 border-l border-slate-900 shrink-0">
                السنة:
              </span>
              <span className="font-bold px-1.5 py-0.5 truncate">
                {paper.className || '—'} ({genderLabel})
              </span>
            </div>
            <div className="flex border-l border-slate-900">
              <span className="bg-slate-100 font-bold px-1.5 py-0.5 border-l border-slate-900 shrink-0">
                مدرس المادة:
              </span>
              <span className="font-bold px-1.5 py-0.5 truncate">{paper.lecturerName || '—'}</span>
            </div>
            <div className="flex">
              <span className="bg-slate-100 font-bold px-1.5 py-0.5 border-l border-slate-900 shrink-0">
                اسم الطالب:
              </span>
              <span className="font-bold px-1.5 py-0.5 flex-1">&nbsp;</span>
            </div>
          </div>
        </div>

        {/* Instruction Line */}
        <div
          className={`bg-slate-50 border border-slate-400 rounded px-2 py-0.5 ${
            isTwoPerPage ? 'text-[10px] sm:text-xs mb-1' : 'text-xs sm:text-sm mb-1.5'
          } font-bold text-slate-900`}
        >
          {!paper.instructionText || paper.instructionText === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
            ? DEFAULT_EXAM_INSTRUCTION
            : paper.instructionText}
        </div>
      </div>

      {/* Auto-Fit Questions Area */}
      <div ref={isPrimarySlot ? viewportRef : undefined} className="flex-1 overflow-hidden relative">
        {validQuestions.length === 0 ? (
          <div className="h-full flex items-center justify-center text-slate-400 text-xs font-bold">
            سيظهر نموذج الأسئلة هنا تلقائياً بخط Traditional Arabic...
          </div>
        ) : (
          <div
            ref={isPrimarySlot ? contentRef : undefined}
            style={{
              fontSize: `${fittedLayout.fontPx}px`,
              lineHeight: fittedLayout.lineHeight,
              gap: `${fittedLayout.gapPx}px`,
              zoom: fittedLayout.zoom
            }}
            className={
              metrics.useTwoColumnQuestions
                ? 'grid grid-cols-2 gap-x-3'
                : 'flex flex-col'
            }
          >
            {validQuestions.map((q, qIdx) => {
              const nonEmptySubs = (q.subPoints || []).filter(sp => (sp || '').trim().length > 0);
              const isShortSubs =
                nonEmptySubs.every(
                  sp => !sp.includes('\n') && !hasQuranBracketText(sp) && sp.trim().length <= 34
                ) &&
                nonEmptySubs.length >= 2;

              return (
                <div key={q.id || qIdx} className="space-y-0.5">
                  <div className="font-normal text-slate-950 whitespace-pre-line">
                    <span className="font-bold text-black underline ml-1.5">
                      {getQuestionOrdinalTitle(qIdx)}:
                    </span>
                    <span>{renderTextWithQuranFont(q.questionText)}</span>
                  </div>

                  {/* Poetry Verses (الأبيات الشعرية) */}
                  {q.poetryVerses && q.poetryVerses.length > 0 && (
                    <div className="my-0.5 mx-auto w-[95%] space-y-0.5">
                      {q.poetryVerses
                        .filter(v => (v.firstHemistich || '').trim() || (v.secondHemistich || '').trim())
                        .map((v, vIdx) => (
                          <div
                            key={v.id || vIdx}
                            className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center font-normal bg-slate-50/70 px-2 py-0.5 rounded"
                          >
                            <div className="text-left truncate">{renderTextWithQuranFont(v.firstHemistich)}</div>
                            <div className="text-slate-600 font-normal text-xs tracking-widest">...</div>
                            <div className="text-right truncate">{renderTextWithQuranFont(v.secondHemistich)}</div>
                          </div>
                        ))}
                    </div>
                  )}

                  {/* Sub-Points (النقاط الفرعية) */}
                  {nonEmptySubs.length > 0 && (
                    <div
                      className={`pr-3 ${
                        metrics.useInlineSubPoints && isShortSubs
                          ? 'flex flex-wrap gap-x-4 gap-y-0.5'
                          : 'flex flex-col gap-0.5'
                      }`}
                    >
                      {nonEmptySubs.map((sp, sIdx) => (
                        <div key={sIdx} className="flex items-baseline gap-1 font-normal text-slate-900 whitespace-pre-line">
                          <span className="font-normal text-black shrink-0">
                            {getSubPointPrefix(sIdx, q.subPointStyle)}
                          </span>
                          <span>{renderTextWithQuranFont(sp)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Blessing */}
      <div className="shrink-0 border-t border-slate-400 pt-0.5 mt-0.5 text-center text-[10px] sm:text-xs font-bold text-slate-800">
        وفقكم الله تعالى
      </div>
    </div>
  );

  return (
    <div className="w-full flex flex-col items-center">
      {/* A4 Aspect Ratio Sheet (1 : 1.414) */}
      <div
        ref={sheetRef}
        className="w-full max-w-[680px] aspect-[210/297] bg-white text-slate-900 shadow-lg border border-slate-300 p-2.5 sm:p-4 flex flex-col justify-between overflow-hidden select-none"
        dir="rtl"
        style={{ fontFamily: "'Traditional Arabic', 'Amiri', serif" }}
      >
        {isTwoPerPage ? (
          <>
            {renderExamSheetSlot(true)}
            <div className="h-[5%] flex items-center justify-center relative">
              <div className="w-full border-t border-dashed border-slate-400" />
              <span className="absolute bg-white px-2 text-[10px] font-bold text-slate-500">
                ✂ خط القص (ورقتان في صفحة واحدة A4 لتوفير الورق) ✂
              </span>
            </div>
            {renderExamSheetSlot(false)}
          </>
        ) : (
          renderExamSheetSlot(true)
        )}
      </div>
    </div>
  );
};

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
  onSubmitFinal: (updated: ExamPaperRecord) => Promise<void>;
  onApproveDirectly?: (updated: ExamPaperRecord) => Promise<void>;
  onRequestRevision?: (paper: ExamPaperRecord) => void;
  onRequestEditUnlock?: (paper: ExamPaperRecord, reason: string) => Promise<void>;
  onApproveEditUnlock?: (paper: ExamPaperRecord) => Promise<void>;
  onRejectEditUnlock?: (paper: ExamPaperRecord) => Promise<void>;
  onBack?: () => void;
}

export const ExamPaperEditorForm: React.FC<ExamPaperEditorFormProps> = ({
  paper,
  yearName,
  isLocked,
  isAdminMode = false,
  subjectSelector,
  periodSelector,
  onSaveDraft,
  onSubmitFinal,
  onApproveDirectly,
  onRequestRevision,
  onRequestEditUnlock,
  onApproveEditUnlock,
  onRejectEditUnlock,
  onBack
}) => {
  const [instructionText, setInstructionText] = useState<string>(
    !paper.instructionText || paper.instructionText === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
      ? DEFAULT_EXAM_INSTRUCTION
      : paper.instructionText
  );
  const [durationText, setDurationText] = useState<string>(
    paper.durationText || DEFAULT_EXAM_DURATION
  );
  const [questions, setQuestions] = useState<ExamQuestionItem[]>(() =>
    paper.questions && paper.questions.length > 0
      ? paper.questions
      : [
          {
            id: `Q_${Date.now()}_1`,
            questionText: '',
            poetryVerses: [],
            subPoints: [],
            subPointStyle: 'ABJAD'
          }
        ]
  );
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [showPaperSettings, setShowPaperSettings] = useState<boolean>(false);
  const [showWordMenu, setShowWordMenu] = useState<boolean>(false);
  const [printLayoutMode, setPrintLayoutMode] = useState<ExamPrintLayoutMode>('AUTO');
  const [showUnlockModal, setShowUnlockModal] = useState<boolean>(false);
  const [unlockReasonInput, setUnlockReasonInput] = useState<string>('');
  const [submittingUnlock, setSubmittingUnlock] = useState<boolean>(false);
  const [unlockWaClicked, setUnlockWaClicked] = useState<boolean>(false);
  const wordFileInputRef = useRef<HTMLInputElement>(null);
  const wordMenuRef = useRef<HTMLDivElement>(null);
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
    };
    if (showWordMenu) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showWordMenu]);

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
      showSuccess(
        `تم استيراد (${parsed.questions.length}) أسئلة من ملف Word بنجاح، وتم حذف ملاحظات وإرشادات القالب تلقائياً.`
      );
    } catch (err) {
      showError('تعذر قراءة ملف Word. يرجى التأكد من أن الملف بصيغة (.docx).');
    }
  };

  useEffect(() => {
    setInstructionText(
      !paper.instructionText || paper.instructionText === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
        ? DEFAULT_EXAM_INSTRUCTION
        : paper.instructionText
    );
    setDurationText(paper.durationText || DEFAULT_EXAM_DURATION);
    setQuestions(
      paper.questions && paper.questions.length > 0
        ? paper.questions
        : [
            {
              id: `Q_${Date.now()}_1`,
              questionText: '',
              poetryVerses: [],
              subPoints: [],
              subPointStyle: 'ABJAD'
            }
          ]
    );
  }, [paper.id, paper.updatedAt]);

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
    setQuestions(prev => [
      ...prev,
      {
        id: `Q_${Date.now()}_${prev.length + 1}`,
        questionText: '',
        poetryVerses: [],
        subPoints: [],
        subPointStyle: 'ABJAD'
      }
    ]);
  };

  const removeQuestion = (qIndex: number) => {
    if (isLocked) return;
    if (questions.length <= 1) {
      setQuestions([
        {
          id: `Q_${Date.now()}_1`,
          questionText: '',
          poetryVerses: [],
          subPoints: [],
          subPointStyle: 'ABJAD'
        }
      ]);
      return;
    }
    setQuestions(prev => prev.filter((_, idx) => idx !== qIndex));
  };

  const updateQuestionText = (qIndex: number, text: string) => {
    if (isLocked) return;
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
    setQuestions(prev =>
      prev.map((q, idx) => (idx === qIndex ? { ...q, subPointStyle: style } : q))
    );
  };

  const validateHasQuestions = (): ExamQuestionItem[] | null => {
    const cleaned = questions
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

    if (cleaned.length === 0) {
      showError('يرجى كتابة سؤال واحد على الأقل قبل الحفظ.');
      return null;
    }
    return cleaned;
  };

  const handleSaveDraftClick = async () => {
    const cleaned = validateHasQuestions();
    if (!cleaned) return;
    setIsSaving(true);
    try {
      await onSaveDraft({
        ...paper,
        instructionText: instructionText.trim() || DEFAULT_EXAM_INSTRUCTION,
        durationText: durationText.trim() || DEFAULT_EXAM_DURATION,
        questions: cleaned,
        status: isAdminMode ? paper.status : 'DRAFT'
      });
    } finally {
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

    setIsSaving(true);
    try {
      await onSubmitFinal({
        ...paper,
        instructionText: instructionText.trim() || DEFAULT_EXAM_INSTRUCTION,
        durationText: durationText.trim() || DEFAULT_EXAM_DURATION,
        questions: cleaned,
        status: 'SUBMITTED'
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleApproveDirectClick = async () => {
    if (!onApproveDirectly) return;
    const cleaned = validateHasQuestions();
    if (!cleaned) return;

    setIsSaving(true);
    try {
      await onApproveDirectly({
        ...paper,
        instructionText: instructionText.trim() || DEFAULT_EXAM_INSTRUCTION,
        durationText: durationText.trim() || DEFAULT_EXAM_DURATION,
        questions: cleaned,
        status: 'APPROVED'
      });
    } finally {
      setIsSaving(false);
    }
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
                      title="طلب تعديل من المحاضر مع إرسال ملاحظات المراجعة"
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

            {/* Row 2 (Export & Tools Row): "Word" Dropdown, "طباعة", and Settings Icon Button */}
            <div className="flex items-center gap-2 w-full sm:w-auto">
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
                onChange={e => setInstructionText(e.target.value)}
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
      </div>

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
              <span>طلب فتح قفل التعديل من المحاضر ({paper.editRequestBy || paper.lecturerName})</span>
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
                        title="إدراج قوسي آية قرآنية بخط المصحف العثماني ﴿ ... ﴾"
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
                              title="إدراج آية قرآنية بخط المصحف العثماني ﴿ ... ﴾ في هذا الفرع"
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
      updatedAt: new Date().toISOString()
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
    await saveExamPaper({ ...updated, status: 'DRAFT' });
    showSuccess('تم حفظ مسودة الأسئلة بنجاح (يمكنك تعديلها في أي وقت قبل الإرسال النهائي).');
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
        onSubmitFinal={handleLecturerSubmitFinal}
        onRequestEditUnlock={handleLecturerRequestEditUnlock}
      />
    </div>
  );
};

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
  const cleanUserId = String(user.id || '').trim().toLowerCase();
  const cleanUserName = String(user.name || '').trim().toLowerCase();
  const isExamAdminAccount =
    user.role === Role.ADMIN_SOAL ||
    user.role === Role.ADMIN_SOAL_PUTRI ||
    cleanUserId.includes('adminsoal') ||
    cleanUserId.includes('admin_soal');
  const isExamPutriAdmin =
    user.role === Role.ADMIN_SOAL_PUTRI ||
    (isExamAdminAccount &&
      (normalizeGender(user.gender) === 'FEMALE' ||
        cleanUserId.includes('putri') ||
        cleanUserId.includes('banat') ||
        cleanUserName.includes('putri') ||
        cleanUserName.includes('banat') ||
        cleanUserName.includes('بنات')));
  const isExamPutraAdmin = isExamAdminAccount && !isExamPutriAdmin;
  const isPutriAdmin = user.role === Role.ADMIN_PUTRI || isExamPutriAdmin;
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
        const lecturer = lecturerMap.get(sub.lecturerId);
        const paper = getExamPaperForSubject(selectedYearId, sub.id, selectedPeriod);
        const hasQuestions = Boolean(paper && paper.questions.length > 0);
        const effectiveStatus: 'EMPTY' | ExamPaperStatus = !hasQuestions
          ? 'EMPTY'
          : paper!.status;

        return {
          subject: sub,
          className: cls ? cls.name : sub.className,
          gender,
          lecturerName: lecturer ? lecturer.name : sub.lecturerId,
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
          const matchLec = row.lecturerName.toLowerCase().includes(q);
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
          items.push({
            subject: sub,
            className: cls ? cls.name : sub.className,
            gender,
            lecturerName: lecturer ? lecturer.name : p.lecturerName || sub.lecturerId,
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
      const p = getExamPaperForSubject(selectedYearId, sub.id, selectedPeriod);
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

      const p = getExamPaperForSubject(selectedYearId, sub.id, selectedPeriod);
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
        ? 'تم فتح صلاحية إدخال الأسئلة للمحاضرين.'
        : 'تم إغلاق صلاحية إدخال الأسئلة للمحاضرين.'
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
          (r.effectiveStatus === 'SUBMITTED' ||
            r.effectiveStatus === 'RESUBMITTED' ||
            r.effectiveStatus === 'DRAFT')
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
    showSuccess('تم فتح قفل التعديل للمحاضر وحفظ ملاحظات المراجعة في النظام.');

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
      lecturerId: row.subject.lecturerId,
      lecturerName: row.lecturerName,
      period: selectedPeriod,
      semester,
      isRemidi,
      status: 'DRAFT',
      instructionText: examSettings.defaultInstructionText || DEFAULT_EXAM_INSTRUCTION,
      durationText: examSettings.defaultDurationText || DEFAULT_EXAM_DURATION,
      questions: [],
      updatedAt: new Date().toISOString()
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
        lecturerId: targetRow.subject.lecturerId,
        lecturerName: targetRow.lecturerName,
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
      const params = new URLSearchParams({
        action: 'GENERATE_EXAM_PDF',
        paperId: paper.id,
        templateId: docId
      });
      const res = await fetch(`${API_URL}?${params.toString()}`, { redirect: 'follow' });
      const json = await res.json();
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
      await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'SYNC_EXAM_SHEETS',
          payload: {
            yearId: selectedYearId,
            yearName,
            period: selectedPeriod
          }
        })
      });
      showSuccess('تم تحديث شيت قاعدة الأسئلة وشيت المعاينة التفاعلي في Google Spreadsheet بنجاح.');
    } catch (e) {
      showError('تعذر الاتصال بخادم Google Apps Script، يرجى المحاولة مرة أخرى.');
    }
  };

  const handleApproveUnlockRequest = async (paper: ExamPaperRecord) => {
    const ok = await confirmAction(
      'الموافقة على فتح قفل التعديل',
      `هل تريد الموافقة على فتح قفل التعديل لأسئلة مقرر (${paper.subjectName} — ${paper.className}) ليتمكن المحاضر من تعديلها وإعادة إرسالها؟`,
      'نعم، فتح التعديل'
    );
    if (!ok) return;
    try {
      const updated = await approveExamPaperEditUnlock(paper.id);
      if (updated && editingPaper && editingPaper.id === paper.id) {
        setEditingPaper(updated);
      }
      showSuccess('تمت الموافقة وفتح قفل التعديل للمحاضر بنجاح.');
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

  return (
    <div className="space-y-4 sm:space-y-5 font-tajawal" dir="rtl">
      {editingPaper ? (
        <ExamPaperEditorForm
          paper={editingPaper}
          yearName={yearName}
          isLocked={false}
          isAdminMode={true}
          onBack={() => setEditingPaper(null)}
          onRequestRevision={paperToRevise => handleOpenRevisionModal(paperToRevise)}
          onApproveEditUnlock={handleApproveUnlockRequest}
          onRejectEditUnlock={handleRejectUnlockRequest}
          onSaveDraft={async updated => {
            await saveExamPaper(updated);
            setEditingPaper(null);
            showSuccess('تم حفظ التعديلات على الأسئلة بنجاح.');
          }}
          onSubmitFinal={async updated => {
            await saveExamPaper({ ...updated, status: 'SUBMITTED' });
            setEditingPaper(null);
            showSuccess('تم حفظ الأسئلة بنجاح.');
          }}
          onApproveDirectly={async updated => {
            await saveExamPaper({ ...updated, status: 'APPROVED' });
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
                <span>طلبات فتح قفل تعديل الأسئلة من المحاضرين (بانتظار الموافقة)</span>
              </div>
              <p className="text-[11px] sm:text-xs font-bold text-amber-800 mt-0.5">
                بعد الموافقة يتم فتح التعديل للمحاضر مؤقتاً حتى يقوم بإعادة الإرسال النهائي.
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
                    المحاضر: <span className="text-slate-800">{req.lecturerName}</span>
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
              إشعار تعديل الأسئلة: قام المحاضرون بتعديل وإعادة إرسال ({stats.resubmitted}) مقرر بعد المراجعة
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
            طباعة الأسئلة للمراجعة مع رئيس اللجنة، إرسال ملاحظات التعديل للمحاضر، والطباعة النهائية للمظاريف السرية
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
                    صلاحية إدخال المحاضر:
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
          <div className="text-[11px] font-bold text-amber-700">مطلوب تعديل (لدى المحاضر)</div>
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
          <div className="text-[11px] font-bold text-slate-500">لم يتم الإدخال بعد</div>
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
            placeholder="بحث باسم المقرر، المحاضر، أو الفصل..."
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
                            <span className="font-extrabold">طلب فتح التعديل من المحاضر: </span>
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
                        {row.lecturerName}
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
                                  : 'مسودة لدى المحاضر'}
                              </span>
                            </span>
                          )}
                          {row.effectiveStatus === 'EMPTY' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold">
                              <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                              <span>لم يتم الإدخال</span>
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
                                    title="الموافقة على طلب المحاضر وفتح قفل التعديل"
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
                              {row.effectiveStatus !== 'APPROVED' ? (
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
                                title="إرسال ملاحظات المراجعة وفتح القفل للمحاضر"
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
                                  title="إرسال ملاحظات المراجعة إلى واتساب المحاضر مباشرة"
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
                        {row.lecturerName}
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
                            {row.paper?.editRequestStatus === 'APPROVED' ? 'مفتوح للتعديل' : 'مسودة'}
                          </span>
                        )}
                        {row.effectiveStatus === 'EMPTY' && (
                          <span className="px-2.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold">
                            لم يدخل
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
                      {row.effectiveStatus !== 'APPROVED' ? (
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
                  تفاصيل التعديلات المطلوبة من المحاضر:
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
                  رقم واتساب المحاضر <span className="font-bold text-slate-400">(اختياري — يُحفظ تلقائياً)</span>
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
