import React, { useMemo, useState, useEffect, useRef } from 'react';
import { ExamPaperRecord } from '../../types';
import {
  DEFAULT_EXAM_INSTRUCTION,
  DEFAULT_EXAM_DURATION,
  getExamPeriodArabicLabel
} from '../../services/dataService';
import {
  EXAM_KOP_IMAGE_URL,
  EXAM_KOP_FALLBACK_URL,
  A4_WIDTH_PX,
  PT_TO_PX,
  MIN_EXAM_FONT_PT,
  ExamPrintLayoutMode,
  computeAutoFitA4Metrics,
  getQuestionOrdinalTitle,
  getSubPointPrefix,
  hasQuranBracketText,
  renderTextWithQuranFont
} from './examHelpers';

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
              <span className="font-bold px-1.5 py-0.5 truncate">{paper.displayLecturerName || paper.lecturerName || '—'}</span>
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

