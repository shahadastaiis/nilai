import React, { useEffect, useMemo, useState } from 'react';
import { Class, MasterSubject, StudentEnrollment, SubjectView, User } from '../../types';
import {
  getEnrollmentsByYear,
  getSubjectStudentLecturers,
  getSubjectsByYear,
  MULTI_LECTURER_LABEL,
  saveSubjectStudentLecturers
} from '../../services/dataService';
import { confirmAction, showError, showSuccess } from '../../utils/swal';

interface SubjectGroupManagerProps {
  yearId: string;
  classes: Class[];
  allStudents: User[];
  allLecturers: User[];
  allSubjects: MasterSubject[];
  selectedGender: 'MALE' | 'FEMALE';
  refreshKey: number;
  onSaved?: () => void;
}

interface DraftAssignment {
  lecturerId: string;
  lecturerIdSem2?: string;
}

interface StudentRowItem {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  classId: string;
  className: string;
  classSubjectId: string;
  defaultLecturerId: string;
}

export const SubjectGroupManager: React.FC<SubjectGroupManagerProps> = ({
  yearId,
  classes,
  allStudents,
  allLecturers,
  allSubjects,
  selectedGender,
  refreshKey,
  onSaved
}) => {
  const [yearSubjects, setYearSubjects] = useState<SubjectView[]>([]);
  const [yearEnrollments, setYearEnrollments] = useState<StudentEnrollment[]>([]);
  const [selectedMasterSubjectId, setSelectedMasterSubjectId] = useState<string>('');

  // Draft map keyed by `${classSubjectId}__${enrollmentId}`
  const [draftMap, setDraftMap] = useState<Record<string, DraftAssignment>>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Filters & bulk controls
  const [selectedClassFilter, setSelectedClassFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UNASSIGNED' | 'ASSIGNED'>('ALL');
  const [lecturerFilter, setLecturerFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(new Set());

  const [targetLecturerId, setTargetLecturerId] = useState<string>('');
  const [targetLecturerIdSem2, setTargetLecturerIdSem2] = useState<string>('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!yearId) return;
    getSubjectsByYear(yearId).then(setYearSubjects);
    getEnrollmentsByYear(yearId).then(setYearEnrollments);
  }, [yearId, refreshKey]);

  const genderClasses = useMemo(
    () => classes.filter((c) => c.gender === selectedGender),
    [classes, selectedGender]
  );

  const genderClassIdSet = useMemo(
    () => new Set(genderClasses.map((c) => c.id)),
    [genderClasses]
  );

  // Master subjects that are assigned to at least 1 class of the selected gender in this year
  const availableMasterSubjects = useMemo(() => {
    const map = new Map<string, { master: MasterSubject; classSubjects: SubjectView[]; groupCount: number }>();
    const allSsl = getSubjectStudentLecturers(yearId);

    for (const cs of yearSubjects) {
      if (!genderClassIdSet.has(cs.classId)) continue;
      const mId = cs.masterSubjectId || cs.subjectCode;
      const master = allSubjects.find((m) => m.id === mId) || {
        id: mId,
        name: cs.subjectName,
        sks: cs.sks
      };
      if (!map.has(mId)) {
        map.set(mId, { master, classSubjects: [], groupCount: 0 });
      }
      map.get(mId)!.classSubjects.push(cs);
    }

    for (const entry of map.values()) {
      const csIds = new Set(entry.classSubjects.map((c) => c.id));
      const lecturerIds = new Set(
        allSsl.filter((s) => csIds.has(s.classSubjectId)).map((s) => s.lecturerId)
      );
      entry.groupCount = lecturerIds.size;
    }

    return Array.from(map.values()).sort((a, b) => a.master.name.localeCompare(b.master.name, 'ar'));
  }, [yearSubjects, genderClassIdSet, allSubjects, yearId, refreshKey]);

  // Reset selected subject if gender or year changes and current subject is no longer in list
  useEffect(() => {
    if (
      selectedMasterSubjectId &&
      !availableMasterSubjects.some((item) => item.master.id === selectedMasterSubjectId)
    ) {
      setSelectedMasterSubjectId('');
    }
  }, [availableMasterSubjects, selectedMasterSubjectId]);

  const selectedEntry = useMemo(
    () => availableMasterSubjects.find((item) => item.master.id === selectedMasterSubjectId) || null,
    [availableMasterSubjects, selectedMasterSubjectId]
  );

  // Load saved assignments into draftMap whenever subject / year / gender / refreshKey changes
  useEffect(() => {
    if (!selectedEntry) {
      setDraftMap({});
      setSelectedRowKeys(new Set());
      setHasUnsavedChanges(false);
      return;
    }

    const csIds = new Set(selectedEntry.classSubjects.map((cs) => cs.id));
    const existing = getSubjectStudentLecturers(yearId, selectedEntry.master.id).filter((r) =>
      csIds.has(r.classSubjectId)
    );
    const nextDraft: Record<string, DraftAssignment> = {};
    for (const rec of existing) {
      const key = `${rec.classSubjectId}__${rec.enrollmentId}`;
      nextDraft[key] = {
        lecturerId: rec.lecturerId,
        lecturerIdSem2: rec.lecturerIdSem2
      };
    }
    setDraftMap(nextDraft);
    setSelectedRowKeys(new Set());
    setSelectedClassFilter('ALL');
    setStatusFilter('ALL');
    setLecturerFilter('ALL');
    setSearchTerm('');
    setHasUnsavedChanges(false);
  }, [selectedEntry, yearId, refreshKey]);

  const studentMap = useMemo(() => new Map(allStudents.map((s) => [s.id, s])), [allStudents]);
  const lecturerMap = useMemo(() => new Map(allLecturers.map((l) => [l.id, l])), [allLecturers]);

  // Build flat list of enrolled students across all classes teaching this subject
  const studentRows: StudentRowItem[] = useMemo(() => {
    if (!selectedEntry) return [];
    const rows: StudentRowItem[] = [];
    for (const cs of selectedEntry.classSubjects) {
      const enrs = yearEnrollments.filter((e) => e.classId === cs.classId);
      for (const e of enrs) {
        const student = studentMap.get(e.studentId);
        if (!student) continue;
        rows.push({
          enrollmentId: e.id,
          studentId: e.studentId,
          studentName: student.name,
          classId: cs.classId,
          className: cs.className,
          classSubjectId: cs.id,
          defaultLecturerId: cs.lecturerId
        });
      }
    }
    return rows.sort((a, b) => {
      const clsCmp = a.className.localeCompare(b.className, 'ar');
      if (clsCmp !== 0) return clsCmp;
      return a.studentName.localeCompare(b.studentName, 'ar');
    });
  }, [selectedEntry, yearEnrollments, studentMap]);

  const getRowKey = (row: StudentRowItem) => `${row.classSubjectId}__${row.enrollmentId}`;

  // Group summary cards
  const groupSummary = useMemo(() => {
    const byLecturer = new Map<
      string,
      {
        lecturerId: string;
        lecturerName: string;
        sem2Lecturers: Set<string>;
        total: number;
        byClass: Record<string, number>;
      }
    >();

    let assignedCount = 0;
    for (const row of studentRows) {
      const assign = draftMap[getRowKey(row)];
      if (!assign || !assign.lecturerId) continue;
      assignedCount++;
      if (!byLecturer.has(assign.lecturerId)) {
        byLecturer.set(assign.lecturerId, {
          lecturerId: assign.lecturerId,
          lecturerName: lecturerMap.get(assign.lecturerId)?.name || assign.lecturerId,
          sem2Lecturers: new Set(),
          total: 0,
          byClass: {}
        });
      }
      const entry = byLecturer.get(assign.lecturerId)!;
      entry.total++;
      entry.byClass[row.className] = (entry.byClass[row.className] || 0) + 1;
      if (assign.lecturerIdSem2 && assign.lecturerIdSem2 !== assign.lecturerId) {
        entry.sem2Lecturers.add(lecturerMap.get(assign.lecturerIdSem2)?.name || assign.lecturerIdSem2);
      }
    }

    return {
      groups: Array.from(byLecturer.values()).sort((a, b) => b.total - a.total),
      assignedCount,
      unassignedCount: studentRows.length - assignedCount
    };
  }, [studentRows, draftMap, lecturerMap]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return studentRows.filter((row) => {
      if (selectedClassFilter !== 'ALL' && row.classId !== selectedClassFilter) return false;
      const assign = draftMap[getRowKey(row)];
      if (statusFilter === 'UNASSIGNED' && assign?.lecturerId) return false;
      if (statusFilter === 'ASSIGNED' && !assign?.lecturerId) return false;
      if (lecturerFilter !== 'ALL' && assign?.lecturerId !== lecturerFilter) return false;
      if (q && !row.studentName.toLowerCase().includes(q) && !row.studentId.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [studentRows, selectedClassFilter, statusFilter, lecturerFilter, searchTerm, draftMap]);

  const toggleRow = (key: string) => {
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const visibleKeys = filteredRows.map(getRowKey);
    const allSelected = visibleKeys.length > 0 && visibleKeys.every((k) => selectedRowKeys.has(k));
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleKeys.forEach((k) => next.delete(k));
      } else {
        visibleKeys.forEach((k) => next.add(k));
      }
      return next;
    });
  };

  const handleAssignSelected = () => {
    if (selectedRowKeys.size === 0) {
      showError('يرجى تحديد طالب واحد على الأقل');
      return;
    }
    if (!targetLecturerId) {
      showError('يرجى اختيار مدرس المجموعة أولاً');
      return;
    }
    const cleanSem2 =
      targetLecturerIdSem2 && targetLecturerIdSem2 !== targetLecturerId ? targetLecturerIdSem2 : undefined;

    setDraftMap((prev) => {
      const next = { ...prev };
      selectedRowKeys.forEach((key) => {
        next[key] = { lecturerId: targetLecturerId, lecturerIdSem2: cleanSem2 };
      });
      return next;
    });
    setSelectedRowKeys(new Set());
    setHasUnsavedChanges(true);
  };

  const handleUnassignSelected = () => {
    if (selectedRowKeys.size === 0) return;
    setDraftMap((prev) => {
      const next = { ...prev };
      selectedRowKeys.forEach((key) => {
        delete next[key];
      });
      return next;
    });
    setSelectedRowKeys(new Set());
    setHasUnsavedChanges(true);
  };

  const handleSave = async () => {
    if (!selectedEntry) return;
    setSaving(true);
    try {
      const classSubjectIds = selectedEntry.classSubjects.map((cs) => cs.id);
      const assignments = studentRows
        .map((row) => {
          const assign = draftMap[getRowKey(row)];
          if (!assign || !assign.lecturerId) return null;
          return {
            academicYearId: yearId,
            masterSubjectId: selectedEntry.master.id,
            classSubjectId: row.classSubjectId,
            enrollmentId: row.enrollmentId,
            studentId: row.studentId,
            lecturerId: assign.lecturerId,
            lecturerIdSem2: assign.lecturerIdSem2
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      await saveSubjectStudentLecturers({
        academicYearId: yearId,
        masterSubjectId: selectedEntry.master.id,
        classSubjectIds,
        assignments
      });

      setHasUnsavedChanges(false);
      showSuccess(
        assignments.length > 0
          ? `تم حفظ توزيع ${assignments.length} طالب على مجموعات مقرر "${selectedEntry.master.name}" بنجاح`
          : `تمت إعادة مقرر "${selectedEntry.master.name}" للوضع العادي (مدرس واحد للفصل)`
      );
      if (onSaved) onSaved();
    } catch (e: any) {
      showError(e?.message || 'حدث خطأ أثناء حفظ توزيع المجموعات');
    } finally {
      setSaving(false);
    }
  };

  const handleResetAllGroups = async () => {
    if (!selectedEntry) return;
    const confirmed = await confirmAction(
      'إعادة المقرر للوضع العادي؟',
      `سيتم إلغاء توزيع المجموعات لمقرر "${selectedEntry.master.name}" وإرجاع جميع الطلاب إلى المدرس الأساسي لكل فصل (الدرجات المحفوظة لن تُحذف).`,
      'إلغاء التوزيع'
    );
    if (!confirmed) return;

    setSaving(true);
    try {
      await saveSubjectStudentLecturers({
        academicYearId: yearId,
        masterSubjectId: selectedEntry.master.id,
        classSubjectIds: selectedEntry.classSubjects.map((cs) => cs.id),
        assignments: []
      });
      setDraftMap({});
      setSelectedRowKeys(new Set());
      setHasUnsavedChanges(false);
      showSuccess('تم إلغاء التوزيع وإعادة المقرر للوضع العادي بنجاح');
      if (onSaved) onSaved();
    } catch (e: any) {
      showError(e?.message || 'فشل إلغاء التوزيع');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Subject Selector + Info Banner */}
      <div className="bg-white p-5 rounded-2xl shadow-2xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              توزيع المجموعات والحلقات (تعدد المدرسين للمقرر)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              للمقررات التي يدرسها أكثر من مدرس لفصل واحد أو لمجموعات مشتركة من عدة فصول (مثل الإنشاء وغيرها).
            </p>
          </div>

          <div className="w-full md:w-80">
            <label className="block text-[11px] font-extrabold text-slate-600 mb-1">اختر المقرر الدراسي</label>
            <select
              value={selectedMasterSubjectId}
              onChange={(e) => setSelectedMasterSubjectId(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-extrabold text-slate-800 outline-none focus:border-[#064E3B]"
            >
              <option value="">— اختر مقرراً لتوزيع طلابه —</option>
              {availableMasterSubjects.map((item) => (
                <option key={item.master.id} value={item.master.id}>
                  {item.master.name} ({item.classSubjects.length} فصل)
                  {item.groupCount > 0 ? ` — موزع (${item.groupCount} مدرس)` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="bg-emerald-50/70 border border-emerald-200/70 rounded-xl p-3.5 text-xs text-emerald-950 space-y-1">
          <div className="font-extrabold text-[#064E3B]">آلية عمل المجموعات الموزعة:</div>
          <p className="leading-relaxed">
            • يمكنك اختيار طلاب من <strong>فصل واحد أو عدة فصول معاً</strong> وتعيينهم لمدرس واحد، فيظهرون لديه في بطاقة مجموعة موحدة للدرجات والتكميلي.
          </p>
          <p className="leading-relaxed">
            • ورقة الاختبار تبقى موحدة للفصل، ويُطبع في رأسها تلقائياً اسم <strong>«{MULTI_LECTURER_LABEL}»</strong>، ويتولى إعدادها المدرس الأساسي المسجل للمقرر في الفصل.
          </p>
        </div>
      </div>

      {!selectedEntry ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-slate-500 text-xs font-bold">
          {availableMasterSubjects.length === 0
            ? 'لا توجد مقررات مسندة لفصول هذا القسم بعد. قم بإسناد المقررات للفصول أولاً.'
            : 'اختر مقرراً من القائمة أعلاه للبدء في توزيع الطلاب على المدرسين.'}
        </div>
      ) : (
        <>
          {/* Summary cards of current groups */}
          <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-2xs border border-slate-200/80 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-extrabold text-sm text-slate-900">
                  ملخص التوزيع لمقرر: <span className="text-[#064E3B]">{selectedEntry.master.name}</span>
                </h4>
                <span className="bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-lg text-[11px] font-bold tabular-nums">
                  إجمالي الطلاب: {studentRows.length}
                </span>
                <span className="bg-emerald-50 text-emerald-800 border border-emerald-200/70 px-2.5 py-0.5 rounded-lg text-[11px] font-bold tabular-nums">
                  موزع: {groupSummary.assignedCount}
                </span>
                {groupSummary.unassignedCount > 0 && (
                  <span className="bg-amber-50 text-amber-800 border border-amber-200/80 px-2.5 py-0.5 rounded-lg text-[11px] font-bold tabular-nums">
                    غير موزع: {groupSummary.unassignedCount}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {groupSummary.assignedCount > 0 && (
                  <button
                    onClick={handleResetAllGroups}
                    disabled={saving}
                    className="px-3 py-1.5 rounded-xl text-xs font-extrabold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200/70 transition-colors disabled:opacity-50"
                  >
                    إلغاء التوزيع
                  </button>
                )}
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className={`px-4 py-1.5 rounded-xl text-xs font-extrabold text-white transition-all flex items-center gap-1.5 disabled:opacity-50 ${
                    hasUnsavedChanges
                      ? 'bg-[#064E3B] hover:bg-emerald-800 ring-2 ring-emerald-500/30'
                      : 'bg-slate-800 hover:bg-slate-900'
                  }`}
                >
                  {saving ? 'جاري الحفظ...' : hasUnsavedChanges ? 'حفظ التغييرات *' : 'حفظ التوزيع'}
                </button>
              </div>
            </div>

            {groupSummary.groups.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {groupSummary.groups.map((grp) => {
                  const isFiltered = lecturerFilter === grp.lecturerId;
                  return (
                    <button
                      key={grp.lecturerId}
                      type="button"
                      onClick={() => setLecturerFilter(isFiltered ? 'ALL' : grp.lecturerId)}
                      className={`text-right p-3 rounded-xl border transition-all ${
                        isFiltered
                          ? 'bg-emerald-50 border-[#064E3B] ring-1 ring-[#064E3B]/20'
                          : 'bg-slate-50/70 border-slate-200/70 hover:border-emerald-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-xs text-slate-900 truncate">{grp.lecturerName}</span>
                        <span className="bg-white text-[#064E3B] border border-emerald-200 px-2 py-0.5 rounded-md text-[11px] font-extrabold tabular-nums shrink-0">
                          {grp.total} طالب
                        </span>
                      </div>
                      {grp.sem2Lecturers.size > 0 && (
                        <div className="text-[10px] text-amber-700 font-bold mt-1 truncate">
                          ف2: {Array.from(grp.sem2Lecturers).join('، ')}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1 mt-2">
                        {Object.entries(grp.byClass).map(([clsName, count]) => (
                          <span
                            key={clsName}
                            className="text-[10px] bg-white text-slate-600 border border-slate-200/80 px-1.5 py-0.5 rounded font-bold tabular-nums"
                          >
                            {clsName}: {count}
                          </span>
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-xs text-slate-500 font-bold bg-slate-50 p-3 rounded-xl border border-slate-200/60">
                هذا المقرر يعمل حالياً بالوضع العادي (مدرس واحد لكل فصل). حدد الطلاب بالأسفل ثم اختر المدرس لتكوين مجموعات.
              </div>
            )}
          </div>

          {/* Bulk assignment toolbar + student list */}
          <div className="bg-white rounded-2xl shadow-2xs border border-slate-200/80 overflow-hidden">
            {/* Bulk action bar */}
            <div className="p-4 bg-slate-50/80 border-b border-slate-200/70 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                <div className="md:col-span-4">
                  <label className="block text-[10px] font-extrabold text-slate-600 mb-1">
                    مدرس المجموعة (الفصل الأول / العام)
                  </label>
                  <select
                    value={targetLecturerId}
                    onChange={(e) => setTargetLecturerId(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:border-[#064E3B]"
                  >
                    <option value="">— اختر مدرس المجموعة —</option>
                    {allLecturers.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-4">
                  <label className="block text-[10px] font-extrabold text-slate-600 mb-1">
                    مدرس بديل للفصل الثاني (اختياري)
                  </label>
                  <select
                    value={targetLecturerIdSem2}
                    onChange={(e) => setTargetLecturerIdSem2(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:border-[#064E3B]"
                  >
                    <option value="">نفس مدرس الفصل الأول</option>
                    {allLecturers.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAssignSelected}
                    disabled={selectedRowKeys.size === 0 || !targetLecturerId}
                    className="flex-1 bg-[#064E3B] hover:bg-emerald-800 text-white px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all disabled:opacity-40 whitespace-nowrap"
                  >
                    تعيين المحددين ({selectedRowKeys.size})
                  </button>
                  <button
                    type="button"
                    onClick={handleUnassignSelected}
                    disabled={selectedRowKeys.size === 0}
                    className="px-3 py-2 rounded-xl text-xs font-extrabold bg-white border border-slate-200 text-slate-600 hover:text-red-600 hover:border-red-200 disabled:opacity-40 whitespace-nowrap"
                    title="إلغاء تعيين المحددين"
                  >
                    تفريغ
                  </button>
                </div>
              </div>

              {/* Filters row */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/60">
                <div className="relative flex-1 min-w-[180px]">
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="بحث باسم الطالب أو رقمه..."
                    className="w-full pl-3 pr-8 py-1.5 text-xs bg-white border border-slate-200 rounded-xl outline-none focus:border-[#064E3B]"
                  />
                  <svg
                    className="absolute right-2.5 top-2 w-3.5 h-3.5 text-slate-400"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                    />
                  </svg>
                </div>

                <select
                  value={selectedClassFilter}
                  onChange={(e) => setSelectedClassFilter(e.target.value)}
                  className="bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-bold outline-none focus:border-[#064E3B]"
                >
                  <option value="ALL">جميع الفصول ({selectedEntry.classSubjects.length})</option>
                  {selectedEntry.classSubjects.map((cs) => (
                    <option key={cs.classId} value={cs.classId}>
                      {cs.className}
                    </option>
                  ))}
                </select>

                <div className="flex bg-white p-0.5 rounded-xl border border-slate-200">
                  {(
                    [
                      ['ALL', 'الكل'],
                      ['UNASSIGNED', `غير موزع (${groupSummary.unassignedCount})`],
                      ['ASSIGNED', `موزع (${groupSummary.assignedCount})`]
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setStatusFilter(val)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-colors ${
                        statusFilter === val ? 'bg-[#064E3B] text-white' : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {lecturerFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setLecturerFilter('ALL')}
                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold bg-emerald-50 text-[#064E3B] border border-emerald-200"
                  >
                    تصفية: {lecturerMap.get(lecturerFilter)?.name || lecturerFilter} ×
                  </button>
                )}

                <button
                  type="button"
                  onClick={toggleSelectAllVisible}
                  className="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  تحديد الظاهرين ({filteredRows.length})
                </button>
              </div>
            </div>

            {/* Students list */}
            <div className="max-h-[440px] overflow-y-auto divide-y divide-slate-100 custom-scrollbar">
              {filteredRows.map((row) => {
                const key = getRowKey(row);
                const isSelected = selectedRowKeys.has(key);
                const assign = draftMap[key];
                const assignedLecName = assign?.lecturerId
                  ? lecturerMap.get(assign.lecturerId)?.name || assign.lecturerId
                  : null;
                const assignedLec2Name = assign?.lecturerIdSem2
                  ? lecturerMap.get(assign.lecturerIdSem2)?.name || assign.lecturerIdSem2
                  : null;
                const defaultLecName = lecturerMap.get(row.defaultLecturerId)?.name || row.defaultLecturerId;

                return (
                  <div
                    key={key}
                    onClick={() => toggleRow(key)}
                    className={`px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                      isSelected ? 'bg-emerald-50/80' : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-[#064E3B] border-[#064E3B] text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {isSelected && (
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-900 truncate">{row.studentName}</span>
                          <span className="text-[10px] font-extrabold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md shrink-0">
                            {row.className}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-slate-400 mt-0.5">
                          {row.studentId}
                        </div>
                      </div>
                    </div>

                    <div className="text-left shrink-0">
                      {assignedLecName ? (
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[11px] font-extrabold bg-emerald-50 text-[#064E3B] border border-emerald-200/80 px-2.5 py-0.5 rounded-lg">
                            {assignedLecName}
                          </span>
                          {assignedLec2Name && (
                            <span className="text-[10px] font-bold text-amber-700">
                              ف2: {assignedLec2Name}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[10px] font-bold text-slate-400 bg-slate-100/80 px-2 py-0.5 rounded-lg">
                          افتراضي: {defaultLecName}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredRows.length === 0 && (
                <div className="py-12 text-center text-slate-400 text-xs font-bold">
                  لا يوجد طلاب مطابقون للبحث أو التصفية الحالية
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
