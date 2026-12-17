import React, { useState, useEffect } from 'react';
import { User, AcademicYear, Role, Class, SubjectView } from '../types';
import {
  getAcademicYears,
  getAdminData,
  getSubjectsByYear,
  getClassesByYear,
  reloadSpecificData,
  subscribeToData,
  isExamOnlyAdmin as checkExamOnlyAdmin,
  isAdminPutri
} from '../services/dataService';
import { showSuccess, showError } from '../utils/swal';
import { AdminExamManager } from './ExamQuestionManager';
import { MasterUserManager } from './admin/MasterUserManager';
import { MasterSubjectManager } from './admin/MasterSubjectManager';
import { ClassTransactionManager } from './admin/ClassTransactionManager';
import { GradeSettingsManager } from './admin/GradeSettingsManager';
import { RecapManager } from './admin/RecapManager';
import { KhsManager } from './admin/KhsManager';
import { RemidiAdminManager } from './admin/RemidiAdminManager';
import { AdminWhatsAppSettingsManager } from './admin/AdminWhatsAppSettingsManager';
import RoleUserGuide from './RoleUserGuide';

interface AdminDashboardProps {
  user: User;
  logoUrl?: string;
  onUpdateLogo?: (url: string) => void;
  activeMenu: string;
  onMenuChange: (menu: string) => void;
}

const ExamAdminSection: React.FC<{
  user: User;
  yearId: string;
  yearName: string;
  refreshKey: number;
  logoUrl?: string;
}> = ({ user, yearId, yearName, refreshKey, logoUrl }) => {
  const [classes, setClasses] = useState<Class[]>([]);
  const [subjects, setSubjects] = useState<SubjectView[]>([]);
  const [lecturers, setLecturers] = useState<User[]>([]);

  useEffect(() => {
    if (!yearId) return;
    Promise.all([
      getClassesByYear(yearId),
      getSubjectsByYear(yearId),
      getAdminData()
    ]).then(([clsList, subList, adminData]) => {
      setClasses(clsList);
      setSubjects(subList);
      setLecturers(adminData.lecturers);
    });
  }, [yearId, refreshKey]);

  return (
    <AdminExamManager
      user={user}
      selectedYearId={yearId}
      yearName={yearName}
      classes={classes}
      subjects={subjects}
      lecturers={lecturers}
      logoUrl={logoUrl}
    />
  );
};

