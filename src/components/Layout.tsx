import React, { useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  DatabaseBackup,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  NotebookPen,
  Printer,
  RefreshCw,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Tent,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  ActiveRoute,
  ERaporDatabase,
  SafeUser,
  SettingsSection,
} from '../types';
import type { SaveState } from '../App';
import { PKBM_LOGO_PATH } from '../services/seedData';

interface LayoutProps {
  db: ERaporDatabase;
  user: SafeUser;
  academicYearId: string;
  semesterId: string;
  route: ActiveRoute;
  saveState: SaveState;
  storageMode: 'firestore' | 'server' | 'local';
  onRetrySave?: () => void;
  onNavigate: (route: ActiveRoute) => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({
  db,
  user,
  academicYearId,
  semesterId,
  route,
  saveState,
  storageMode,
  onRetrySave,
  onNavigate,
  onLogout,
  children,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [localBannerDismissed, setLocalBannerDismissed] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    mapel: true,
    wali: true,
    ekskul: true,
    pengaturan: true,
  });

  const isOperator = user.role === 'operator';
  const settings = db.institution_settings;
  const logoSrc = settings.leftLogoUrl || PKBM_LOGO_PATH;
  const activeYearLabel = db.academic_years.find((y) => y.id === academicYearId)?.label || '-';
  const activeSemLabel = db.semesters.find((s) => s.id === semesterId)?.label || '-';

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const navigateAndCloseMobile = (next: ActiveRoute) => {
    onNavigate(next);
    setMobileMenuOpen(false);
  };

  const activeExtras = db.extracurricular.filter((e) => e.isActive);

  const settingsItems: { section: SettingsSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { section: 'pkbm', label: 'Data PKBM', icon: Building2 },
    { section: 'logo', label: 'Pengaturan Logo', icon: ImageIcon },
    { section: 'kop', label: 'Pengaturan Kop Rapor', icon: FileText },
    { section: 'teachers', label: 'Data Guru', icon: UserCheck },
    { section: 'classes', label: 'Data Kelas', icon: Layers },
    { section: 'subjects', label: 'Data Mata Pelajaran', icon: BookOpen },
    { section: 'academic_years', label: 'Tahun Ajaran', icon: Calendar },
    { section: 'semesters', label: 'Semester', icon: Calendar },
    { section: 'grading', label: 'Pengaturan Penilaian', icon: SlidersHorizontal },
    { section: 'account', label: 'Pengaturan Akun', icon: Shield },
    { section: 'backup', label: 'Backup Data', icon: DatabaseBackup },
  ];

  const getPageBreadcrumb = (): string => {
    switch (route.page) {
      case 'dashboard':
        return 'Dashboard';
      case 'subjects':
        return 'Daftar Mata Pelajaran';
      case 'subject_detail': {
        const subj = db.subjects.find((s) => s.id === route.subjectId);
        return `Mata Pelajaran / ${subj?.name || 'Detail'}`;
      }
      case 'students':
        return 'Wali Kelas / Data Siswa';
      case 'attendance':
        return 'Wali Kelas / Absensi Siswa';
      case 'teacher_notes':
        return 'Wali Kelas / Catatan Wali Kelas';
      case 'achievements':
        return 'Wali Kelas / Prestasi';
      case 'grade_status':
        return 'Wali Kelas / Status Nilai';
      case 'cocurricular':
        return 'Wali Kelas / Kokurikuler';
      case 'report_cards':
        return 'Wali Kelas / Rapor Siswa & Cetak';
      case 'extracurricular': {
        const ext = db.extracurricular.find((e) => e.id === route.extraId);
        return ext ? `Ekstrakurikuler / ${ext.name}` : 'Ekstrakurikuler';
      }
      case 'settings': {
        const item = settingsItems.find((i) => i.section === route.section);
        return `Pengaturan / ${item?.label || ''}`;
      }
    }
  };

