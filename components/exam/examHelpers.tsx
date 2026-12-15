import React, { useEffect, useRef } from 'react';
import { ExamPeriodType, ExamQuestionItem } from '../../types';
import { normalizeQuranBrackets } from '../../utils/examWordHelper';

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

export const EXAM_PERIOD_OPTIONS: Array<{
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

export const EXAM_KOP_IMAGE_URL = './kop-soal.png';
export const EXAM_KOP_FALLBACK_URL = '/kop-soal.png';

// ============================================================================
// AUTO-FIT 1-PAGE A4 & HALF-PAGE (2-IN-1) SCALING ENGINE
// ============================================================================
export const DEFAULT_EXAM_FONT_PT = 16;
export const MIN_EXAM_FONT_PT = 8.5;
export const PT_TO_PX = 96 / 72;
export const A4_WIDTH_PX = 793.7;

export interface AutoFitMetrics {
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

export const QURAN_CARET_SENTINEL = '\uE001';

// Render HTML WYSIWYG (termasuk <span class="font-quran"> untuk ﴿...﴾) lalu tempatkan kursor tepat pada posisi sentinel
export const renderRichHtmlAndRestoreCaret = (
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

export const stripFormattingMarkers = (text: string): string =>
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

export const detectFormatsAtSelectionInElement = (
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

export const RichExamTextInput: React.FC<RichExamTextInputProps> = ({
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
        const normalizedSerialized = serializeRichEditorDom(el);
        if (normalizedSerialized !== currentSerialized) {
          lastEmittedValueRef.current = normalizedSerialized;
          onChange(normalizedSerialized);
        }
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

export const computeAutoFitA4Metrics = (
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

