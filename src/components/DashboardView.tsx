import React, { useMemo } from 'react';
import {
  BookOpen,
  Calendar,
  Layers,
  Plus,
  Printer,
  UserCheck,
  Users,
  ArrowRight,
  Clock,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ActiveRoute, ERaporDatabase, SafeUser } from '../types';
import { PKBM_LOGO_PATH } from '../services/seedData';
import {
  computeSubjectGradeSummaries,
  evaluateSubmissionReadiness,
} from '../utils/grading';

interface DashboardViewProps {
  db: ERaporDatabase;
  user: SafeUser;
  academicYearId: string;
  semesterId: string;
  onNavigate: (route: ActiveRoute) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  db,
  user,
  academicYearId,
  semesterId,
  onNavigate,
}) => {
  const settings = db.institution_settings;
  const activeYear = db.academic_years.find((y) => y.id === academicYearId);
  const activeSemester = db.semesters.find((s) => s.id === semesterId);

  const activeStudents = db.students.filter((s) => s.isActive);
  const activeTeachers = db.users.filter((u) => u.role === 'guru' && u.isActive);
  const activeClasses = db.classes.filter((c) => c.isActive);
  const activeSubjects = db.subjects.filter((s) => s.isActive);

  // Compute live grade submission status across all active subjects
  const submissionStats = useMemo(() => {
    const counts = {
      belum_lengkap: 0,
      siap_dikirim: 0,
      sudah_dikirim: 0,
      perlu_diperbaiki: 0,
      diverifikasi: 0,
    };
    for (const subj of activeSubjects) {
      const existingSub = db.grade_submissions.find(
        (g) =>
          g.subjectId === subj.id &&
          g.classId === subj.classId &&
          g.semesterId === semesterId
      );
      if (existingSub && (existingSub.status === 'diverifikasi' || existingSub.status === 'sudah_dikirim' || existingSub.status === 'perlu_diperbaiki')) {
        counts[existingSub.status] += 1;
        continue;
      }
      const weight =
        db.assessment_weights.find(
          (w) => w.subjectId === subj.id && w.classId === subj.classId && w.semesterId === semesterId
        ) || {
          summativeWeight: settings.defaultSummativeWeight,
          sasWeight: settings.defaultSasWeight,
        };
      const summaries = computeSubjectGradeSummaries({
        students: db.students,
        assessments: db.summative_assessments,
        summativeScores: db.summative_scores,
        sasScores: db.sas_scores,
        weight,
        subjectId: subj.id,
        classId: subj.classId,
        semesterId,
      });
      const readiness = evaluateSubmissionReadiness({
        summaries,
        assessmentCount: db.summative_assessments.filter(
          (a) => a.subjectId === subj.id && a.classId === subj.classId && a.semesterId === semesterId
        ).length,
        weight,
        requireAllScoresBeforeSubmit: settings.requireAllScoresBeforeSubmit,
      });
      counts[readiness.computedStatus] += 1;
    }

    return [
      { name: 'Belum Lengkap', jumlah: counts.belum_lengkap, color: '#94A3B8' },
      { name: 'Siap Dikirim', jumlah: counts.siap_dikirim, color: '#0D6EFD' },
      { name: 'Perlu Diperbaiki', jumlah: counts.perlu_diperbaiki, color: '#D97706' },
      { name: 'Sudah Dikirim', jumlah: counts.sudah_dikirim, color: '#0284C7' },
      { name: 'Diverifikasi', jumlah: counts.diverifikasi, color: '#16A34A' },
    ];
  }, [activeSubjects, db, semesterId, settings]);

  const attendanceChart = useMemo(() => {
    const records = db.attendance.filter((a) => a.semesterId === semesterId);
    const totalSick = records.reduce((acc, r) => acc + (r.sick || 0), 0);
    const totalPermit = records.reduce((acc, r) => acc + (r.permit || 0), 0);
    const totalAbsent = records.reduce((acc, r) => acc + (r.absent || 0), 0);
    return [
      { name: 'Sakit', hari: totalSick, color: '#0D6EFD' },
      { name: 'Izin', hari: totalPermit, color: '#D97706' },
      { name: 'Alpa', hari: totalAbsent, color: '#DC2626' },
    ];
  }, [db.attendance, semesterId]);

  const mySubjects =
    user.role === 'operator'
      ? activeSubjects
      : activeSubjects.filter(
          (s) =>
            s.teacherId === user.id ||
            db.teacher_assignments.some(
              (ta) => ta.teacherId === user.id && ta.subjectId === s.id
            )
        );

  const recentLogs = db.activity_logs
    .slice()
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
    .slice(0, 6);

  const formatShortTime = (iso: string) => {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="space-y-5">
      {/* Institution Welcome Banner (clean single surface) */}
      <div className="bg-white border border-slate-200 rounded-md p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <img
            src={settings.leftLogoUrl || PKBM_LOGO_PATH}
            alt={`Logo ${settings.institutionName}`}
            className="w-14 h-14 object-contain shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-slate-900 tracking-tight truncate">
              {settings.institutionName}
            </h1>
            <p className="text-sm text-slate-600 mt-0.5 truncate">
              {settings.address}, {settings.city} · NPSN {settings.npsn || '-'}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-[#0D6EFD]" />
                Tahun Ajaran {activeYear?.label || '-'}
              </span>
              <span aria-hidden="true">·</span>
              <span>Semester {activeSemester?.label || '-'}</span>
              <span aria-hidden="true">·</span>
              <span>Masuk sebagai {user.fullName}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'subjects' })}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] transition-colors cursor-pointer whitespace-nowrap"
          >
            <BookOpen className="w-4 h-4" />
            Input Nilai
          </button>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'report_cards' })}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-white text-slate-700 border border-slate-300 rounded hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            Cetak Rapor
          </button>
        </div>
      </div>

      {/* 4 Live KPI Summary Cards (RDM classic solid-top flat cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: 'Jumlah Siswa Aktif',
            value: activeStudents.length,
            sub: `${activeClasses.length} rombongan belajar`,
            icon: Users,
            bg: 'bg-[#0D6EFD]',
            onClick: () => onNavigate({ page: 'students' }),
          },
          {
            label: 'Jumlah Guru',
            value: activeTeachers.length,
            sub: 'Tenaga pendidik aktif',
            icon: UserCheck,
            bg: 'bg-[#0E7C3A]',
            onClick: () => user.role === 'operator' && onNavigate({ page: 'settings', section: 'teachers' }),
          },
          {
            label: 'Jumlah Kelas',
            value: activeClasses.length,
            sub: 'Program kesetaraan aktif',
            icon: Layers,
            bg: 'bg-[#D97706]',
            onClick: () => user.role === 'operator' && onNavigate({ page: 'settings', section: 'classes' }),
          },
          {
            label: 'Jumlah Mata Pelajaran',
            value: activeSubjects.length,
            sub: `${mySubjects.length} mapel dapat dikelola`,
            icon: BookOpen,
            bg: 'bg-[#0284C7]',
            onClick: () => onNavigate({ page: 'subjects' }),
          },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <button
              key={kpi.label}
              type="button"
              onClick={kpi.onClick}
              className="bg-white border border-slate-200 rounded-md p-4 flex items-center gap-4 text-left hover:border-slate-300 transition-colors cursor-pointer"
            >
              <div className={`w-12 h-12 rounded-md ${kpi.bg} text-white flex items-center justify-center shrink-0`}>
                <Icon className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <div className="text-2xl font-bold text-slate-900 tabular-nums leading-tight">
                  {kpi.value}
                </div>
                <div className="text-xs font-semibold text-slate-700 mt-0.5 truncate">
                  {kpi.label}
                </div>
                <div className="text-[11px] text-slate-500 truncate">{kpi.sub}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Clean Onboarding Empty State when app is fresh */}
      {user.role === 'operator' &&
        activeStudents.length === 0 &&
        activeTeachers.length === 0 &&
        activeClasses.length === 0 &&
        activeSubjects.length === 0 && (
          <div className="bg-white border border-dashed border-slate-300 rounded-md p-6">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Aplikasi Siap Digunakan
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Data awal masih kosong dan bebas data contoh. Silakan mulai mengisi data utama secara berurutan agar rapor siap digunakan.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'settings', section: 'classes' })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Kelas
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'settings', section: 'teachers' })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0E7C3A] text-white rounded hover:bg-[#0B6630] cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Guru
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'students' })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Siswa
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'settings', section: 'subjects' })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Mata Pelajaran
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Charts Row: Status Pengisian Nilai & Statistik Absensi */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-md p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Status Pengisian Nilai Semester {activeSemester?.label || ''}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Rekap langsung berdasarkan seluruh mata pelajaran aktif ({activeSubjects.length} mapel)
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'grade_status' })}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0D6EFD] hover:underline cursor-pointer whitespace-nowrap"
            >
              Lihat detail <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={submissionStats} margin={{ top: 8, right: 12, left: -16, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={{ stroke: '#CBD5E1' }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ fontSize: '12px', borderRadius: '6px', border: '1px solid #E2E8F0' }}
                  formatter={(v: any) => [`${v} mapel`, 'Jumlah']}
                />
                <Bar dataKey="jumlah" radius={[4, 4, 0, 0]} maxBarSize={48}>
                  {submissionStats.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-md p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Statistik Absensi</h2>
              <p className="text-xs text-slate-500 mt-0.5">Total hari ketidakhadiran siswa</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'attendance' })}
              className="text-xs font-medium text-[#0D6EFD] hover:underline cursor-pointer whitespace-nowrap"
            >
              Kelola
            </button>
          </div>
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={attendanceChart} margin={{ top: 8, right: 8, left: -20, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} axisLine={{ stroke: '#CBD5E1' }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ fontSize: '12px', borderRadius: '6px', border: '1px solid #E2E8F0' }}
                  formatter={(v: any) => [`${v} hari`, 'Total']}
                />
                <Bar dataKey="hari" radius={[4, 4, 0, 0]} maxBarSize={44}>
                  {attendanceChart.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Row: Daftar Mapel Cepat + Aktivitas Terbaru */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              {user.role === 'operator' ? 'Daftar Mata Pelajaran Aktif' : 'Mata Pelajaran yang Diampu'}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'subjects' })}
              className="text-xs font-medium text-[#0D6EFD] hover:underline cursor-pointer"
            >
              Semua Mapel
            </button>
          </div>
          {mySubjects.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">
              Belum ada mata pelajaran yang ditugaskan.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {mySubjects.slice(0, 6).map((subj) => {
                const cls = db.classes.find((c) => c.id === subj.classId);
                const sub = db.grade_submissions.find(
                  (g) => g.subjectId === subj.id && g.classId === subj.classId && g.semesterId === semesterId
                );
                const hCount = db.summative_assessments.filter(
                  (a) => a.subjectId === subj.id && a.classId === subj.classId && a.semesterId === semesterId
                ).length;
                return (
                  <div
                    key={subj.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-800 truncate">
                        {subj.name}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                        <span>{cls?.name || '-'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{hCount} Penilaian H</span>
                        {sub?.status && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className={sub.status === 'diverifikasi' ? 'text-emerald-700 font-medium' : 'text-blue-700 font-medium'}>
                              {sub.status === 'diverifikasi' ? 'Diverifikasi' : sub.status === 'sudah_dikirim' ? 'Sudah dikirim' : sub.status === 'perlu_diperbaiki' ? 'Perlu diperbaiki' : 'Berlangsung'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'subject_detail', subjectId: subj.id, tab: 'penilaian', subTab: 'sumatif' })}
                      className="px-3 py-1.5 text-xs font-medium text-[#0D6EFD] bg-blue-50 hover:bg-blue-100 rounded cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Buka
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Aktivitas Terbaru</h2>
          </div>
          {recentLogs.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">
              Belum ada aktivitas tercatat.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 flex items-start gap-3">
                  <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-800">
                      {log.action} · <span className="font-normal text-slate-600">{log.userName}</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 leading-snug">{log.detail}</div>
                    <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
                      {formatShortTime(log.timestamp)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