  const navBtnClass = (active: boolean) =>
    `w-full flex items-center gap-2.5 px-4 py-2 text-[13px] rounded transition-colors cursor-pointer text-left whitespace-nowrap ${
      active
        ? 'bg-[#0D6EFD] text-white font-medium'
        : 'text-slate-300 hover:bg-[#2E3F4E] hover:text-white'
    }`;

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#22303C] text-slate-200 select-none">
      {/* Sidebar Brand Header */}
      <div className="h-[58px] px-4 flex items-center justify-between gap-2 border-b border-white/10 shrink-0">
        <button
          type="button"
          onClick={() => navigateAndCloseMobile({ page: 'dashboard' })}
          className="flex items-center gap-2.5 min-w-0 cursor-pointer text-left"
        >
          <img
            src={logoSrc}
            alt={`Logo ${settings.institutionName}`}
            className="w-8 h-8 object-contain shrink-0 bg-white rounded p-0.5"
          />
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-white truncate leading-tight">
              E-RAPOR
            </div>
            <div className="text-[11px] text-sky-300 truncate leading-tight">
              {settings.institutionName}
            </div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Tutup menu"
          className="lg:hidden p-1.5 text-slate-300 hover:text-white cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Scrollable Menu Groups */}
      <nav aria-label="Menu Utama" className="flex-1 overflow-y-auto sidebar-scroll py-3 px-2.5 space-y-4">
        {/* DASHBOARD */}
        <div>
          <div className="px-3 mb-1.5 text-[10.5px] font-semibold tracking-wider text-slate-400">
            DASHBOARD
          </div>
          <button
            type="button"
            onClick={() => navigateAndCloseMobile({ page: 'dashboard' })}
            className={navBtnClass(route.page === 'dashboard')}
          >
            <LayoutDashboard className="w-4 h-4 shrink-0" />
            <span>Dashboard</span>
          </button>
        </div>

        {/* MAPEL */}
        <div>
          <button
            type="button"
            onClick={() => toggleGroup('mapel')}
            className="w-full px-3 mb-1 flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <span>MAPEL</span>
            {openGroups.mapel ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
          {openGroups.mapel && (
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => navigateAndCloseMobile({ page: 'subjects' })}
                className={navBtnClass(route.page === 'subjects' || route.page === 'subject_detail')}
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>Daftar Mata Pelajaran</span>
              </button>
            </div>
          )}
        </div>

        {/* WALI KELAS */}
        <div>
          <button
            type="button"
            onClick={() => toggleGroup('wali')}
            className="w-full px-3 mb-1 flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <span>WALI KELAS</span>
            {openGroups.wali ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
          {openGroups.wali && (
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => navigateAndCloseMobile({ page: 'students' })}
                className={navBtnClass(route.page === 'students')}
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>Data Siswa</span>
              </button>
              <button
                type="button"
                onClick={() => navigateAndCloseMobile({ page: 'attendance' })}
                className={navBtnClass(route.page === 'attendance')}
              >
                <ClipboardCheck className="w-4 h-4 shrink-0" />
                <span>Absensi Siswa</span>
              </button>
              <button
                type="button"
                onClick={() => navigateAndCloseMobile({ page: 'teacher_notes' })}
                className={navBtnClass(route.page === 'teacher_notes')}
              >
                <NotebookPen className="w-4 h-4 shrink-0" />
                <span>Catatan Wali Kelas</span>
              </button>
              <button
                type="button"
                onClick={() => navigateAndCloseMobile({ page: 'achievements' })}
                className={navBtnClass(route.page === 'achievements')}
              >
                <Award className="w-4 h-4 shrink-0" />
                <span>Prestasi</span>
              </button>
              <button
                type="button"
                onClick={() => navigateAndCloseMobile({ page: 'grade_status' })}
                className={navBtnClass(route.page === 'grade_status')}
              >
                <FileSpreadsheet className="w-4 h-4 shrink-0" />
                <span>Status Nilai</span>
              </button>
              <button
                type="button"
                onClick={() => navigateAndCloseMobile({ page: 'cocurricular' })}
                className={navBtnClass(route.page === 'cocurricular')}
              >
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>Kokurikuler</span>
              </button>
              <button
                type="button"
                onClick={() => navigateAndCloseMobile({ page: 'report_cards' })}
                className={navBtnClass(route.page === 'report_cards')}
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>Rapor Siswa / Cetak</span>
              </button>
            </div>
          )}
        </div>

