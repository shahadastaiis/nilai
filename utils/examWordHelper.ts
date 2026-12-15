import { ExamPaperRecord, ExamQuestionItem, ExamPoetryVerse } from '../types';
import { DEFAULT_EXAM_INSTRUCTION, getExamPeriodArabicLabel } from '../services/dataService';

const loadJSZip = async () => {
  const mod = await import('jszip');
  return (mod.default || mod) as typeof import('jszip');
};

// ============================================================================
// 1. GENERATOR TEMPLATE WORD (.DOCX) RESMI (100% ARABIC, RINGKAS, NATIVE RTL)
// ============================================================================

const escapeXml = (unsafe: string): string =>
  String(unsafe || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

interface WordParagraphOptions {
  text: string;
  bold?: boolean;
  color?: string; // hex without #, e.g. '064E3B'
  sizeHalfPt?: number; // e.g. 32 = 16pt
  shadingFill?: string; // hex without #, e.g. 'FEF3C7'
  align?: 'right' | 'center';
  spaceAfter?: number;
  spaceBefore?: number;
  borderBottom?: boolean;
  skipQuranNormalize?: boolean;
}

const buildWordParagraphXml = (opts: WordParagraphOptions): string => {
  const size = opts.sizeHalfPt || 32; // default 16pt Traditional Arabic
  const color = opts.color || '000000';
  const spaceAfter = opts.spaceAfter ?? 80;
  const spaceBefore = opts.spaceBefore ?? 0;

  // PENTING (Spesifikasi Resmi OpenXML / MS Word untuk RTL <w:bidi/>):
  // Saat <w:bidi/> aktif pada paragraf (<w:pPr>), MS Word secara otomatis meratakan paragraf ke KANAN (awal baris RTL).
  // Jika diberi <w:jc w:val="right"/> di dalam paragraf <w:bidi/>, MS Word justru membaliknya ke KIRI!
  // Oleh karena itu, JANGAN pasang <w:jc w:val="right"/> pada paragraf <w:bidi/>; cukup pasang <w:jc w:val="center"/> jika ingin rata tengah.
  const jcXml = opts.align === 'center' ? '<w:jc w:val="center"/>' : '';

  // Pisahkan teks biasa (Traditional Arabic) dan teks الآيات القرآنية ﴿ ... ﴾ (KFGQPC Uthmanic Script HAFS)
  // sekaligus mendukung format inline Bold (**...**), Italic (*...*), dan Underline (__...__)
  const rawText = String(opts.text || '');
  const preparedText = opts.skipQuranNormalize ? rawText : normalizeQuranBrackets(rawText);
  const parts = preparedText.split(/(﴿[^﴾]*﴾)/g);

  const buildFormattedRunsForSegment = (segmentText: string, isQuran: boolean): string => {
    const canonical = segmentText
      .replace(/<\/?(?:b|strong)>/gi, '**')
      .replace(/<\/?u>/gi, '__')
      .replace(/<\/?(?:i|em)>/gi, '*');

    const fontName = isQuran ? 'KFGQPC Uthmanic Script HAFS' : 'Traditional Arabic';
    const runColor = isQuran ? '064E3B' : color;
    const runSize = isQuran ? Math.round(size * 0.875) : size;

    const tokens = canonical.split(/(\*\*[^*]+?\*\*|__[^_\r\n]+?__|\*[^*\r\n]+?\*)/g);
    return tokens
      .filter(t => t.length > 0)
      .map(token => {
        let cleanText = token;
        let isBold = Boolean(opts.bold && !isQuran);
        let isItalic = false;
        let isUnderline = false;

        // Kupas lapisan marker jika ada kombinasi (misal **__كلمة__**)
        let changed = true;
        while (changed) {
          changed = false;
          if (cleanText.startsWith('**') && cleanText.endsWith('**') && cleanText.length > 4) {
            isBold = true;
            cleanText = cleanText.slice(2, -2);
            changed = true;
          }
          if (cleanText.startsWith('__') && cleanText.endsWith('__') && cleanText.length > 4) {
            isUnderline = true;
            cleanText = cleanText.slice(2, -2);
            changed = true;
          }
          if (cleanText.startsWith('*') && cleanText.endsWith('*') && cleanText.length > 2) {
            isItalic = true;
            cleanText = cleanText.slice(1, -1);
            changed = true;
          }
        }

        return `
      <w:r>
        <w:rPr>
          <w:rFonts w:ascii="${fontName}" w:hAnsi="${fontName}" w:cs="${fontName}"/>
          <w:sz w:val="${runSize}"/>
          <w:szCs w:val="${runSize}"/>
          ${isBold ? '<w:b/><w:bCs/>' : ''}
          ${isItalic ? '<w:i/><w:iCs/>' : ''}
          ${isUnderline ? '<w:u w:val="single"/>' : ''}
          <w:color w:val="${runColor}"/>
          <w:rtl/>
          <w:cs/>
          <w:lang w:val="ar-SA" w:bidi="ar-SA"/>
        </w:rPr>
        <w:t xml:space="preserve">${escapeXml(cleanText)}</w:t>
      </w:r>`;
      })
      .join('');
  };

  const runsXml = parts
    .filter(p => p.length > 0)
    .map(part => {
      const isQuran = part.startsWith('﴿') && part.endsWith('﴾');
      return buildFormattedRunsForSegment(part, isQuran);
    })
    .join('');

  return `
    <w:p>
      <w:pPr>
        <w:pStyle w:val="Normal"/>
        <w:bidi/>
        <w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}"/>
        ${jcXml}
        ${opts.shadingFill ? `<w:shd w:val="clear" w:color="auto" w:fill="${opts.shadingFill}"/>` : ''}
        ${
          opts.borderBottom
            ? `<w:pBdr><w:bottom w:val="single" w:sz="12" w:space="6" w:color="064E3B"/></w:pBdr>`
            : ''
        }
        <w:rPr>
          <w:rFonts w:ascii="Traditional Arabic" w:hAnsi="Traditional Arabic" w:cs="Traditional Arabic"/>
          <w:sz w:val="${size}"/>
          <w:szCs w:val="${size}"/>
          ${opts.bold ? '<w:b/><w:bCs/>' : ''}
          <w:color w:val="${color}"/>
          <w:rtl/>
          <w:cs/>
          <w:lang w:val="ar-SA" w:bidi="ar-SA"/>
        </w:rPr>
      </w:pPr>
      ${runsXml}
    </w:p>
  `;
};

export const buildExamWordDocumentXml = (
  paper: ExamPaperRecord,
  yearName: string
): string => {
  const periodInfo = getExamPeriodArabicLabel(paper.period);
  const genderLabel = paper.classGender === 'FEMALE' ? 'بنات' : 'بنين';

  const paragraphs: string[] = [];

  // --- ضوابط وإرشادات مختصرة باللغة العربية فقط (تُحذف تلقائياً عند رفع الملف للنظام) ---
  paragraphs.push(
    buildWordParagraphXml({
      text: '[بداية_الإرشادات_التلقائية]',
      bold: true,
      color: '92400E',
      sizeHalfPt: 20,
      shadingFill: 'FEF3C7',
      spaceAfter: 20
    }),
    buildWordParagraphXml({
      text: `📋 قالب إعداد الأسئلة: ${paper.subjectName || ''} — ${paper.className || ''} (${genderLabel}) — ${periodInfo.shortLabel} (${yearName})`,
      bold: true,
      color: '064E3B',
      sizeHalfPt: 30,
      shadingFill: 'FEF3C7',
      spaceAfter: 40
    }),
    buildWordParagraphXml({
      text: '📌 ضوابط مختصرة لكتابة الأسئلة (هذا المربع الإرشادي يُحذف تلقائياً عند رفع الملف للنظام):',
      bold: true,
      color: '92400E',
      sizeHalfPt: 28,
      shadingFill: 'FEF3C7',
      spaceAfter: 40
    }),
    buildWordParagraphXml({
      text: '١- بداية السؤال: ابدأ كل سؤال رئيسي بـ (س1: ، س2: ، س3:) أو (السؤال الأول: ، السؤال الثاني:)، وسيُطبع تلقائياً (السؤال الأول: ...).',
      bold: false,
      color: '78350F',
      sizeHalfPt: 27,
      shadingFill: 'FFFBEB',
      spaceAfter: 30
    }),
    buildWordParagraphXml({
      text: '٢- الآيات القرآنية: ضع الآية بين قوسين مزدوجين (( ... )) فقط لتُطبع تلقائياً بخط المصحف العثماني، مثال: (( قُلْ هُوَ اللَّهُ أَحَدٌ )).',
      bold: true,
      color: '064E3B',
      sizeHalfPt: 27,
      shadingFill: 'ECFDF5',
      spaceAfter: 30,
      skipQuranNormalize: true
    }),
    buildWordParagraphXml({
      text: '٣- الأبيات الشعرية: اكتب الشطر الأول ثم ثلاث نقاط (...) ثم الشطر الثاني في سطر واحد (مثال: صدر البيت ... عجز البيت).',
      bold: false,
      color: '78350F',
      sizeHalfPt: 27,
      shadingFill: 'FFFBEB',
      spaceAfter: 30
    }),
    buildWordParagraphXml({
      text: '٤- الفروع والجزئيات: تحت السؤال، ابدأ كل نقطة فرعية في سطر مستقل بـ (1. ، 2. ، 3.) أو (أ. ، ب. ، ج.).',
      bold: false,
      color: '78350F',
      sizeHalfPt: 27,
      shadingFill: 'FFFBEB',
      spaceAfter: 30
    }),
    buildWordParagraphXml({
      text: '٥- تنبيه هام: يرجى عدم إدراج جداول (Tables) داخل الملف حتى للأبيات الشعرية أو الفروع؛ لأن النظام ينسقها في الورقة تلقائياً.',
      bold: true,
      color: '991B1B',
      sizeHalfPt: 27,
      shadingFill: 'FEF2F2',
      spaceAfter: 30
    }),
    buildWordParagraphXml({
      text: '[نهاية_الإرشادات_التلقائية]',
      bold: true,
      color: '92400E',
      sizeHalfPt: 20,
      shadingFill: 'FEF3C7',
      borderBottom: true,
      spaceAfter: 180
    })
  );

  // --- قسم كتابة الأسئلة (يبدأ من هنا) ---
  const effectiveInstruction =
    !paper.instructionText || paper.instructionText === 'أجب عن الأسئلة الآتية مستعيناً بالله تعالى:'
      ? DEFAULT_EXAM_INSTRUCTION
      : paper.instructionText;
  paragraphs.push(
    buildWordParagraphXml({
      text: `نص التوجيه: ${effectiveInstruction}`,
      bold: true,
      color: '064E3B',
      sizeHalfPt: 32,
      spaceAfter: 160
    })
  );

  const existingQuestions = (paper.questions || []).filter(
    q =>
      (q.questionText && q.questionText.trim()) ||
      (q.poetryVerses && q.poetryVerses.some(v => v.firstHemistich.trim() || v.secondHemistich.trim())) ||
      (q.subPoints && q.subPoints.some(sp => sp.trim()))
  );

  if (existingQuestions.length > 0) {
    existingQuestions.forEach((q, idx) => {
      const qLines = (q.questionText || '').split(/\r?\n/);
      qLines.forEach((line, lineIdx) => {
        if (lineIdx === 0) {
          paragraphs.push(
            buildWordParagraphXml({
              text: `**س${idx + 1}:** ${line}`,
              bold: false,
              sizeHalfPt: 32,
              spaceBefore: 100,
              spaceAfter: 60
            })
          );
        } else {
          paragraphs.push(
            buildWordParagraphXml({
              text: line,
              bold: false,
              sizeHalfPt: 32,
              spaceAfter: 50
            })
          );
        }
      });

      (q.poetryVerses || []).forEach(v => {
        if (v.firstHemistich.trim() || v.secondHemistich.trim()) {
          paragraphs.push(
            buildWordParagraphXml({
              text: `${v.firstHemistich.trim()} ... ${v.secondHemistich.trim()}`,
              bold: false,
              align: 'center',
              color: '064E3B',
              sizeHalfPt: 32,
              spaceAfter: 60
            })
          );
        }
      });

      const abjad = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي'];
      (q.subPoints || []).forEach((sp, sIdx) => {
        if (sp.trim()) {
          const prefix =
            q.subPointStyle === 'NUMERIC' ? `${sIdx + 1}.` : `${abjad[sIdx] || sIdx + 1}.`;
          const spLines = sp.trim().split(/\r?\n/);
          spLines.forEach((spLine, lineIdx) => {
            paragraphs.push(
              buildWordParagraphXml({
                text: lineIdx === 0 ? `${prefix} ${spLine}` : spLine,
                bold: false,
                sizeHalfPt: 32,
                spaceAfter: lineIdx === spLines.length - 1 ? 50 : 30
              })
            );
          });
        }
      });
    });
  } else {
    // نماذج تطبيقية جاهزة للتعديل المباشر
    paragraphs.push(
      buildWordParagraphXml({
        text: '**س1:** قال الله تعالى: (( إِنَّا أَنزَلْنَاهُ قُرْآنًا عَرَبِيًّا لَّعَلَّكُمْ تَعْقِلُونَ ))، أجب عما يأتي:',
        bold: false,
        sizeHalfPt: 32,
        spaceBefore: 80,
        spaceAfter: 60,
        skipQuranNormalize: true
      }),
      buildWordParagraphXml({
        text: 'أ. بيّن المعنى الإجمالي للآية الكريمة.',
        bold: false,
        sizeHalfPt: 32,
        spaceAfter: 40
      }),
      buildWordParagraphXml({
        text: 'ب. استخرج الحكم المستفاد من الآية.',
        bold: false,
        sizeHalfPt: 32,
        spaceAfter: 120
      }),
      buildWordParagraphXml({
        text: '**س2:** اشرح البيت الشعري الآتي مع إعراب ما تحته خط:',
        bold: false,
        sizeHalfPt: 32,
        spaceBefore: 80,
        spaceAfter: 60
      }),
      buildWordParagraphXml({
        text: 'كلامنا لفظ مفيد كاستقم ... واسم وفعل ثم حرف الكلم',
        bold: false,
        align: 'center',
        color: '064E3B',
        sizeHalfPt: 32,
        spaceAfter: 120
      }),
      buildWordParagraphXml({
        text: '**س3:** اكتب نص السؤال الثالث هنا...',
        bold: false,
        sizeHalfPt: 32,
        spaceBefore: 80,
        spaceAfter: 60
      })
    );
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>
      <w:bidi/>
    </w:sectPr>
  </w:body>
</w:document>`;
};

export const downloadExamWordTemplate = async (
  paper: ExamPaperRecord,
  yearName: string
): Promise<void> => {
  const JSZip = await loadJSZip();
  const zip = new JSZip();
  const documentXml = buildExamWordDocumentXml(paper, yearName);

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const wordRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
</Relationships>`;

  const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:view w:val="print"/>
  <w:zoom w:percent="100"/>
  <w:compat/>
  <w:themeFontLang w:val="en-US" w:bidi="ar-SA"/>
</w:settings>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Traditional Arabic" w:hAnsi="Traditional Arabic" w:cs="Traditional Arabic"/>
        <w:sz w:val="32"/>
        <w:szCs w:val="32"/>
        <w:rtl/>
        <w:cs/>
        <w:lang w:val="ar-SA" w:eastAsia="en-US" w:bidi="ar-SA"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:bidi/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:bidi/>
    </w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Traditional Arabic" w:hAnsi="Traditional Arabic" w:cs="Traditional Arabic"/>
      <w:sz w:val="32"/>
      <w:szCs w:val="32"/>
      <w:rtl/>
      <w:cs/>
      <w:lang w:val="ar-SA" w:eastAsia="en-US" w:bidi="ar-SA"/>
    </w:rPr>
  </w:style>
</w:styles>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.folder('_rels')?.file('.rels', relsXml);
  const wordFolder = zip.folder('word');
  wordFolder?.file('document.xml', documentXml);
  wordFolder?.file('styles.xml', stylesXml);
  wordFolder?.file('settings.xml', settingsXml);
  wordFolder?.folder('_rels')?.file('document.xml.rels', wordRelsXml);

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });

  const safeSubject = (paper.subjectName || 'مقرر').replace(/[\\/:*?"<>|]/g, '_');
  const safeClass = (paper.className || 'فصل').replace(/[\\/:*?"<>|]/g, '_');
  const filename = `قالب_أسئلة_${safeSubject}_${safeClass}.docx`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

// ============================================================================
// 2. PARSER FILE WORD (.DOCX / .TXT) OTOMATIS + KONVERSI TABEL WORD JIKA ADA
// ============================================================================

export interface ParsedExamWordResult {
  instructionText?: string;
  questions: ExamQuestionItem[];
}

// Konversi otomatis kurung ganda (( ... )) menjadi kurung ayat Al-Qur'an ﴿ ... ﴾
// (hanya (( ... )) agar seragam dan tidak membingungkan, sembari tetap merapikan ﴿ ... ﴾ yang sudah tersimpan)
export const normalizeQuranBrackets = (text: string): string => {
  return String(text || '')
    .replace(/[\u200E\u200F\u202A-\u202E]/g, '')
    .replace(/\(\(\s*((?:(?!\)\))[^\r\n])+?)\s*\)\)/g, '﴿ $1 ﴾')
    .replace(/﴿\s+/g, '﴿ ')
    .replace(/\s+﴾/g, ' ﴾');
};

const extractTextFromNode = (node: Node): string => {
  let result = '';
  const walk = (n: Node) => {
    const localName = (n as Element).localName || n.nodeName.replace(/^.*:/, '');
    if (localName === 'r') {
      const el = n as Element;
      const rPr = Array.from(el.children || []).find(
        c => (c.localName || c.nodeName.replace(/^.*:/, '')) === 'rPr'
      );
      let isUnderline = false;
      let isItalic = false;
      if (rPr) {
        const uNode = Array.from(rPr.children || []).find(
          c => (c.localName || c.nodeName.replace(/^.*:/, '')) === 'u'
        );
        if (uNode) {
          const uVal = uNode.getAttribute('w:val') || uNode.getAttribute('val') || 'single';
          if (uVal !== 'none') isUnderline = true;
        }
        const iNode = Array.from(rPr.children || []).find(
          c => (c.localName || c.nodeName.replace(/^.*:/, '')) === 'i'
        );
        if (iNode) {
          const iVal = iNode.getAttribute('w:val') || iNode.getAttribute('val') || 'true';
          if (iVal !== 'false' && iVal !== '0') isItalic = true;
        }
      }

      let runText = '';
      const walkRun = (rn: Node) => {
        const rLocal = (rn as Element).localName || rn.nodeName.replace(/^.*:/, '');
        if (rLocal === 't') {
          runText += rn.textContent || '';
        } else if (rLocal === 'br' || rLocal === 'cr') {
          runText += '\n';
        } else if (rLocal === 'tab') {
          runText += ' ';
        } else if (rn.childNodes && rn.childNodes.length > 0) {
          rn.childNodes.forEach(c => walkRun(c));
        }
      };
      el.childNodes.forEach(c => walkRun(c));

      if (runText.trim().length > 0 && (isUnderline || isItalic)) {
        const leadingSpace = runText.match(/^\s*/)?.[0] || '';
        const trailingSpace = runText.match(/\s*$/)?.[0] || '';
        let core = runText.trim();
        if (isUnderline) core = `__${core}__`;
        if (isItalic) core = `*${core}*`;
        result += `${leadingSpace}${core}${trailingSpace}`;
      } else {
        result += runText;
      }
    } else if (localName === 't') {
      result += n.textContent || '';
    } else if (localName === 'br' || localName === 'cr') {
      result += '\n';
    } else if (localName === 'tab') {
      result += ' ';
    } else if (n.childNodes && n.childNodes.length > 0) {
      n.childNodes.forEach(c => walk(c));
    }
  };
  walk(node);
  return result.replace(/[\u200E\u200F\u202A-\u202E]/g, '').trim();
};

const extractParagraphsAndTablesFromDocxXml = (xmlString: string): string[] => {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlString, 'application/xml');
  const bodyNode = xmlDoc.getElementsByTagNameNS('*', 'body')[0];
  if (!bodyNode) return [];

  const lines: string[] = [];

  const processElement = (el: Element) => {
    const localName = el.localName || el.nodeName.replace(/^.*:/, '');
    if (localName === 'p') {
      const pText = extractTextFromNode(el);
      const hasWordAutoNumbering = el.getElementsByTagNameNS('*', 'numPr').length > 0;
      const alreadyHasPrefix =
        /^(?:س\s*[0-9٠-٩]+|السؤال\s+\S+|[0-9٠-٩]{1,2}\s*[.\-–—)]|(?:[أابجدهوزحطيكلمن]|هـ|ألف|الف|باء|جيم|[A-Na-n]|Alif|Ba|Jim)\s*[.\-–—):：])/i.test(
          pText
        );
      if (hasWordAutoNumbering && pText.length > 0 && !alreadyHasPrefix) {
        lines.push(`1. ${pText}`);
      } else {
        lines.push(pText);
      }
    } else if (localName === 'tbl') {
      const trNodes = Array.from(el.getElementsByTagNameNS('*', 'tr'));
      trNodes.forEach(tr => {
        const tcNodes = Array.from(tr.children).filter(
          child => (child.localName || child.nodeName.replace(/^.*:/, '')) === 'tc'
        );
        const cellTexts = tcNodes
          .map(tc => extractTextFromNode(tc).replace(/\r?\n/g, ' ').trim())
          .filter(t => t.length > 0 && t !== '***' && t !== '===' && t !== '...' && t !== '…');

        if (cellTexts.length === 2) {
          const [c1, c2] = cellTexts;
          const isQuestionNumCell = /^(?:س\s*[0-9٠-٩]+|[0-9٠-٩]+|السؤال\s+\S+)\s*[:：\-–—.]?$/.test(c1);
          const isSubPointPrefixCell = /^(?:[أابجدهوزحطيكلمن]|هـ|ألف|الف|باء|جيم|[A-Na-n]|Alif|Ba|Jim|[0-9٠-٩]{1,2})\s*[\-–—.):：]?$/i.test(c1);
          if (isQuestionNumCell) {
            lines.push(`${c1.replace(/[:：\-–—.]$/, '')}: ${c2}`);
          } else if (isSubPointPrefixCell) {
            lines.push(`${c1.replace(/[\-–—.):：]$/, '')}. ${c2}`);
          } else {
            lines.push(`${c1} ... ${c2}`);
          }
        } else if (cellTexts.length > 0) {
          cellTexts.forEach(ct => lines.push(ct));
        }
      });
    } else if (el.children && el.children.length > 0) {
      Array.from(el.children).forEach(child => processElement(child));
    }
  };

  Array.from(bodyNode.children).forEach(child => processElement(child));
  return lines;
};

