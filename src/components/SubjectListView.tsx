import React, { useState } from 'react';
import { BookOpen, Search, Send, SlidersHorizontal, ArrowRight } from 'lucide-react';
import type { ActiveRoute, ERaporDatabase, SafeUser } from '../types';
import {
  computeSubjectGradeSummaries,
  evaluateSubmissionReadiness,
  SUBMISSION_STATUS_LABEL,
} from '../utils/grading';
import {
  canUserAccessSubject,
  getAuthorizedClasses,
} from '../utils/access';

interface SubjectListViewProps {
  db: ERaporDatabase;
  user: SafeUser;
  semesterId: string;
  onNavigate: (route: ActiveRoute) => void;
}

export const SubjectListView: React.FC<SubjectListViewProps> = ({
  db,
  user,
  semesterId,
  onNavigate,
}) => {
  const [classFilter, setClassFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const authorizedClasses = getAuthorizedClasses(
    user,
    db.classes,
    db.subjects,
    db.teacher_assignments
  );

  const availableSubjects = db.subjects.filter((s) =>
    canUserAccessSubject(user, s, db.classes, db.subjects, db.teacher_assignments)
  );

  const filtered = availableSubjects
    .filter((s) => (classFilter === 'all' ? true : s.classId === classFilter))
    .filter((s) =>
      `${s.name} ${s.code} ${s.group}`.toLowerCase().includes(search.trim().toLowerCase())
    )
    .sort((a, b) => a.orderIndex - b.orderIndex);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-md p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Daftar Mata Pelajaran</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Pilih mata pelajaran untuk mengatur bobot, mengisi penilaian Sumatif (H1, H2, H3, ...), SAS, dan mengirim nilai.
            </p>
          </div>
          {user.role === 'operator' && (
            <button
              type="button"
              onClick={() => onNavigate({ page: 'settings', section: 'subjects' })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer whitespace-nowrap shrink-0"
            >
              Kelola Mata Pelajaran
            </button>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama atau kode mata pelajaran..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
            />
          </div>
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            aria-label="Filter kelas"
            className="px-3 py-2 text-sm border border-slate-300 rounded bg-white outline-none focus:border-[#0D6EFD] cursor-pointer"
          >
            <option value="all">Semua Kelas</option>
            {authorizedClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {filtered.length === 0 ? (
          <div className="py-12 text-center border border-dashed border-slate-200 rounded space-y-3">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm text-slate-600">
              {availableSubjects.length === 0
                ? 'Belum ada data mata pelajaran. Silakan tambahkan data mata pelajaran.'
                : 'Tidak ada mata pelajaran yang cocok dengan filter pencarian.'}
            </p>
            {availableSubjects.length === 0 && user.role === 'operator' && (
              <button
                type="button"
                onClick={() => onNavigate({ page: 'settings', section: 'subjects' })}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer"
              >
                Tambah Mata Pelajaran
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                <tr>
                  <th className="py-2.5 px-3 w-10 text-center">No</th>
                  <th className="py-2.5 px-3">Mata Pelajaran</th>
                  <th className="py-2.5 px-3">Kelas</th>
                  <th className="py-2.5 px-3">Guru Pengampu</th>
                  <th className="py-2.5 px-3 text-center">Bobot (Sum/SAS)</th>
                  <th className="py-2.5 px-3 text-center">Jumlah H</th>
                  <th className="py-2.5 px-3 text-center">Status Nilai</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((subj, idx) => {
                  const cls = db.classes.find((c) => c.id === subj.classId);
                  const teacher = db.users.find((u) => u.id === subj.teacherId);
                  const weight =
                    db.assessment_weights.find(
                      (w) => w.subjectId === subj.id && w.classId === subj.classId && w.semesterId === semesterId
                    ) || {
                      summativeWeight: db.institution_settings.defaultSummativeWeight,
                      sasWeight: db.institution_settings.defaultSasWeight,
                    };
                  const assessments = db.summative_assessments.filter(
                    (a) => a.subjectId === subj.id && a.classId === subj.classId && a.semesterId === semesterId
                  );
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
                  const existingSub = db.grade_submissions.find(
                    (g) => g.subjectId === subj.id && g.classId === subj.classId && g.semesterId === semesterId
                  );
                  const readiness = evaluateSubmissionReadiness({
                    summaries,
                    assessmentCount: assessments.length,
                    weight,
                    requireAllScoresBeforeSubmit: db.institution_settings.requireAllScoresBeforeSubmit,
                    currentStatus: existingSub?.status,
                  });
                  const statusLabel = SUBMISSION_STATUS_LABEL[readiness.computedStatus];
                  const statusColor =
                    readiness.computedStatus === 'diverifikasi'
                      ? 'text-emerald-700 font-medium'
                      : readiness.computedStatus === 'sudah_dikirim'
                        ? 'text-sky-700 font-medium'
                        : readiness.computedStatus === 'perlu_diperbaiki'
                          ? 'text-amber-700 font-medium'
                          : readiness.computedStatus === 'siap_dikirim'
                            ? 'text-blue-700 font-medium'
                            : 'text-slate-500';

                  return (
                    <tr key={subj.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 text-center tabular-nums text-slate-500">{idx + 1}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{subj.name}</div>
                        <div className="text-xs text-slate-500">
                          {subj.code || '-'} · {subj.group}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">{cls?.name || '-'}</td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">{teacher?.fullName || '-'}</td>
                      <td className="py-2.5 px-3 text-center tabular-nums text-slate-700 whitespace-nowrap">
                        {weight.summativeWeight}% / {weight.sasWeight}%
                      </td>
                      <td className="py-2.5 px-3 text-center tabular-nums text-slate-700">
                        {assessments.length}
                      </td>
                      <td className={`py-2.5 px-3 text-center text-xs whitespace-nowrap ${statusColor}`}>
                        {statusLabel}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onNavigate({ page: 'subject_detail', subjectId: subj.id, tab: 'bobot' })}
                            title="Atur Bobot"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            Bobot
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate({ page: 'subject_detail', subjectId: subj.id, tab: 'penilaian', subTab: 'sumatif' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#0D6EFD] hover:bg-[#0B5ED7] rounded cursor-pointer"
                          >
                            Nilai
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigate({ page: 'subject_detail', subjectId: subj.id, tab: 'penilaian', subTab: 'kirim' })}
                            title="Menu Kirim"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Kirim
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
