import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import type { ERaporDatabase, InstitutionSettings, SafeUser } from '../types';
import { PKBM_LOGO_PATH } from '../services/seedData';
import { formatBirthInfo, formatIndonesianDate } from '../utils/grading';
import {
  ACCESS_DENIED_MESSAGE,
  canUserAccessClass,
  getAllowedClassIdsForUser,
  getAuthorizedClasses,
} from '../utils/access';
import { exportAllClassesGradesExcel } from '../utils/gradeExcel';
import {
  buildStudentReportBundle,
  downloadLeggerPdf,
  downloadReportCardPdf,
  exportLeggerExcel,
  type StudentReportBundle,
} from '../utils/pdfExport';

type PrintMode = 'sampul' | 'identitas' | 'nilai' | 'lengkap' | 'rekap' | 'legger';

interface ReportCardViewProps {
  db: ERaporDatabase;
  user: SafeUser;
  academicYearId: string;
  semesterId: string;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

const DiagonalTextWatermark: React.FC<{ text: string }> = ({ text }) => {
  const label = (text || 'PKBM AN-NUR').toUpperCase().trim();
  const unit = ` * ${label}`;
  const line = unit.repeat(24);
  // 40 rows distributed evenly across the 540mm square (~13.8mm spacing) keeps text crisp & fills all 4 corners
  const rows = Array.from({ length: 40 }, (_, idx) => idx);
  return (
    <div className="report-watermark-tiled" aria-hidden="true">
      {rows.map((idx) => (
        <div
          key={idx}
          className="report-watermark-row"
          style={{ transform: idx % 2 === 1 ? 'translateX(44px)' : undefined }}
        >
          {line}
        </div>
      ))}
    </div>
  );
};

const ReportKopHeader: React.FC<{ settings: InstitutionSettings }> = ({ settings }) => (
  <div className="report-content-layer flex items-center justify-between gap-3 border-b-2 border-[#111] pb-2 mb-3">
    <img
      src={settings.leftLogoUrl || PKBM_LOGO_PATH}
      alt="Logo Kiri"
      className="w-[62px] h-[62px] object-contain shrink-0"
    />
    <div className="text-center flex-1 leading-tight">
      <div className="text-[10.5pt] font-bold uppercase tracking-wide">
        {settings.ministryLine}
      </div>
      <div className="text-[14pt] font-bold uppercase tracking-wide mt-0.5">
        {settings.institutionName}
      </div>
      <div className="text-[8.5pt] italic mt-0.5">{settings.address}</div>
      <div className="text-[8.5pt] italic">
        Kecamatan {settings.district}, {settings.city} - {settings.province}
      </div>
    </div>
    <img
      src={settings.rightLogoUrl || PKBM_LOGO_PATH}
      alt="Logo Kanan"
      className="w-[62px] h-[62px] object-contain shrink-0"
    />
  </div>
);

const StudentMetaHeader: React.FC<{
  bundle: StudentReportBundle;
  settings: InstitutionSettings;
}> = ({ bundle, settings }) => (
  <div className="report-content-layer grid grid-cols-2 gap-4 text-[9pt] leading-[1.45] border-b border-[#111] pb-2 mb-3">
    <table className="w-full">
      <tbody>
        <tr>
          <td className="w-[105px] align-top">NAMA</td>
          <td className="w-[10px] align-top">:</td>
          <td className="font-semibold uppercase align-top">{bundle.student.fullName}</td>
        </tr>
        <tr>
          <td className="align-top">NIS/NISN</td>
          <td className="align-top">:</td>
          <td className="tabular-nums align-top">
            {bundle.student.nis} / {bundle.student.nisn || '-'}
          </td>
        </tr>
        <tr>
          <td className="align-top">Satuan Pendidikan</td>
          <td className="align-top">:</td>
          <td className="uppercase align-top">{settings.institutionName}</td>
        </tr>
        <tr>
          <td className="align-top">Alamat</td>
          <td className="align-top">:</td>
          <td className="align-top">{bundle.student.address || settings.address}</td>
        </tr>
      </tbody>
    </table>
    <table className="w-full">
      <tbody>
        <tr>
          <td className="w-[90px] align-top">Kelas</td>
          <td className="w-[10px] align-top">:</td>
          <td className="align-top">{bundle.classRoom.name}</td>
        </tr>
        <tr>
          <td className="align-top">Fase</td>
          <td className="align-top">:</td>
          <td className="align-top">{bundle.classRoom.phase || '-'}</td>
        </tr>
        <tr>
          <td className="align-top">Semester</td>
          <td className="align-top">:</td>
          <td className="align-top">{bundle.semesterLabel}</td>
        </tr>
        <tr>
          <td className="align-top">Tahun Ajaran</td>
          <td className="align-top">:</td>
          <td className="tabular-nums align-top">{bundle.academicYearLabel}</td>
        </tr>
      </tbody>
    </table>
  </div>
);

export const ReportCardView: React.FC<ReportCardViewProps> = ({
  db,
  user,
  academicYearId: initialYearId,
  semesterId: initialSemId,
  onToast,
}) => {
  const settings = db.institution_settings;
  const authorizedClasses = useMemo(
    () => getAuthorizedClasses(user, db.classes, db.subjects, db.teacher_assignments),
    [user, db.classes, db.subjects, db.teacher_assignments]
  );
  const allowedClassIds = useMemo(
    () => getAllowedClassIdsForUser(user, db.classes, db.subjects, db.teacher_assignments),
    [user, db.classes, db.subjects, db.teacher_assignments]
  );

  const [classId, setClassId] = useState(authorizedClasses[0]?.id || '');
  const [yearId, setYearId] = useState(initialYearId);
  const [semId, setSemId] = useState(initialSemId);
  const [scope, setScope] = useState<'single' | 'all'>('single');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [mode, setMode] = useState<PrintMode>('lengkap');
  const [bundles, setBundles] = useState<StudentReportBundle[]>([]);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (authorizedClasses.length > 0 && !authorizedClasses.some((c) => c.id === classId)) {
      setClassId(authorizedClasses[0].id);
    }
  }, [authorizedClasses, classId]);

  const isClassAllowed = !classId || canUserAccessClass(user, classId, db.classes, db.subjects, db.teacher_assignments);
  const classRoom = authorizedClasses.find((c) => c.id === classId) || authorizedClasses[0];
  const classStudents = useMemo(
    () =>
      isClassAllowed
        ? db.students
            .filter((s) => s.classId === classId && s.isActive)
            .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'))
        : [],
    [db.students, classId, isClassAllowed]
  );

  const classSubjects = useMemo(
    () =>
      db.subjects
        .filter((s) => s.classId === classId && s.isActive)
        .sort((a, b) => a.orderIndex - b.orderIndex),
    [db.subjects, classId]
  );

  useEffect(() => {
    if (classStudents.length > 0 && !classStudents.some((s) => s.id === selectedStudentId)) {
      setSelectedStudentId(classStudents[0].id);
    } else if (classStudents.length === 0) {
      setSelectedStudentId('');
    }
  }, [classStudents, selectedStudentId]);

  useEffect(() => {
    let active = true;
    const loadBundles = async () => {
      if (!classId || classStudents.length === 0) {
        setBundles([]);
        return;
      }
      setLoading(true);
      const targets =
        scope === 'all' || mode === 'legger'
          ? classStudents
          : classStudents.filter((s) => s.id === (selectedStudentId || classStudents[0]?.id));
      const results = await Promise.all(
        targets.map((stu) => buildStudentReportBundle(db, stu, classId, yearId, semId))
      );
      if (active) {
        setBundles(results);
        setLoading(false);
      }
    };
    void loadBundles();
    return () => {
      active = false;
    };
  }, [db, classId, yearId, semId, scope, selectedStudentId, mode, classStudents]);

  const handleDownloadPdf = async () => {
    if (bundles.length === 0 || !classRoom) {
      onToast('error', 'Belum ada data siswa pada kelas ini.');
      return;
    }
    setDownloading(true);
    try {
      const yearLabel = db.academic_years.find((y) => y.id === yearId)?.label || '2026/2027';
      const semLabel = db.semesters.find((s) => s.id === semId)?.label || 'Ganjil';
      if (mode === 'legger') {
        await downloadLeggerPdf(bundles, classSubjects, classRoom, settings, yearLabel, semLabel);
        onToast('success', 'Legger PDF berhasil diunduh.');
      } else {
        const fname =
          bundles.length === 1
            ? `Rapor_${bundles[0].student.fullName.replace(/\s+/g, '_')}_${mode}.pdf`
            : `Rapor_Kelas_${classRoom.name.replace(/\s+/g, '_')}_${mode}.pdf`;
        await downloadReportCardPdf(bundles, settings, mode, fname);
        onToast('success', `Dokumen ${fname} berhasil diunduh.`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal membuat file PDF.');
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadExcel = () => {
    if (bundles.length === 0 || !classRoom) {
      onToast('error', 'Belum ada data siswa untuk diekspor.');
      return;
    }
    const yearLabel = db.academic_years.find((y) => y.id === yearId)?.label || '2026/2027';
    const semLabel = db.semesters.find((s) => s.id === semId)?.label || 'Ganjil';
    exportLeggerExcel(bundles, classSubjects, classRoom, yearLabel, semLabel);
    onToast('success', 'Legger Excel (.xlsx) berhasil diunduh.');
  };

  const handleDownloadAllGradesExcel = () => {
    exportAllClassesGradesExcel(db, semId, allowedClassIds);
    onToast(
      'success',
      user.role === 'operator'
        ? 'Rekap nilai seluruh kelas berhasil diekspor ke Excel.'
        : 'Rekap nilai kelas yang diampu berhasil diekspor ke Excel.'
    );
  };

  const marginStyle = { padding: `${settings.marginMm || 14}mm` };
  const paperClass = settings.paperSize === 'F4' ? 'paper-f4' : '';
  const dynamicPageSizeRule =
    settings.paperSize === 'F4'
      ? '@page { size: 215mm 330mm; margin: 0; }'
      : '@page { size: A4 portrait; margin: 0; }';
  const issuedDateLine = `${settings.reportDateCity || settings.city}, ${formatIndonesianDate(settings.reportDate)}`;

  const showP1 = mode === 'sampul' || mode === 'lengkap';
  const showP2 = mode === 'identitas' || mode === 'lengkap';
  const showP3 = mode === 'nilai' || mode === 'lengkap';
  const showP4 = mode === 'nilai' || mode === 'lengkap';
  const showP5 = mode === 'rekap' || mode === 'lengkap';

  if (user.role !== 'operator' && (authorizedClasses.length === 0 || !isClassAllowed)) {
    return (
      <div className="bg-white border border-red-200 rounded-md p-8 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-red-600 mx-auto" />
        <h1 className="text-base font-bold text-red-700">{ACCESS_DENIED_MESSAGE}</h1>
        <p className="text-sm text-slate-600">
          Akun guru Anda belum memiliki penugasan kelas atau tidak berhak mengakses rapor kelas tersebut. Hubungi Operator PKBM AN-NUR.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <style>{`@media print { ${dynamicPageSizeRule} }`}</style>
      {/* Control Toolbar (hidden when printing) */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Rapor Siswa &amp; Cetak Dokumen</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Format resmi 5 halaman sesuai template {settings.institutionName} ({settings.paperSize}, Margin {settings.marginMm} mm).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              disabled={bundles.length === 0 || mode === 'legger'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#22303C] hover:bg-slate-800 disabled:opacity-50 text-white rounded cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              Cetak Rapor
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading || bundles.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0D6EFD] hover:bg-[#0B5ED7] disabled:opacity-50 text-white rounded cursor-pointer whitespace-nowrap"
            >
              {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              {mode === 'legger' ? 'Unduh Legger PDF' : 'Unduh PDF'}
            </button>
            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={bundles.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0E7C3A] hover:bg-[#0B6630] disabled:opacity-50 text-white rounded cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Legger Excel
            </button>
            <button
              type="button"
              onClick={handleDownloadAllGradesExcel}
              disabled={authorizedClasses.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-50 rounded cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {user.role === 'operator' ? 'Ekspor Nilai Semua Kelas' : 'Ekspor Nilai Kelas'}
            </button>
          </div>
        </div>

        {/* Filters Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Kelas</label>
            <select value={classId} onChange={(e) => setClassId(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
              {authorizedClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tahun Ajaran</label>
            <select value={yearId} onChange={(e) => setYearId(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
              {db.academic_years.map((y) => <option key={y.id} value={y.id}>{y.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Semester</label>
            <select value={semId} onChange={(e) => setSemId(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
              {db.semesters.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cakupan Siswa</label>
            <select value={scope} onChange={(e) => setScope(e.target.value as 'single' | 'all')} disabled={mode === 'legger'} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white disabled:bg-slate-100">
              <option value="single">Satu Siswa</option>
              <option value="all">Seluruh Siswa ({classStudents.length})</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Pilih Siswa</label>
            <select value={selectedStudentId} onChange={(e) => setSelectedStudentId(e.target.value)} disabled={scope === 'all' || mode === 'legger'} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white disabled:bg-slate-100">
              {classStudents.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
            </select>
          </div>
        </div>

        {/* Print Mode Segmented Tabs */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          {[
            { id: 'lengkap' as const, label: 'Rapor Lengkap (5 Hal)' },
            { id: 'sampul' as const, label: '1. Sampul' },
            { id: 'identitas' as const, label: '2. Identitas' },
            { id: 'nilai' as const, label: '3–4. Nilai & Pendukung' },
            { id: 'rekap' as const, label: '5. Rekap Nilai' },
            { id: 'legger' as const, label: 'Legger Kelas' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                mode === m.id ? 'bg-white text-[#0D6EFD] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Preview / Printable Container */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-md p-12 text-center text-sm text-slate-500">
          Menyiapkan pratinjau dokumen...
        </div>
      ) : bundles.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-md p-12 text-center text-sm text-slate-500">
          <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          {db.classes.length === 0
            ? 'Belum ada data kelas dan siswa. Silakan tambahkan kelas serta siswa terlebih dahulu.'
            : 'Belum ada data siswa aktif pada kelas ini. Silakan tambahkan data siswa.'}
        </div>
      ) : mode === 'legger' ? (
        /* LEGGER TABLE PREVIEW */
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3 overflow-x-auto">
          <div className="text-center pb-2 border-b border-slate-200">
            <h2 className="text-base font-bold text-slate-900 uppercase">
              Legger Nilai - {settings.institutionName}
            </h2>
            <p className="text-xs text-slate-600">
              Kelas: {classRoom?.name} · Semester: {bundles[0]?.semesterLabel} · Tahun Ajaran: {bundles[0]?.academicYearLabel}
            </p>
          </div>
          <table className="w-full text-xs border-collapse border border-slate-300">
            <thead className="bg-[#22303C] text-white">
              <tr>
                <th className="border border-slate-300 py-2 px-2">No</th>
                <th className="border border-slate-300 py-2 px-2">NIS/NISN</th>
                <th className="border border-slate-300 py-2 px-2 text-left min-w-[180px]">Nama Siswa</th>
                {classSubjects.map((s) => (
                  <th key={s.id} className="border border-slate-300 py-2 px-2" title={s.name}>
                    {s.code || s.name.slice(0, 5)}
                  </th>
                ))}
                <th className="border border-slate-300 py-2 px-2">Total</th>
                <th className="border border-slate-300 py-2 px-2">Rata</th>
                <th className="border border-slate-300 py-2 px-2">S</th>
                <th className="border border-slate-300 py-2 px-2">I</th>
                <th className="border border-slate-300 py-2 px-2">A</th>
              </tr>
            </thead>
            <tbody>
              {bundles.map((b, i) => {
                const filled = b.rows.filter((r) => r.finalScore !== null).length;
                const avg = filled > 0 ? (b.totalScore / filled).toFixed(1) : '-';
                return (
                  <tr key={b.student.id} className="hover:bg-slate-50">
                    <td className="border border-slate-300 py-2 px-2 text-center tabular-nums">{i + 1}</td>
                    <td className="border border-slate-300 py-2 px-2 text-center tabular-nums">{b.student.nis}</td>
                    <td className="border border-slate-300 py-2 px-2 font-medium">{b.student.fullName}</td>
                    {b.rows.map((r) => (
                      <td key={r.number} className="border border-slate-300 py-2 px-2 text-center tabular-nums">
                        {r.finalScore ?? '-'}
                      </td>
                    ))}
                    <td className="border border-slate-300 py-2 px-2 text-center font-bold tabular-nums">{b.totalScore}</td>
                    <td className="border border-slate-300 py-2 px-2 text-center tabular-nums">{avg}</td>
                    <td className="border border-slate-300 py-2 px-2 text-center tabular-nums">{b.attendance.sick}</td>
                    <td className="border border-slate-300 py-2 px-2 text-center tabular-nums">{b.attendance.permit}</td>
                    <td className="border border-slate-300 py-2 px-2 text-center tabular-nums">{b.attendance.absent}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        /* 5-PAGE FORMAL REPORT CARD PREVIEW (Exact match to TEMPLATE RAPOT 1.pdf) */
        <div className="print-only-container overflow-x-auto pb-8">
          {bundles.map((bundle) => {
            const footerLeft = `${bundle.classRoom.name}_${bundle.student.fullName.toUpperCase()}_${bundle.student.nisn || bundle.student.nis}`;

            return (
              <React.Fragment key={bundle.student.id}>
                {/* =============== HALAMAN 1: SAMPUL =============== */}
                {showP1 && (
                  <section className={`report-page ${paperClass}`} style={marginStyle}>
                    {settings.showWatermark && (
                      <DiagonalTextWatermark text={settings.institutionName} />
                    )}

                    <div className="report-content-layer flex flex-col items-center justify-between flex-1 h-full text-center py-2">
                      {/* Top Header */}
                      <div className="flex flex-col items-center">
                        <img
                          src={settings.leftLogoUrl || PKBM_LOGO_PATH}
                          alt={`Logo ${settings.institutionName}`}
                          className="w-[82px] h-[82px] object-contain mb-2"
                        />
                        <div className="text-[11pt] font-bold uppercase tracking-wide">
                          {settings.ministryLine}
                        </div>
                      </div>

                      {/* Title */}
                      <div className="my-2 space-y-1">
                        <div className="text-[16pt] font-bold uppercase tracking-wide leading-snug">
                          LAPORAN HASIL BELAJAR
                        </div>
                        <div className="text-[15pt] font-bold uppercase tracking-wide leading-snug">
                          {settings.programTitle}
                        </div>
                        <div className="text-[15pt] font-bold uppercase leading-snug">
                          ({settings.institutionName})
                        </div>
                      </div>

                      {/* Center Large Emblem */}
                      <img
                        src={settings.coverLogoUrl || PKBM_LOGO_PATH}
                        alt={`Lambang ${settings.institutionName}`}
                        className="w-[184px] h-[184px] object-contain my-2"
                      />

                      {/* Student Identity Block */}
                      <div className="w-full max-w-[500px] text-left my-2">
                        <table className="w-full text-[11.5pt] font-bold leading-[1.9]">
                          <tbody>
                            <tr>
                              <td className="w-[130px]">NAMA</td>
                              <td className="w-[18px]">:</td>
                              <td className="uppercase">{bundle.student.fullName}</td>
                            </tr>
                            <tr>
                              <td>NIS</td>
                              <td>:</td>
                              <td className="tabular-nums">{bundle.student.nis}</td>
                            </tr>
                            <tr>
                              <td>NISN</td>
                              <td>:</td>
                              <td className="tabular-nums">{bundle.student.nisn || '-'}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>

                      {/* Bottom Institution Block */}
                      <div className="space-y-0.5 text-[12pt] font-bold uppercase pt-2">
                        <div className="text-[13.5pt]">{settings.institutionName}</div>
                        <div>{settings.city}</div>
                        <div>PROVINSI {settings.province}</div>
                        <div className="text-[9.5pt] font-normal normal-case pt-1.5 text-slate-600">
                          Semester {bundle.semesterLabel} · Tahun Ajaran {bundle.academicYearLabel}
                        </div>
                      </div>
                    </div>
                  </section>
                )}

                {/* =============== HALAMAN 2: IDENTITAS PESERTA DIDIK =============== */}
                {showP2 && (
                  <section className={`report-page ${paperClass}`} style={marginStyle}>
                    {settings.showWatermark && (
                      <>
                        <DiagonalTextWatermark text={settings.institutionName} />
                        <img
                          src={settings.coverLogoUrl || PKBM_LOGO_PATH}
                          alt=""
                          aria-hidden="true"
                          className="report-watermark-center"
                        />
                      </>
                    )}
                    <div className="report-content-layer flex-1 flex flex-col justify-between">
                      <div>
                        <ReportKopHeader settings={settings} />
                        <h2 className="text-center text-[12.5pt] font-bold uppercase tracking-wide my-5">
                          IDENTITAS PESERTA DIDIK
                        </h2>
                        <table className="w-full text-[10pt] leading-[1.68]">
                          <tbody>
                            {[
                              ['1.', 'Nama Peserta Didik', bundle.student.fullName.toUpperCase()],
                              ['2.', 'NIS', bundle.student.nis],
                              ['3.', 'NISN', bundle.student.nisn || '-'],
                              ['4.', 'Tempat Tanggal Lahir', formatBirthInfo(bundle.student.birthPlace, bundle.student.birthDate)],
                              ['5.', 'Jenis Kelamin', bundle.student.gender === 'L' ? 'Laki-laki' : 'Perempuan'],
                              ['6.', 'Agama', bundle.student.religion || 'Islam'],
                              ['7.', 'Status dalam Keluarga', bundle.student.familyStatus || 'Anak Kandung'],
                              ['8.', 'Anak ke', bundle.student.childOrder || '-'],
                              ['9.', 'Alamat Peserta Didik', bundle.student.address || '-'],
                              ['10.', 'Nomor Telepon Rumah/HP', bundle.student.phone || '-'],
                              ['11.', 'Sekolah Asal', bundle.student.previousSchool || '-'],
                              ['12.', 'Diterima di satuan pendidikan ini', ''],
                              ['', 'a. Di kelas', bundle.classRoom.name],
                              ['', 'b. Pada tanggal', formatIndonesianDate(bundle.student.acceptedDate)],
                              ['13.', 'Nama Orang Tua', ''],
                              ['', 'a. Ayah', bundle.student.fatherName || '-'],
                              ['', 'b. Ibu', bundle.student.motherName || '-'],
                              ['14.', 'Alamat Orang Tua', bundle.student.parentAddress || bundle.student.address || '-'],
                              ['15.', 'Pekerjaan Orang Tua', ''],
                              ['', 'a. Ayah', bundle.student.fatherJob || '-'],
                              ['', 'b. Ibu', bundle.student.motherJob || '-'],
                              ['16.', 'Nama Wali Siswa', bundle.student.guardianName || '-'],
                              ['', 'Pekerjaan Wali', bundle.student.guardianJob || '-'],
                              ['', 'Alamat Wali Siswa', bundle.student.guardianAddress || '-'],
                            ].map(([num, label, val], i) => (
                              <tr key={i}>
                                <td className="w-[26px] align-top">{num}</td>
                                <td className="w-[225px] align-top">{label}</td>
                                <td className="w-[14px] align-top">:</td>
                                <td className="align-top">{val}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>

                        {/* Bottom Signature + QR + Foto 3x4 */}
                        <div className="mt-10 grid grid-cols-12 items-end gap-4 text-[10pt]">
                          <div className="col-span-3 flex items-end">
                            {settings.showQrCode && bundle.qrDataUrl && (
                              <img src={bundle.qrDataUrl} alt="QR Code Validasi" className="w-[86px] h-[86px] object-contain" />
                            )}
                          </div>
                          <div className="col-span-4 flex justify-center">
                            {bundle.student.photoUrl ? (
                              <img src={bundle.student.photoUrl} alt="Foto 3x4" className="w-[30mm] h-[40mm] object-cover border border-[#111]" />
                            ) : (
                              <div className="w-[30mm] h-[40mm] border border-[#111] flex items-center justify-center text-center text-[9pt] text-slate-600">
                                Foto<br />3x4
                              </div>
                            )}
                          </div>
                          <div className="col-span-5 leading-[1.45]">
                            <div>{issuedDateLine}</div>
                            <div>Kepala {settings.programShort || 'PKBM'}</div>
                            <div className="h-[64px]" />
                            <div className="font-bold uppercase">{settings.principalName}</div>
                            <div>NIP. {settings.principalNip || '-'}</div>
                          </div>
                        </div>
                      </div>

                      <div className="pt-4 flex items-center justify-between text-[8pt] text-slate-700 border-t border-transparent">
                        <span>{footerLeft}</span>
                        <span>Halaman 2</span>
                      </div>
                    </div>
                  </section>
                )}

                {/* =============== HALAMAN 3: CAPAIAN HASIL BELAJAR =============== */}
                {showP3 && (
                  <section className={`report-page ${paperClass}`} style={marginStyle}>
                    {settings.showWatermark && (
                      <>
                        <DiagonalTextWatermark text={settings.institutionName} />
                        <img
                          src={settings.coverLogoUrl || PKBM_LOGO_PATH}
                          alt=""
                          aria-hidden="true"
                          className="report-watermark-center"
                        />
                      </>
                    )}
                    <div className="report-content-layer flex-1 flex flex-col justify-between">
                      <div>
                        <ReportKopHeader settings={settings} />
                        <StudentMetaHeader bundle={bundle} settings={settings} />
                        <h2 className="text-center text-[11.5pt] font-bold uppercase tracking-wide mb-3">
                          CAPAIAN HASIL BELAJAR
                        </h2>
                        <table className="report-table">
                          <thead>
                            <tr>
                              <th className="w-[32px]">No</th>
                              <th className="w-[185px]">Mata Pelajaran</th>
                              <th className="w-[64px]">Nilai Akhir</th>
                              <th>Capaian Kompetensi</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bundle.rows.map((row) => (
                              <tr key={row.number}>
                                <td className="text-center tabular-nums">{row.number}</td>
                                <td>
                                  <div>{row.subjectName}</div>
                                  {row.parentLabel && (
                                    <div className="text-[7.5pt] text-slate-500">{row.parentLabel}</div>
                                  )}
                                </td>
                                <td className="text-center font-semibold tabular-nums align-middle">
                                  {row.finalScore !== null ? row.finalScore : ''}
                                </td>
                                <td className="text-[8.5pt] leading-[1.35] text-justify">
                                  {row.competency}
                                </td>
                              </tr>
                            ))}
                            <tr>
                              <td colSpan={2} className="font-bold py-1.5 px-2">Jumlah</td>
                              <td className="text-center font-bold tabular-nums py-1.5">
                                {bundle.totalScore}
                              </td>
                              <td />
                            </tr>
                          </tbody>
                        </table>
                      </div>

                      <div className="pt-4 flex items-center justify-between text-[8pt] text-slate-700">
                        <span>{footerLeft}</span>
                        <span>Halaman 3</span>
                      </div>
                    </div>
                  </section>
                )}

                {/* =============== HALAMAN 4: DATA PENDUKUNG RAPOR =============== */}
                {showP4 && (
                  <section className={`report-page ${paperClass}`} style={marginStyle}>
                    {settings.showWatermark && (
                      <>
                        <DiagonalTextWatermark text={settings.institutionName} />
                        <img
                          src={settings.coverLogoUrl || PKBM_LOGO_PATH}
                          alt=""
                          aria-hidden="true"
                          className="report-watermark-center"
                        />
                      </>
                    )}
                    <div className="report-content-layer flex-1 flex flex-col justify-between">
                      <div className="space-y-4">
                        {/* Ekstrakurikuler */}
                        <div>
                          <h3 className="text-[10pt] font-bold mb-1">Ekstrakurikuler</h3>
                          <table className="report-table">
                            <thead>
                              <tr>
                                <th className="w-[34px]">No</th>
                                <th className="w-[210px]">Kegiatan Ekstrakurikuler</th>
                                <th className="w-[90px]">Nilai</th>
                                <th>Keterangan</th>
                              </tr>
                            </thead>
                            <tbody>
                              {bundle.extracurriculars.length > 0
                                ? bundle.extracurriculars.map((e, idx) => (
                                    <tr key={idx}>
                                      <td className="text-center tabular-nums">{idx + 1}</td>
                                      <td>{e.name}</td>
                                      <td className="text-center">{e.predicate}</td>
                                      <td>{e.description}</td>
                                    </tr>
                                  ))
                                : [1, 2].map((n) => (
                                    <tr key={n} className="h-[26px]">
                                      <td className="text-center">{n}</td>
                                      <td />
                                      <td />
                                      <td />
                                    </tr>
                                  ))}
                            </tbody>
                          </table>
                        </div>

                        {/* Prestasi */}
                        <div>
                          <h3 className="text-[10pt] font-bold mb-1">Prestasi</h3>
                          <table className="report-table">
                            <thead>
                              <tr>
                                <th className="w-[34px]">No</th>
                                <th className="w-[210px]">Jenis Prestasi</th>
                                <th>Keterangan</th>
                              </tr>
                            </thead>
                            <tbody>
                              {bundle.achievements.length > 0
                                ? bundle.achievements.map((a, idx) => (
                                    <tr key={a.id}>
                                      <td className="text-center tabular-nums">{idx + 1}</td>
                                      <td>{a.type}</td>
                                      <td>{a.level ? `${a.level} - ` : ''}{a.description}</td>
                                    </tr>
                                  ))
                                : [1, 2, 3].map((n) => (
                                    <tr key={n} className="h-[26px]">
                                      <td className="text-center">{n}</td>
                                      <td />
                                      <td />
                                    </tr>
                                  ))}
                            </tbody>
                          </table>
                        </div>

                        {/* Ketidakhadiran */}
                        <div>
                          <h3 className="text-[10pt] font-bold mb-1">Ketidakhadiran</h3>
                          <table className="report-table">
                            <tbody>
                              <tr>
                                <td className="w-[244px] font-semibold">Sakit</td>
                                <td className="w-[90px] text-center tabular-nums">{bundle.attendance.sick}</td>
                                <td>Hari</td>
                              </tr>
                              <tr>
                                <td className="font-semibold">Izin</td>
                                <td className="text-center tabular-nums">{bundle.attendance.permit}</td>
                                <td>Hari</td>
                              </tr>
                              <tr>
                                <td className="font-semibold">Alpa</td>
                                <td className="text-center tabular-nums">{bundle.attendance.absent}</td>
                                <td>Hari</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>

                        {/* Catatan Wali Kelas */}
                        <div>
                          <h3 className="text-[10pt] font-bold mb-1">Catatan Wali Kelas</h3>
                          <div className="border border-[#111] min-h-[58px] p-2 text-[9.5pt] leading-relaxed">
                            {bundle.teacherNote?.note || ''}
                          </div>
                        </div>

                        {/* Tanggapan Orang Tua/Wali */}
                        <div>
                          <h3 className="text-[10pt] font-bold mb-1">Tanggapan Orang Tua/Wali</h3>
                          <div className="border border-[#111] min-h-[58px] p-2 text-[9.5pt] leading-relaxed">
                            {bundle.teacherNote?.parentResponse || ''}
                          </div>
                        </div>

                        {/* Tanda Tangan Halaman 4 */}
                        <div className="pt-4 grid grid-cols-12 text-[9.5pt] leading-[1.45] gap-2">
                          <div className="col-span-5">
                            <div>Orang Tua/Wali</div>
                            <div className="h-[54px]" />
                            <div className="w-[150px] border-b border-[#111]" />
                          </div>
                          <div className="col-span-2" />
                          <div className="col-span-5">
                            <div>{issuedDateLine}</div>
                            <div>Wali Kelas</div>
                            <div className="h-[54px]" />
                            <div className="font-bold uppercase">{bundle.homeroomTeacherName}</div>
                            <div>NIP. {bundle.homeroomTeacherNip || '-'}</div>
                          </div>
                        </div>

                        <div className="pt-4 grid grid-cols-12 items-start text-[9.5pt] leading-[1.45]">
                          <div className="col-span-4 flex items-start pt-2">
                            {settings.showQrCode && bundle.qrDataUrl && (
                              <img src={bundle.qrDataUrl} alt="QR Code Validasi" className="w-[78px] h-[78px] object-contain" />
                            )}
                          </div>
                          <div className="col-span-4 text-center">
                            <div>Mengetahui</div>
                            <div>Kepala {settings.programShort || 'PKBM'}</div>
                            <div className="h-[54px]" />
                            <div className="font-bold uppercase">{settings.principalName}</div>
                            <div>NIP. {settings.principalNip || '-'}</div>
                          </div>
                          <div className="col-span-4" />
                        </div>
                      </div>

                      <div className="pt-4 flex items-center justify-between text-[8pt] text-slate-700">
                        <span>{footerLeft}</span>
                        <span>Halaman 4</span>
                      </div>
                    </div>
                  </section>
                )}

                {/* =============== HALAMAN 5: REKAP CAPAIAN HASIL BELAJAR =============== */}
                {showP5 && (
                  <section className={`report-page ${paperClass}`} style={marginStyle}>
                    {settings.showWatermark && (
                      <>
                        <DiagonalTextWatermark text={settings.institutionName} />
                        <img
                          src={settings.coverLogoUrl || PKBM_LOGO_PATH}
                          alt=""
                          aria-hidden="true"
                          className="report-watermark-center"
                        />
                      </>
                    )}
                    <div className="report-content-layer flex-1 flex flex-col justify-between">
                      <div>
                        <ReportKopHeader settings={settings} />
                        <StudentMetaHeader bundle={bundle} settings={settings} />
                        <h2 className="text-center text-[11.5pt] font-bold uppercase tracking-wide mb-3">
                          CAPAIAN HASIL BELAJAR
                        </h2>
                        <table className="report-table">
                          <thead>
                            <tr>
                              <th className="w-[42px]">No</th>
                              <th>Mata Pelajaran</th>
                              <th className="w-[90px]">Nilai Akhir</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bundle.rows.map((row) => (
                              <tr key={row.number}>
                                <td className="text-center tabular-nums">{row.number}</td>
                                <td>{row.subjectName}</td>
                                <td className="text-center font-semibold tabular-nums">
                                  {row.finalScore !== null ? row.finalScore : ''}
                                </td>
                              </tr>
                            ))}
                            <tr>
                              <td colSpan={2} className="font-bold py-2 px-2">Jumlah</td>
                              <td className="text-center font-bold tabular-nums py-2">
                                {bundle.totalScore}
                              </td>
                            </tr>
                          </tbody>
                        </table>

                        {/* 3-Column Signature Row */}
                        <div className="mt-10 grid grid-cols-12 items-start text-[9.5pt] leading-[1.45]">
                          <div className="col-span-5">
                            <div>Mengetahui</div>
                            <div>Kepala {settings.programShort || 'PKBM'}</div>
                            <div className="h-[68px]" />
                            <div className="font-bold uppercase">{settings.principalName}</div>
                            <div>NIP. {settings.principalNip || '-'}</div>
                          </div>
                          <div className="col-span-2 flex justify-center pt-4">
                            {settings.showQrCode && bundle.qrDataUrl && (
                              <img src={bundle.qrDataUrl} alt="QR Code Validasi" className="w-[82px] h-[82px] object-contain" />
                            )}
                          </div>
                          <div className="col-span-5 pl-6">
                            <div>{issuedDateLine}</div>
                            <div>Wali Kelas</div>
                            <div className="h-[68px]" />
                            <div className="font-bold uppercase">{bundle.homeroomTeacherName}</div>
                            <div>NIP. {bundle.homeroomTeacherNip || '-'}</div>
                          </div>
                        </div>
                      </div>

                      <div className="pt-4 flex items-center justify-between text-[8pt] text-slate-700">
                        <span>{footerLeft}</span>
                        <span>Halaman 5</span>
                      </div>
                    </div>
                  </section>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
};