        {/* EKSTRAKURIKULER */}
        <div>
          <button
            type="button"
            onClick={() => toggleGroup('ekskul')}
            className="w-full px-3 mb-1 flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <span>EKSTRAKURIKULER</span>
            {openGroups.ekskul ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
          {openGroups.ekskul && (
            <div className="space-y-0.5">
              {activeExtras.map((extra) => (
                <button
                  key={extra.id}
                  type="button"
                  onClick={() => navigateAndCloseMobile({ page: 'extracurricular', extraId: extra.id })}
                  className={navBtnClass(route.page === 'extracurricular' && route.extraId === extra.id)}
                >
                  <Tent className="w-4 h-4 shrink-0" />
                  <span className="truncate">{extra.name}</span>
                </button>
              ))}
              {isOperator && (
                <button
                  type="button"
                  onClick={() => navigateAndCloseMobile({ page: 'extracurricular' })}
                  className={navBtnClass(route.page === 'extracurricular' && !route.extraId)}
                >
                  <GraduationCap className="w-4 h-4 shrink-0" />
                  <span>Kelola Ekstrakurikuler</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* PENGATURAN (Operator Only) */}
        {isOperator && (
          <div>
            <button
              type="button"
              onClick={() => toggleGroup('pengaturan')}
              className="w-full px-3 mb-1 flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <span>PENGATURAN</span>
              {openGroups.pengaturan ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
            {openGroups.pengaturan && (
              <div className="space-y-0.5">
                {settingsItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.section}
                      type="button"
                      onClick={() => navigateAndCloseMobile({ page: 'settings', section: item.section })}
                      className={navBtnClass(route.page === 'settings' && route.section === item.section)}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Teacher own password link */}
        {!isOperator && (
          <div>
            <div className="px-3 mb-1.5 text-[10.5px] font-semibold tracking-wider text-slate-400">
              AKUN
            </div>
            <button
              type="button"
              onClick={() => navigateAndCloseMobile({ page: 'settings', section: 'account' })}
              className={navBtnClass(route.page === 'settings' && route.section === 'account')}
            >
              <Settings className="w-4 h-4 shrink-0" />
              <span>Ganti Password</span>
            </button>
          </div>
        )}
      </nav>

      {/* Sidebar User Footer */}
      <div className="p-3 border-t border-white/10 shrink-0">
        <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-white/5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-white truncate">{user.fullName}</div>
            <div className="text-[10.5px] text-slate-400 capitalize">{user.role}</div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            aria-label="Keluar dari aplikasi"
            title="Keluar"
            className="p-1.5 text-slate-300 hover:text-red-300 hover:bg-white/10 rounded cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F0F3F5]">
      {/* Desktop Permanent Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-200 no-print ${
          sidebarOpen ? 'w-[258px]' : 'w-0 overflow-hidden'
        }`}
      >
        <div className="w-[258px] h-screen sticky top-0">
          {renderSidebarContent()}
        </div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-[270px] max-w-[85vw] h-full shadow-xl z-10">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top White Header Bar (matches RDM CoreUI bar) */}
        <header className="h-[58px] bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 1024) {
                  setMobileMenuOpen(true);
                } else {
                  setSidebarOpen((v) => !v);
                }
              }}
              aria-label="Buka atau tutup sidebar"
              className="p-2 -ml-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex items-center gap-2 text-sm text-slate-600 truncate">
              <span className="font-semibold text-slate-900 truncate">{getPageBreadcrumb()}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {saveState.status !== 'idle' && (
              <div
                role="status"
                aria-live="polite"
                className={`hidden md:inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
                  saveState.status === 'saving'
                    ? 'text-blue-700'
                    : saveState.status === 'saved'
                      ? 'text-emerald-700'
                      : 'text-red-700'
                }`}
              >
                {saveState.status === 'saving' && (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Menyimpan...</span>
                  </>
                )}
                {saveState.status === 'saved' && (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Tersimpan</span>
                  </>
                )}
                {saveState.status === 'error' && (
                  <>
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>Gagal menyimpan</span>
                    {onRetrySave && (
                      <button
                        type="button"
                        onClick={onRetrySave}
                        className="inline-flex items-center gap-1 ml-1 px-2 py-0.5 bg-red-50 hover:bg-red-100 border border-red-200 rounded text-[11px] font-semibold text-red-700 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Coba Lagi
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
              <span>TA {activeYearLabel}</span>
              <span aria-hidden="true">·</span>
              <span>Semester {activeSemLabel}</span>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-red-700 hover:bg-red-50 border border-slate-200 rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto print-reset-layout">
          {storageMode === 'local' && !localBannerDismissed && (
            <div
              role="note"
              className="mb-4 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900 no-print"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Mode Browser Lokal (IndexedDB):</strong> Akun guru dan data siswa hanya tersimpan di browser ini saja (belum bisa login di HP/komputer lain).
                  {isOperator ? ' Aktifkan Email/Password di Firebase Console agar langsung tersinkron ke semua perangkat, atau gunakan Backup Data.' : ''}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 pl-6 sm:pl-0">
                {isOperator && (
                  <button
                    type="button"
                    onClick={() => onNavigate({ page: 'settings', section: 'backup' })}
                    className="px-2.5 py-1 bg-white border border-amber-300 rounded font-medium text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                  >
                    Backup / Pulihkan
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLocalBannerDismissed(true)}
                  aria-label="Tutup pemberitahuan penyimpanan"
                  className="p-1 text-amber-700 hover:text-amber-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
};