const isGuideOrCommentLine = (trimmed: string): boolean => {
  const clean = trimmed.replace(/[\u200E\u200F\u202A-\u202E]/g, '').trim();
  if (!clean) return false;
  if (
    clean.startsWith('#') ||
    clean.startsWith('//') ||
    clean.startsWith('📌') ||
    clean.startsWith('💡') ||
    clean.startsWith('📋') ||
    clean.startsWith('•') ||
    /^\[.*الإرشادات.*\]$/.test(clean) ||
    /^قالب إعداد الأسئلة:/.test(clean) ||
    /^ضوابط مختصرة لكتابة الأسئلة/.test(clean) ||
    /^دليل وإرشادات كتابة الأسئلة/.test(clean) ||
    /^PETUNJUK PENULISAN SOAL/i.test(clean) ||
    /^بيانات المقرر \(للتذكير/.test(clean) ||
    /^[1-5١-٥][\-)]\s*(بداية السؤال|بداية كل سؤال|الآيات القرآنية|الأبيات الشعرية|الفروع والجزئيات|النقاط الفرعية|تنبيه هام)/.test(
      clean
    )
  ) {
    return true;
  }
  return false;
};

export const parseExamQuestionsFromWordFile = async (
  file: File
): Promise<ParsedExamWordResult> => {
  let rawParagraphs: string[];

  const fileNameLower = file.name.toLowerCase();
  if (fileNameLower.endsWith('.docx')) {
    const JSZip = await loadJSZip();
    const arrayBuffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docFile = zip.file('word/document.xml');
    if (!docFile) {
      throw new Error('ملف Word غير صالح (لا يحتوي على word/document.xml).');
    }
    const xmlContent = await docFile.async('string');
    rawParagraphs = extractParagraphsAndTablesFromDocxXml(xmlContent);
  } else {
    const textContent = await file.text();
    rawParagraphs = textContent.split(/\r?\n/);
  }

  const cleanedLines: string[] = [];
  let insideGuideBlock = false;

  for (const para of rawParagraphs) {
    const subLines = para.split(/\r?\n/);
    for (const rawLine of subLines) {
      const trimmed = rawLine.replace(/[\u200E\u200F\u202A-\u202E]/g, '').trim();
      if (trimmed.includes('[بداية_الإرشادات_التلقائية]')) {
        insideGuideBlock = true;
        continue;
      }
      if (trimmed.includes('[نهاية_الإرشادات_التلقائية]')) {
        insideGuideBlock = false;
        continue;
      }
      if (insideGuideBlock) continue;
      if (isGuideOrCommentLine(trimmed)) continue;

      cleanedLines.push(rawLine.replace(/[\u200E\u200F\u202A-\u202E]/g, ''));
    }
  }

  const questionHeaderRegex =
    /^(?:س\s*[0-9٠-٩]+|السؤال\s+(?:الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|الحادي\s+عشر|الثاني\s+عشر|الثالث\s+عشر|الرابع\s+عشر|الخامس\s+عشر|السادس\s+عشر|السابع\s+عشر|الثامن\s+عشر|التاسع\s+عشر|العشرون|\(?[0-9٠-٩]+\)?))\s*[:：\-–—.]*\s*(.*)$/i;

  const abjadSubPointRegex =
    /^(?:[أابجدهوزحطيكلمن]|هـ|ألف|الف|باء|جيم|دال|هاء|واو|زاي|حاء|طاء|ياء|[A-Na-n]|Alif|Ba|Jim)\s*[\.。\-–—):：]\s*(.+)$/i;
  const numericSubPointRegex =
    /^[0-9٠-٩]{1,2}\s*[\.。\-–—)]\s*(.+)$/;

  const instructionRegex = /^(?:نص التوجيه|التوجيه|تعليمات الاختبار)\s*[:：\-–—]\s*(.+)$/;

  let detectedInstruction: string | undefined;
  const parsedQuestions: ExamQuestionItem[] = [];
  let currentQ: ExamQuestionItem | null = null;

  const flushCurrentQuestion = () => {
    if (!currentQ) return;
    currentQ.questionText = (currentQ.questionText || '').trim();
    if (
      currentQ.questionText.length > 0 ||
      (currentQ.poetryVerses && currentQ.poetryVerses.length > 0) ||
      (currentQ.subPoints && currentQ.subPoints.length > 0)
    ) {
      parsedQuestions.push(currentQ);
    }
    currentQ = null;
  };

  for (const rawLine of cleanedLines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (
        currentQ &&
        currentQ.questionText.trim().length > 0 &&
        (!currentQ.subPoints || currentQ.subPoints.length === 0)
      ) {
        currentQ.questionText += '\n';
      }
      continue;
    }

    const instrMatch = trimmed.match(instructionRegex);
    if (instrMatch && parsedQuestions.length === 0 && !currentQ) {
      detectedInstruction = instrMatch[1].trim();
      continue;
    }

    const qMatch = trimmed.match(questionHeaderRegex);
    if (qMatch) {
      flushCurrentQuestion();
      const firstLineText = normalizeQuranBrackets(qMatch[1] || '');
      currentQ = {
        id: `Q_${Date.now()}_${parsedQuestions.length + 1}`,
        questionText: firstLineText,
        poetryVerses: [],
        subPoints: [],
        subPointStyle: 'ABJAD'
      };
      continue;
    }

    const abjadMatch = trimmed.match(abjadSubPointRegex);
    if (abjadMatch && currentQ) {
      currentQ.subPointStyle = 'ABJAD';
      currentQ.subPoints = [
        ...(currentQ.subPoints || []),
        normalizeQuranBrackets(abjadMatch[1].trim())
      ];
      continue;
    }

    const numMatch = trimmed.match(numericSubPointRegex);
    if (numMatch) {
      if (currentQ) {
        if (!currentQ.subPoints || currentQ.subPoints.length === 0) {
          currentQ.subPointStyle = 'NUMERIC';
        }
        currentQ.subPoints = [
          ...(currentQ.subPoints || []),
          normalizeQuranBrackets(numMatch[1].trim())
        ];
        continue;
      } else {
        flushCurrentQuestion();
        currentQ = {
          id: `Q_${Date.now()}_${parsedQuestions.length + 1}`,
          questionText: normalizeQuranBrackets(numMatch[1].trim()),
          poetryVerses: [],
          subPoints: [],
          subPointStyle: 'ABJAD'
        };
        continue;
      }
    }

    // Deteksi bait syair: الشطر الأول ... الشطر الثاني (mendukung ..., …, ***, atau === di tengah baris)
    const poetryMatch = trimmed.match(/^(.+?)\s*(?:\.{3,}|…+|\*{3,}|={3,})\s*(.+)$/);
    if (poetryMatch && poetryMatch[1].trim().length > 0 && poetryMatch[2].trim().length > 0) {
      const firstHemistich = normalizeQuranBrackets(poetryMatch[1].trim());
      const secondHemistich = normalizeQuranBrackets(poetryMatch[2].trim());

      if (!currentQ) {
        currentQ = {
          id: `Q_${Date.now()}_${parsedQuestions.length + 1}`,
          questionText: '',
          poetryVerses: [],
          subPoints: [],
          subPointStyle: 'ABJAD'
        };
      }
      const nextVerses: ExamPoetryVerse[] = [...(currentQ.poetryVerses || [])];
      nextVerses.push({
        id: `V_${Date.now()}_${nextVerses.length + 1}`,
        firstHemistich,
        secondHemistich
      });
      currentQ.poetryVerses = nextVerses;
      continue;
    }

    const normalizedLine = normalizeQuranBrackets(trimmed);
    if (!currentQ) {
      currentQ = {
        id: `Q_${Date.now()}_${parsedQuestions.length + 1}`,
        questionText: normalizedLine,
        poetryVerses: [],
        subPoints: [],
        subPointStyle: 'ABJAD'
      };
    } else if (currentQ.subPoints && currentQ.subPoints.length > 0) {
      const lastIdx = currentQ.subPoints.length - 1;
      currentQ.subPoints[lastIdx] = `${currentQ.subPoints[lastIdx]}\n${normalizedLine}`;
    } else {
      currentQ.questionText = currentQ.questionText
        ? `${currentQ.questionText}\n${normalizedLine}`
        : normalizedLine;
    }
  }

  flushCurrentQuestion();

  return {
    instructionText: detectedInstruction,
    questions: parsedQuestions
  };
};
