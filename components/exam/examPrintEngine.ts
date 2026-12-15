import { ExamPaperRecord } from '../../types';
import {
  DEFAULT_LOGO_URL,
  DEFAULT_EXAM_INSTRUCTION,
  DEFAULT_EXAM_DURATION,
  getExamPeriodArabicLabel,
  resolveAdminWhatsAppNumber
} from '../../services/dataService';
import { UTHMANIC_FONT_DATA_URI } from '../../utils/uthmanicFontDataUri';
import { normalizeQuranBrackets } from '../../utils/examWordHelper';
import {
  EXAM_KOP_IMAGE_URL,
  EXAM_KOP_FALLBACK_URL,
  ExamPrintLayoutMode,
  computeAutoFitA4Metrics,
  getQuestionOrdinalTitle,
  getSubPointPrefix,
  hasQuranBracketText
} from './examHelpers';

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

  const resolvedFallbackKopUrl = `${window.location.origin}${EXAM_KOP_FALLBACK_URL}`;
  const resolvedKopUrl =
    !kopUrl || kopUrl === DEFAULT_LOGO_URL || kopUrl.includes('kop-soal')
      ? resolvedFallbackKopUrl
      : kopUrl.startsWith('data:') || kopUrl.startsWith('http')
      ? kopUrl
      : `${window.location.origin}${kopUrl.startsWith('/') ? '' : '/'}${kopUrl.replace(/^\.\//, '')}`;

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
                <td class="meta-value">${escapeHtml(paper.displayLecturerName || paper.lecturerName)}</td>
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

  const resolvedFallbackKopUrl = `${window.location.origin}${EXAM_KOP_FALLBACK_URL}`;
  const resolvedKopUrl =
    !kopUrl || kopUrl === DEFAULT_LOGO_URL || kopUrl.includes('kop-soal')
      ? resolvedFallbackKopUrl
      : kopUrl.startsWith('data:') || kopUrl.startsWith('http')
      ? kopUrl
      : `${window.location.origin}${kopUrl.startsWith('/') ? '' : '/'}${kopUrl.replace(/^\.\//, '')}`;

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
                <td class="meta-value">${escapeHtml(paper.displayLecturerName || paper.lecturerName)}</td>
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
    `تم فتح قفل التعديل في نظام الامتحانات والدرجات. نرجو منكم التكرم بإجراء التعديل وإعادة إرسال الأسئلة النهائية. جزاكم الله خيراً.`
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
    `المدرس: ${lecturerName || paper.lecturerName}`,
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