const AdminDashboard: React.FC<AdminDashboardProps> = ({ user, logoUrl, activeMenu, onMenuChange }) => {
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [selectedYear, setSelectedYear] = useState<string>('');
  const [reloading, setReloading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const unsubscribe = subscribeToData(() => setRefreshKey(prev => prev + 1));
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    getAcademicYears().then(yrs => {
      setYears(yrs);
      setSelectedYear(prev => {
        if (prev && yrs.some(y => y.id === prev)) return prev;
        const active = yrs.find(y => y.isActive) || yrs[0];
        return active ? active.id : '';
      });
    });
  }, [refreshKey]);

  const isExamOnlyAdmin = checkExamOnlyAdmin(user);
  const effectiveMenu = isExamOnlyAdmin ? (activeMenu === 'guide' ? 'guide' : 'questions') : activeMenu;
  const [previousNonGuideMenu, setPreviousNonGuideMenu] = useState<string>(isExamOnlyAdmin ? 'questions' : 'students');

  useEffect(() => {
    if (effectiveMenu !== 'guide') {
      setPreviousNonGuideMenu(effectiveMenu);
    }
  }, [effectiveMenu]);

  const handleToggleGuide = () => {
    if (effectiveMenu === 'guide') {
      onMenuChange(isExamOnlyAdmin ? 'questions' : (previousNonGuideMenu || 'students'));
    } else {
      onMenuChange('guide');
    }
  };

  const handleReload = async () => {
    setReloading(true);
    try {
      let targets: string[] = [];
      switch (effectiveMenu) {
        case 'students':
        case 'lecturers':
          targets = ['users'];
          break;
        case 'subjects':
          targets = ['master_subjects'];
          break;
        case 'classes':
          targets = ['classes', 'class_subjects', 'subject_student_lecturers', 'student_enrollments', 'users'];
          break;
        case 'settings':
          targets = ['academic_years', 'classes', 'class_subjects', 'subject_student_lecturers', 'student_enrollments', 'grades', 'grade_edit_requests', 'users', 'master_subjects'];
          break;
        case 'whatsapp':
          targets = ['admin_whatsapp'];
          break;
        case 'questions':
        case 'remidi':
          targets = ['remidi_settings', 'remidi_records', 'grade_edit_requests', 'classes', 'student_enrollments', 'class_subjects', 'subject_student_lecturers', 'grades', 'users', 'academic_years', 'master_subjects'];
          break;
        case 'report':
        case 'khs':
          targets = ['classes', 'student_enrollments', 'class_subjects', 'subject_student_lecturers', 'grades', 'users', 'academic_years', 'master_subjects', 'remidi_settings', 'remidi_records'];
          break;
        default:
          targets = ['academic_years'];
      }
      await reloadSpecificData(targets);
      showSuccess('تم تحديث البيانات بنجاح');
    } catch {
      showError('فشل تحديث البيانات');
    } finally {
      setReloading(false);
    }
  };

  const HeaderBlock = () => (
    <div className="bg-white p-3 sm:p-5 rounded-2xl border border-slate-200/80 shadow-2xs flex items-center justify-between gap-2.5 mb-3.5 sm:mb-5">
      <div className="min-w-0 flex-1">
        <h2 className="text-sm sm:text-xl md:text-2xl font-extrabold text-slate-900 tracking-tight leading-tight truncate">
          {effectiveMenu === 'students' && 'سجل الطلاب'}
          {effectiveMenu === 'lecturers' && 'أعضاء هيئة التدريس'}
          {effectiveMenu === 'subjects' && 'المقررات الدراسية'}
          {effectiveMenu === 'classes' && 'الفصول والشعب'}
          {effectiveMenu === 'questions' && 'إدارة ومراجعة أسئلة الاختبارات'}
          {effectiveMenu === 'remidi' && 'إدارة الاختبار التكميلي'}
          {effectiveMenu === 'settings' && 'إعدادات النظام والرصد'}
          {effectiveMenu === 'whatsapp' && 'إعدادات أرقام واتساب الإدارة'}
          {effectiveMenu === 'report' && 'تقارير وكشوف الدرجات'}
          {effectiveMenu === 'khs' && 'السجل الأكاديمي التراكمي'}
          {effectiveMenu === 'guide' && 'دليل الاستخدام'}
        </h2>
        <p className="text-slate-400 font-bold text-[10px] sm:text-xs mt-0.5 truncate">
          {isExamOnlyAdmin ? 'لوحة إدارة ومراجعة أسئلة الاختبارات' : 'لوحة تحكم نظام الامتحانات والدرجات'}
        </p>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {effectiveMenu !== 'khs' && effectiveMenu !== 'whatsapp' && effectiveMenu !== 'guide' && (
          <div className="bg-slate-50 h-9 px-2.5 rounded-xl border border-slate-200/80 flex items-center gap-1.5">
            <span className="text-[10px] font-bold text-slate-400 whitespace-nowrap hidden sm:inline">العام:</span>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="bg-transparent font-extrabold text-[#064E3B] text-xs outline-none cursor-pointer tabular-nums"
              aria-label="العام الدراسي"
            >
              {years.map(y => <option key={y.id} value={y.id}>{y.name}</option>)}
            </select>
          </div>
        )}

        <button
          onClick={handleToggleGuide}
          className={`h-9 px-2.5 sm:px-3 rounded-xl border transition-all flex items-center justify-center gap-1.5 shrink-0 cursor-pointer text-xs font-extrabold whitespace-nowrap ${
            effectiveMenu === 'guide'
              ? 'bg-[#064E3B] text-white border-[#064E3B] shadow-2xs'
              : 'bg-slate-50 border-slate-200/80 text-slate-600 hover:text-[#064E3B] hover:bg-emerald-50 hover:border-emerald-200'
          }`}
          title={effectiveMenu === 'guide' ? 'العودة للوحة' : 'دليل الاستخدام'}
          aria-label={effectiveMenu === 'guide' ? 'العودة للوحة' : 'دليل الاستخدام'}
        >
          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
          </svg>
          <span className="hidden sm:inline">{effectiveMenu === 'guide' ? 'رجوع' : 'الدليل'}</span>
        </button>

        {effectiveMenu !== 'guide' && (
          <button
            onClick={handleReload}
            disabled={reloading}
            className="w-9 h-9 rounded-xl bg-slate-50 border border-slate-200/80 text-slate-600 hover:text-[#064E3B] hover:bg-emerald-50 hover:border-emerald-200 active:scale-95 transition-all disabled:opacity-50 flex items-center justify-center shrink-0 cursor-pointer"
            title="تحديث البيانات"
            aria-label="تحديث البيانات"
          >
            <svg className={`w-4 h-4 ${reloading ? 'animate-spin text-[#064E3B]' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );

  const renderSubMenu = () => {
    if (isExamOnlyAdmin) return null;
    let items: { id: string; label: string }[];
    if (['students', 'lecturers', 'subjects'].includes(effectiveMenu)) {
      items = [
        { id: 'students', label: 'الطلاب' },
        { id: 'lecturers', label: 'المدرسون' },
        { id: 'subjects', label: 'المقررات' }
      ];
    } else if (['classes', 'questions', 'remidi', 'report', 'khs'].includes(effectiveMenu)) {
      items = [
        { id: 'classes', label: 'الفصول' },
        { id: 'questions', label: 'الأسئلة' },
        { id: 'remidi', label: 'التكميلي' },
        { id: 'report', label: 'التقارير' },
        { id: 'khs', label: 'السجل التراكمي' }
      ];
    } else if (['settings', 'whatsapp', 'guide'].includes(effectiveMenu)) {
      items = [
        { id: 'settings', label: 'الإعدادات' },
        { id: 'whatsapp', label: 'أرقام الواتساب' },
        { id: 'guide', label: 'دليل الاستخدام' }
      ];
    } else {
      return null;
    }

    return (
      <div className="lg:hidden flex overflow-x-auto gap-1.5 mb-4 pb-1 no-scrollbar">
        {items.map(item => (
          <button
            key={item.id}
            onClick={() => onMenuChange(item.id)}
            className={`whitespace-nowrap px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
              effectiveMenu === item.id
                ? 'bg-[#064E3B] text-white shadow-sm'
                : 'bg-white text-slate-500 border border-slate-200/80'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
    );
  };

  const isFemaleAdmin = isAdminPutri(user);
  const activeYearName = years.find(y => y.id === selectedYear)?.name || selectedYear;

  return (
    <div className="animate-fade-in pb-16">
      <HeaderBlock />
      {renderSubMenu()}

      <div className="min-h-[400px]">
        {!isExamOnlyAdmin && effectiveMenu === 'students' && <MasterUserManager role={Role.STUDENT} isFemaleAdmin={isFemaleAdmin} refreshKey={refreshKey} />}
        {!isExamOnlyAdmin && effectiveMenu === 'lecturers' && <MasterUserManager role={Role.LECTURER} isFemaleAdmin={isFemaleAdmin} refreshKey={refreshKey} />}
        {!isExamOnlyAdmin && effectiveMenu === 'subjects' && <MasterSubjectManager refreshKey={refreshKey} />}
        {!isExamOnlyAdmin && effectiveMenu === 'classes' && <ClassTransactionManager yearId={selectedYear} refreshKey={refreshKey} isFemaleAdmin={isFemaleAdmin} />}
        {(isExamOnlyAdmin && effectiveMenu === 'questions') || (!isExamOnlyAdmin && effectiveMenu === 'questions') ? (
          <ExamAdminSection
            user={user}
            yearId={selectedYear}
            yearName={activeYearName}
            refreshKey={refreshKey}
            logoUrl={logoUrl}
          />
        ) : null}
        {!isExamOnlyAdmin && effectiveMenu === 'remidi' && <RemidiAdminManager yearId={selectedYear} refreshKey={refreshKey} isFemaleAdmin={isFemaleAdmin} />}
        {!isExamOnlyAdmin && effectiveMenu === 'settings' && <GradeSettingsManager yearId={selectedYear} refreshKey={refreshKey} isFemaleAdmin={isFemaleAdmin} />}
        {!isExamOnlyAdmin && effectiveMenu === 'whatsapp' && <AdminWhatsAppSettingsManager refreshKey={refreshKey} />}
        {!isExamOnlyAdmin && effectiveMenu === 'report' && <RecapManager yearId={selectedYear} years={years} isFemaleAdmin={isFemaleAdmin} refreshKey={refreshKey} />}
        {!isExamOnlyAdmin && effectiveMenu === 'khs' && (
          <KhsManager
            yearId={selectedYear}
            years={years}
            onYearChange={setSelectedYear}
            refreshKey={refreshKey}
            isFemaleAdmin={isFemaleAdmin}
          />
        )}
        {effectiveMenu === 'guide' && <RoleUserGuide user={user} />}
      </div>
    </div>
  );
};

export default AdminDashboard;