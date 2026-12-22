import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Download,
  Edit3,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  Achievement,
  AttendanceRecord,
  Cocurricular,
  ERaporDatabase,
  SafeUser,
  Student,
  TeacherNote,
} from '../types';
import { generateId } from '../utils/crypto';
import {
  computeSubjectGradeSummaries,
  evaluateSubmissionReadiness,
  SUBMISSION_STATUS_LABEL,
} from '../utils/grading';
import {
  ACCESS_DENIED_MESSAGE,
  canUserAccessClass,
  getAuthorizedClasses,
} from '../utils/access';
import { exportStudentsExcel, parseStudentsExcelFile } from '../utils/pdfExport';

interface CommonProps {
  db: ERaporDatabase;
  user: SafeUser;
  academicYearId: string;
  semesterId: string;
  onSaveCollection: <K extends keyof ERaporDatabase>(
    key: K,
    data: ERaporDatabase[K],
    logAction?: string,
    logDetail?: string
  ) => Promise<void>;
  onAutoSaveCollection?: <K extends keyof ERaporDatabase>(
    key: K,
    data: ERaporDatabase[K],
    logAction?: string,
    logDetail?: string,
    delayMs?: number
  ) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

// ============================================================================
// A. DATA SISWA
// ============================================================================
export const StudentsView: React.FC<CommonProps> = ({
  db,
  user,
  onSaveCollection,
  onToast,
}) => {
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const emptyForm: Omit<Student, 'id'> = {
    nis: '',
    nisn: '',
    fullName: '',
    gender: 'L',
    birthPlace: 'Tasikmalaya',
    birthDate: '2014-01-01',
    religion: 'Islam',
    familyStatus: 'Anak Kandung',
    childOrder: 'I',
    address: '',
    phone: '',
    previousSchool: '',
    acceptedDate: new Date().toISOString().slice(0, 10),
    fatherName: '',
    motherName: '',
    parentAddress: '',
    fatherJob: '',
    motherJob: '',
    guardianName: '-',
    guardianJob: '-',
    guardianAddress: '-',
    classId: db.classes[0]?.id || '',
    entryYear: '2026',
    photoUrl: '',
    isActive: true,
  };
  const [form, setForm] = useState<Omit<Student, 'id'>>(emptyForm);

  const visibleClasses = useMemo(
    () => getAuthorizedClasses(user, db.classes, db.subjects, db.teacher_assignments),
    [user, db.classes, db.subjects, db.teacher_assignments]
  );
  const visibleClassIds = useMemo(
    () => new Set(visibleClasses.map((c) => c.id)),
    [visibleClasses]
  );

  const authorizedStudents = useMemo(
    () => db.students.filter((s) => user.role === 'operator' || visibleClassIds.has(s.classId)),
    [db.students, user.role, visibleClassIds]
  );

  const filtered = authorizedStudents
    .filter((s) => (classFilter === 'all' ? true : s.classId === classFilter))
    .filter((s) =>
      `${s.fullName} ${s.nis} ${s.nisn}`.toLowerCase().includes(search.trim().toLowerCase())
    )
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));

  const openAdd = () => {
    setEditing(null);
    setForm({ ...emptyForm, classId: classFilter !== 'all' ? classFilter : db.classes[0]?.id || '' });
    setModalOpen(true);
  };

  const openEdit = (s: Student) => {
    setEditing(s);
    const { id: _id, ...rest } = s;
    setForm(rest);
    setModalOpen(true);
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 400 * 1024) {
      onToast('error', 'Ukuran foto maksimal 400 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm((prev) => ({ ...prev, photoUrl: String(reader.result || '') }));
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nis.trim() || !form.fullName.trim() || !form.classId) {
      onToast('error', 'NIS, Nama Lengkap, dan Kelas wajib diisi.');
      return;
    }
    if (!canUserAccessClass(user, form.classId, db.classes, db.subjects, db.teacher_assignments)) {
      onToast('error', ACCESS_DENIED_MESSAGE);
      return;
    }
    const nextList = editing
      ? db.students.map((s) =>
          s.id === editing.id
            ? { ...form, id: editing.id, fullName: form.fullName.trim().toUpperCase(), nis: form.nis.trim() }
            : s
        )
      : [
          ...db.students,
          {
            ...form,
            id: generateId('stu'),
            fullName: form.fullName.trim().toUpperCase(),
            nis: form.nis.trim(),
          },
        ];

    await onSaveCollection(
      'students',
      nextList,
      editing ? 'Edit Siswa' : 'Tambah Siswa',
      `${form.fullName.trim().toUpperCase()} (NIS: ${form.nis.trim()})`
    );
    setModalOpen(false);
    onToast('success', editing ? 'Data siswa berhasil diperbarui.' : 'Siswa baru berhasil ditambahkan.');
  };

  const handleDelete = async (stu: Student) => {
    await onSaveCollection(
      'students',
      db.students.filter((s) => s.id !== stu.id),
      'Hapus Siswa',
      `${stu.fullName} (NIS: ${stu.nis})`
    );
    onToast('success', `Data siswa ${stu.fullName} dihapus.`);
  };

  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseStudentsExcelFile(
        file,
        db.classes,
        db.classes[0]?.id || ''
      );
      if (parsed.length === 0) {
        onToast('error', 'Tidak ada baris valid ditemukan di file Excel (pastikan kolom NIS dan Nama Lengkap terisi).');
        return;
      }
      const added: Student[] = parsed.map((p) => ({
        ...emptyForm,
        ...p,
        id: generateId('stu'),
      }));
      await onSaveCollection(
        'students',
        [...db.students, ...added],
        'Impor Excel Siswa',
        `Mengimpor ${added.length} siswa dari ${file.name}`
      );
      onToast('success', `Berhasil mengimpor ${added.length} data siswa.`);
    } catch {
      onToast('error', 'Gagal membaca file Excel. Gunakan format .xlsx hasil ekspor.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Data Siswa</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Kelola biodata peserta didik lengkap beserta impor dan ekspor Excel.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleImportExcel}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Impor Excel
          </button>
          <button
            type="button"
            onClick={() => exportStudentsExcel(filtered, db.classes)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor Excel
          </button>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Tambah Siswa
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama, NIS, atau NISN..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
          />
        </div>
        <select
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          aria-label="Filter kelas siswa"
          className="px-3 py-2 text-sm border border-slate-300 rounded bg-white outline-none focus:border-[#0D6EFD] cursor-pointer"
        >
          <option value="all">Semua Kelas ({authorizedStudents.length})</option>
          {visibleClasses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      <div className="overflow-x-auto border border-slate-200 rounded">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
            <tr>
              <th className="py-2.5 px-3 w-10 text-center">No</th>
              <th className="py-2.5 px-3">NIS / NISN</th>
              <th className="py-2.5 px-3 min-w-[200px]">Nama Lengkap</th>
              <th className="py-2.5 px-3 text-center">L/P</th>
              <th className="py-2.5 px-3">Kelas</th>
              <th className="py-2.5 px-3">Orang Tua</th>
              <th className="py-2.5 px-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-slate-500">
                  {db.students.length === 0
                    ? db.classes.length === 0
                      ? 'Belum ada data kelas dan siswa. Silakan tambahkan data kelas terlebih dahulu di menu Pengaturan → Data Kelas.'
                      : 'Belum ada data siswa. Silakan tambahkan data siswa.'
                    : 'Tidak ada data siswa yang cocok dengan pencarian.'}
                </td>
              </tr>
            ) : (
              filtered.map((s, idx) => {
                const cls = db.classes.find((c) => c.id === s.classId);
                return (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 text-center tabular-nums text-slate-500">{idx + 1}</td>
                    <td className="py-2.5 px-3 tabular-nums">
                      <div className="text-slate-900 font-medium">{s.nis}</div>
                      <div className="text-xs text-slate-400">{s.nisn || '-'}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2.5">
                        {s.photoUrl ? (
                          <img src={s.photoUrl} alt={s.fullName} className="w-8 h-10 object-cover rounded border border-slate-200 shrink-0" />
                        ) : (
                          <div className="w-8 h-10 bg-slate-100 rounded border border-slate-200 flex items-center justify-center text-[10px] text-slate-400 shrink-0">
                            {s.fullName.slice(0, 2)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{s.fullName}</div>
                          <div className="text-xs text-slate-500 truncate">{s.birthPlace}, {s.birthDate}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-center">{s.gender}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">{cls?.name || '-'}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">
                      <div>Ayah: {s.fatherName || '-'}</div>
                      <div>Ibu: {s.motherName || '-'}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          aria-label={`Edit ${s.fullName}`}
                          className="p-1.5 text-slate-600 hover:text-[#0D6EFD] hover:bg-blue-50 rounded cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(s)}
                          aria-label={`Hapus ${s.fullName}`}
                          className="p-1.5 text-slate-600 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Student Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
          <div role="dialog" aria-modal="true" className="bg-white border border-slate-200 rounded-md w-full max-w-3xl max-h-[90vh] flex flex-col shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900">
                {editing ? 'Edit Data Siswa' : 'Tambah Siswa Baru'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Tutup dialog" className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="overflow-y-auto p-5 space-y-4">
              {db.classes.length === 0 && (
                <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900">
                  Belum ada data kelas. Silakan tambahkan kelas terlebih dahulu melalui menu <strong>Pengaturan → Data Kelas</strong> sebelum menambah siswa.
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">NIS *</label>
                  <input type="text" required value={form.nis} onChange={(e) => setForm({ ...form, nis: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">NISN</label>
                  <input type="text" value={form.nisn} onChange={(e) => setForm({ ...form, nisn: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kelas *</label>
                  <select required disabled={visibleClasses.length === 0} value={form.classId} onChange={(e) => setForm({ ...form, classId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white disabled:bg-slate-100 outline-none focus:border-[#0D6EFD]">
                    {visibleClasses.length === 0 ? (
                      <option value="">-- Belum ada kelas --</option>
                    ) : (
                      visibleClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)
                    )}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap *</label>
                  <input type="text" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Kelamin</label>
                  <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value as 'L' | 'P' })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white outline-none focus:border-[#0D6EFD]">
                    <option value="L">Laki-laki (L)</option>
                    <option value="P">Perempuan (P)</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tempat Lahir</label>
                  <input type="text" value={form.birthPlace} onChange={(e) => setForm({ ...form, birthPlace: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Lahir</label>
                  <input type="date" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Agama</label>
                  <input type="text" value={form.religion} onChange={(e) => setForm({ ...form, religion: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tahun Masuk</label>
                  <input type="text" value={form.entryYear} onChange={(e) => setForm({ ...form, entryYear: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Alamat Peserta Didik</label>
                  <input type="text" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor Telepon / HP</label>
                  <input type="text" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Ayah</label>
                  <input type="text" value={form.fatherName} onChange={(e) => setForm({ ...form, fatherName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Pekerjaan Ayah</label>
                  <input type="text" value={form.fatherJob} onChange={(e) => setForm({ ...form, fatherJob: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Ibu</label>
                  <input type="text" value={form.motherName} onChange={(e) => setForm({ ...form, motherName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Pekerjaan Ibu</label>
                  <input type="text" value={form.motherJob} onChange={(e) => setForm({ ...form, motherJob: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Sekolah Asal</label>
                  <input type="text" value={form.previousSchool} onChange={(e) => setForm({ ...form, previousSchool: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Foto Siswa 3x4 (Maks. 400 KB)</label>
                  <input type="file" accept="image/*" onChange={handlePhotoUpload} className="w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-xs file:font-medium file:bg-slate-100 file:text-slate-700" />
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-sm text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                  Batal
                </button>
                <button type="submit" disabled={db.classes.length === 0} className="px-4 py-2 text-sm font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
                  Simpan Siswa
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// B. ABSENSI SISWA
// ============================================================================
export const AttendanceView: React.FC<CommonProps> = ({
  db,
  user,
  academicYearId,
  semesterId,
  onSaveCollection,
  onAutoSaveCollection,
  onToast,
}) => {
  const authorizedClasses = useMemo(
    () => getAuthorizedClasses(user, db.classes, db.subjects, db.teacher_assignments),
    [user, db.classes, db.subjects, db.teacher_assignments]
  );
  const [classId, setClassId] = useState(authorizedClasses[0]?.id || '');

  useEffect(() => {
    if (!authorizedClasses.some((c) => c.id === classId)) {
      setClassId(authorizedClasses[0]?.id || '');
    }
  }, [authorizedClasses, classId]);

  const classStudents = useMemo(
    () => db.students.filter((s) => s.classId === classId && s.isActive).sort((a, b) => a.fullName.localeCompare(b.fullName, 'id')),
    [db.students, classId]
  );

  const [draft, setDraft] = useState<Record<string, { sick: string; permit: string; absent: string }>>({});

  const getRow = (stuId: string, override?: Record<string, { sick: string; permit: string; absent: string }>) => {
    const src = override || draft;
    if (src[stuId]) return src[stuId];
    const ex = db.attendance.find((a) => a.studentId === stuId && a.classId === classId && a.semesterId === semesterId);
    return {
      sick: String(ex?.sick ?? 0),
      permit: String(ex?.permit ?? 0),
      absent: String(ex?.absent ?? 0),
    };
  };

  const buildRecords = (override?: Record<string, { sick: string; permit: string; absent: string }>): AttendanceRecord[] => {
    const now = new Date().toISOString();
    const preserved = db.attendance.filter((a) => !(a.classId === classId && a.semesterId === semesterId));
    const nextRecords: AttendanceRecord[] = classStudents.map((stu) => {
      const r = getRow(stu.id, override);
      return {
        id: `${stu.id}__${classId}__${semesterId}`,
        studentId: stu.id,
        classId,
        academicYearId,
        semesterId,
        sick: Math.max(0, Number(r.sick) || 0),
        permit: Math.max(0, Number(r.permit) || 0),
        absent: Math.max(0, Number(r.absent) || 0),
        updatedAt: now,
      };
    });
    return [...preserved, ...nextRecords];
  };

  const handleSave = async () => {
    if (!classId) return;
    const clsName = db.classes.find((c) => c.id === classId)?.name || '';
    await onSaveCollection('attendance', buildRecords(), 'Simpan Absensi', `Kelas ${clsName}`);
    setDraft({});
    onToast('success', 'Rekap absensi siswa berhasil disimpan dan otomatis tampil di rapor.');
  };

  const totals = classStudents.reduce(
    (acc, stu) => {
      const r = getRow(stu.id);
      acc.sick += Number(r.sick) || 0;
      acc.permit += Number(r.permit) || 0;
      acc.absent += Number(r.absent) || 0;
      return acc;
    },
    { sick: 0, permit: 0, absent: 0 }
  );

  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Absensi Siswa</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Rekap ketidakhadiran Sakit, Izin, dan Alpa otomatis masuk ke Halaman 4 Rapor.
          </p>
        </div>
        {authorizedClasses.length > 0 && (
          <select
            value={classId}
            onChange={(e) => {
              setClassId(e.target.value);
              setDraft({});
            }}
            aria-label="Pilih kelas absensi"
            className="px-3 py-2 text-sm border border-slate-300 rounded bg-white outline-none focus:border-[#0D6EFD] cursor-pointer"
          >
            {authorizedClasses.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        )}
      </div>

      {db.classes.length === 0 ? (
        <div className="py-10 text-center border border-dashed border-slate-200 rounded text-sm text-slate-500">
          Belum ada data kelas. Silakan tambahkan kelas dan siswa terlebih dahulu.
        </div>
      ) : classStudents.length === 0 ? (
        <div className="py-10 text-center border border-dashed border-slate-200 rounded text-sm text-slate-500">
          Belum ada data siswa aktif pada kelas ini. Silakan tambahkan data siswa.
        </div>
      ) : (
        <>
          <div className="overflow-x-auto border border-slate-200 rounded">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                <tr>
                  <th className="py-2.5 px-3 w-10 text-center">No</th>
                  <th className="py-2.5 px-3 min-w-[220px]">Nama Siswa</th>
                  <th className="py-2.5 px-3 w-28 text-center">Sakit (Hari)</th>
                  <th className="py-2.5 px-3 w-28 text-center">Izin (Hari)</th>
                  <th className="py-2.5 px-3 w-28 text-center">Alpa (Hari)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {classStudents.map((stu, idx) => {
                  const r = getRow(stu.id);
                  return (
                    <tr key={stu.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 text-center tabular-nums text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 font-medium text-slate-900">{stu.fullName}</td>
                      {(['sick', 'permit', 'absent'] as const).map((field) => (
                        <td key={field} className="py-2 px-3">
                          <input
                            type="number"
                            min={0}
                            aria-label={`${field} ${stu.fullName}`}
                            value={r[field]}
                            onChange={(e) => {
                              const nextDraft = {
                                ...draft,
                                [stu.id]: { ...r, [field]: e.target.value },
                              };
                              setDraft(nextDraft);
                              if (onAutoSaveCollection && classId) {
                                onAutoSaveCollection('attendance', buildRecords(nextDraft));
                              }
                            }}
                            className="w-full px-2 py-1.5 text-sm text-center tabular-nums border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
                <tr className="bg-slate-50 font-semibold text-xs">
                  <td colSpan={2} className="py-2.5 px-3 text-right text-slate-700">Total Rekap Kelas</td>
                  <td className="py-2.5 px-3 text-center tabular-nums text-blue-700">{totals.sick} Hari</td>
                  <td className="py-2.5 px-3 text-center tabular-nums text-amber-700">{totals.permit} Hari</td>
                  <td className="py-2.5 px-3 text-center tabular-nums text-red-700">{totals.absent} Hari</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] hover:bg-[#0B5ED7] text-white text-sm font-medium rounded cursor-pointer"
            >
              <Save className="w-4 h-4" />
              Simpan Absensi
            </button>
          </div>
        </>
      )}
    </div>
  );
};

// ============================================================================
// C. CATATAN WALI KELAS
// ============================================================================
export const TeacherNotesView: React.FC<CommonProps> = ({
  db,
  user,
  academicYearId,
  semesterId,
  onSaveCollection,
  onAutoSaveCollection,
  onToast,
}) => {
  const authorizedClasses = useMemo(
    () => getAuthorizedClasses(user, db.classes, db.subjects, db.teacher_assignments),
    [user, db.classes, db.subjects, db.teacher_assignments]
  );
  const [classId, setClassId] = useState(authorizedClasses[0]?.id || '');

  useEffect(() => {
    if (!authorizedClasses.some((c) => c.id === classId)) {
      setClassId(authorizedClasses[0]?.id || '');
    }
  }, [authorizedClasses, classId]);

  const classStudents = useMemo(
    () => db.students.filter((s) => s.classId === classId && s.isActive).sort((a, b) => a.fullName.localeCompare(b.fullName, 'id')),
    [db.students, classId]
  );
  const [draft, setDraft] = useState<Record<string, { note: string; parentResponse: string }>>({});

  const getNote = (stuId: string, override?: Record<string, { note: string; parentResponse: string }>) => {
    const src = override || draft;
    if (src[stuId]) return src[stuId];
    const ex = db.teacher_notes.find((n) => n.studentId === stuId && n.classId === classId && n.semesterId === semesterId);
    return { note: ex?.note || '', parentResponse: ex?.parentResponse || '' };
  };

  const buildNotes = (override?: Record<string, { note: string; parentResponse: string }>): TeacherNote[] => {
    const now = new Date().toISOString();
    const preserved = db.teacher_notes.filter((n) => !(n.classId === classId && n.semesterId === semesterId));
    const nextNotes: TeacherNote[] = classStudents.map((stu) => {
      const r = getNote(stu.id, override);
      return {
        id: `${stu.id}__${classId}__${semesterId}`,
        studentId: stu.id,
        classId,
        academicYearId,
        semesterId,
        note: r.note.trim(),
        parentResponse: r.parentResponse.trim(),
        updatedAt: now,
      };
    });
    return [...preserved, ...nextNotes];
  };

  const handleSave = async () => {
    if (!classId) return;
    await onSaveCollection('teacher_notes', buildNotes(), 'Simpan Catatan Wali Kelas', `Memperbarui catatan ${classStudents.length} siswa`);
    setDraft({});
    onToast('success', 'Catatan wali kelas berhasil disimpan.');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Catatan Wali Kelas</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Catatan perkembangan masing-masing siswa akan dicetak pada Halaman 4 Rapor.
          </p>
        </div>
        {authorizedClasses.length > 0 && (
          <select value={classId} onChange={(e) => { setClassId(e.target.value); setDraft({}); }} className="px-3 py-2 text-sm border border-slate-300 rounded bg-white outline-none focus:border-[#0D6EFD] cursor-pointer">
            {authorizedClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>

      {db.classes.length === 0 ? (
        <div className="py-10 text-center border border-dashed border-slate-200 rounded text-sm text-slate-500">
          Belum ada data kelas. Silakan tambahkan kelas dan siswa terlebih dahulu.
        </div>
      ) : classStudents.length === 0 ? (
        <div className="py-10 text-center border border-dashed border-slate-200 rounded text-sm text-slate-500">
          Belum ada data siswa aktif pada kelas ini. Silakan tambahkan data siswa.
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {classStudents.map((stu, idx) => {
              const r = getNote(stu.id);
              return (
                <div key={stu.id} className="border border-slate-200 rounded p-4 space-y-2.5">
                  <div className="text-sm font-semibold text-slate-900">
                    {idx + 1}. {stu.fullName}{' '}
                    <span className="text-xs font-normal text-slate-500 tabular-nums">· NIS {stu.nis}</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Catatan Wali Kelas</label>
                      <textarea
                        rows={3}
                        value={r.note}
                        onChange={(e) => {
                          const nextDraft = { ...draft, [stu.id]: { ...r, note: e.target.value } };
                          setDraft(nextDraft);
                          if (onAutoSaveCollection && classId) {
                            onAutoSaveCollection('teacher_notes', buildNotes(nextDraft));
                          }
                        }}
                        placeholder="Tulis apresiasi dan motivasi perkembangan belajar..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Tanggapan Orang Tua/Wali (opsional)</label>
                      <textarea
                        rows={3}
                        value={r.parentResponse}
                        onChange={(e) => {
                          const nextDraft = { ...draft, [stu.id]: { ...r, parentResponse: e.target.value } };
                          setDraft(nextDraft);
                          if (onAutoSaveCollection && classId) {
                            onAutoSaveCollection('teacher_notes', buildNotes(nextDraft));
                          }
                        }}
                        placeholder="Kosongkan bila akan diisi manual saat pembagian rapor..."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button type="button" onClick={handleSave} className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] hover:bg-[#0B5ED7] text-white text-sm font-medium rounded cursor-pointer">
              <Save className="w-4 h-4" />
              Simpan Catatan
            </button>
          </div>
        </>
      )}
    </div>
  );
};

// ============================================================================
// D. PRESTASI SISWA
// ============================================================================
export const AchievementsView: React.FC<CommonProps> = ({
  db,
  academicYearId,
  semesterId,
  onSaveCollection,
  onToast,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({
    studentId: db.students[0]?.id || '',
    type: '',
    level: '',
    date: new Date().toISOString().slice(0, 10),
    description: '',
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = db.students.find((s) => s.id === form.studentId);
    if (!stu || !form.type.trim() || !form.description.trim()) {
      onToast('error', 'Siswa, jenis prestasi, dan keterangan wajib diisi.');
      return;
    }
    const item: Achievement = {
      id: generateId('ach'),
      studentId: stu.id,
      classId: stu.classId,
      academicYearId,
      semesterId,
      type: form.type.trim(),
      level: form.level.trim(),
      date: form.date,
      description: form.description.trim(),
    };
    await onSaveCollection('achievements', [...db.achievements, item], 'Tambah Prestasi', `${stu.fullName}: ${item.type}`);
    setForm({ studentId: db.students[0]?.id || '', type: '', level: '', date: new Date().toISOString().slice(0, 10), description: '' });
    setFormOpen(false);
    onToast('success', 'Data prestasi berhasil ditambahkan.');
  };

  const handleDelete = async (ach: Achievement) => {
    await onSaveCollection('achievements', db.achievements.filter((a) => a.id !== ach.id), 'Hapus Prestasi', ach.type);
    onToast('success', 'Data prestasi dihapus.');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Prestasi Siswa</h1>
          <p className="text-xs text-slate-500 mt-0.5">Catatan prestasi akademik dan non-akademik yang tampil di Halaman 4 Rapor.</p>
        </div>
        <button type="button" onClick={() => setFormOpen((v) => !v)} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer">
          <Plus className="w-4 h-4" />
          Tambah Prestasi
        </button>
      </div>

      {formOpen && (
        <form onSubmit={handleAdd} className="p-4 bg-slate-50 border border-slate-200 rounded grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Siswa</label>
            <select value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
              {db.students.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis Prestasi</label>
            <input type="text" required value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} placeholder="Contoh: Juara 1 Lomba Pidato" className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tingkat Prestasi</label>
            <input type="text" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })} placeholder="Kota / Provinsi / Nasional" className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal</label>
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Keterangan</label>
            <input type="text" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Rincian capaian prestasi..." className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setFormOpen(false)} className="px-4 py-1.5 text-xs border border-slate-300 bg-white rounded cursor-pointer">Batal</button>
            <button type="submit" className="px-4 py-1.5 text-xs font-medium bg-[#0E7C3A] text-white rounded cursor-pointer">Simpan</button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto border border-slate-200 rounded">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
            <tr>
              <th className="py-2.5 px-3 w-10 text-center">No</th>
              <th className="py-2.5 px-3">Nama Siswa</th>
              <th className="py-2.5 px-3">Jenis Prestasi</th>
              <th className="py-2.5 px-3">Tingkat</th>
              <th className="py-2.5 px-3">Tanggal</th>
              <th className="py-2.5 px-3">Keterangan</th>
              <th className="py-2.5 px-3 text-right">Hapus</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {db.achievements.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-slate-500">
                  <Award className="w-7 h-7 text-slate-300 mx-auto mb-1" />
                  Belum ada data prestasi tercatat.
                </td>
              </tr>
            ) : (
              db.achievements.map((a, idx) => {
                const stu = db.students.find((s) => s.id === a.studentId);
                return (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 text-center tabular-nums text-slate-500">{idx + 1}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{stu?.fullName || '-'}</td>
                    <td className="py-2.5 px-3">{a.type}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">{a.level || '-'}</td>
                    <td className="py-2.5 px-3 text-xs tabular-nums text-slate-600 whitespace-nowrap">{a.date}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">{a.description}</td>
                    <td className="py-2.5 px-3 text-right">
                      <button type="button" onClick={() => handleDelete(a)} aria-label={`Hapus prestasi ${a.type}`} className="p-1.5 text-slate-500 hover:text-red-600 rounded cursor-pointer">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ============================================================================
// E. STATUS NILAI (Matrix Siswa x Mapel)
// ============================================================================
export const GradeStatusView: React.FC<Omit<CommonProps, 'onSaveCollection' | 'onAutoSaveCollection' | 'onToast'>> = ({
  db,
  user,
  semesterId,
}) => {
  const authorizedClasses = useMemo(
    () => getAuthorizedClasses(user, db.classes, db.subjects, db.teacher_assignments),
    [user, db.classes, db.subjects, db.teacher_assignments]
  );
  const [classId, setClassId] = useState(authorizedClasses[0]?.id || '');

  useEffect(() => {
    if (!authorizedClasses.some((c) => c.id === classId)) {
      setClassId(authorizedClasses[0]?.id || '');
    }
  }, [authorizedClasses, classId]);

  const classStudents = db.students
    .filter((s) => s.classId === classId && s.isActive)
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));
  const classSubjects = db.subjects
    .filter((s) => s.classId === classId && s.isActive)
    .sort((a, b) => a.orderIndex - b.orderIndex);

  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Status Nilai Siswa &amp; Mata Pelajaran</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Pantau kelengkapan nilai per siswa dan status pengiriman guru setiap mata pelajaran.
          </p>
        </div>
        {authorizedClasses.length > 0 && (
          <select value={classId} onChange={(e) => setClassId(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded bg-white outline-none focus:border-[#0D6EFD] cursor-pointer">
            {authorizedClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>

      {db.classes.length === 0 ? (
        <div className="py-10 text-center border border-dashed border-slate-200 rounded text-sm text-slate-500">
          Belum ada data kelas. Silakan tambahkan kelas, mata pelajaran, dan siswa terlebih dahulu.
        </div>
      ) : classStudents.length === 0 || classSubjects.length === 0 ? (
        <div className="py-10 text-center border border-dashed border-slate-200 rounded text-sm text-slate-500">
          {classStudents.length === 0
            ? 'Belum ada data siswa aktif pada kelas ini.'
            : 'Belum ada mata pelajaran untuk kelas ini.'}
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
              <tr>
                <th className="py-2.5 px-3 min-w-[200px]">Nama Siswa</th>
                {classSubjects.map((subj) => {
                  const sub = db.grade_submissions.find((g) => g.subjectId === subj.id && g.classId === classId && g.semesterId === semesterId);
                  return (
                    <th key={subj.id} className="py-2.5 px-2 text-center min-w-[82px]" title={`${subj.name} — ${sub ? SUBMISSION_STATUS_LABEL[sub.status] : 'Belum dikirim'}`}>
                      <div>{subj.code || subj.name.slice(0, 5)}</div>
                      <div className="text-[10px] font-normal text-slate-400">
                        {sub ? (sub.status === 'diverifikasi' ? 'Verif.' : sub.status === 'sudah_dikirim' ? 'Kirim' : 'Draft') : 'Draft'}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {classStudents.map((stu) => (
                <tr key={stu.id} className="hover:bg-slate-50">
                  <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap">{stu.fullName}</td>
                  {classSubjects.map((subj) => {
                    const weight = db.assessment_weights.find((w) => w.subjectId === subj.id && w.classId === classId && w.semesterId === semesterId) || {
                      summativeWeight: db.institution_settings.defaultSummativeWeight,
                      sasWeight: db.institution_settings.defaultSasWeight,
                    };
                    const summaries = computeSubjectGradeSummaries({
                      students: [stu],
                      assessments: db.summative_assessments,
                      summativeScores: db.summative_scores,
                      sasScores: db.sas_scores,
                      weight,
                      subjectId: subj.id,
                      classId,
                      semesterId,
                    });
                    const s = summaries[0];
                    const sub = db.grade_submissions.find((g) => g.subjectId === subj.id && g.classId === classId && g.semesterId === semesterId);
                    let label = 'Belum diisi';
                    let cls = 'text-slate-400';
                    if (sub?.status === 'diverifikasi' && s.finalScore !== null) {
                      label = `${s.finalScore} (Verif)`;
                      cls = 'text-emerald-700 font-semibold';
                    } else if (sub?.status === 'sudah_dikirim' && s.finalScore !== null) {
                      label = `${s.finalScore} (Kirim)`;
                      cls = 'text-sky-700 font-semibold';
                    } else if (s.isComplete) {
                      label = `${s.finalScore} (Lengkap)`;
                      cls = 'text-blue-700 font-medium';
                    } else if (s.summativeFilledCount > 0 || s.sasScore !== null) {
                      label = 'Sedang diisi';
                      cls = 'text-amber-700 font-medium';
                    }
                    return (
                      <td key={subj.id} className={`py-2 px-2 text-center tabular-nums whitespace-nowrap ${cls}`}>
                        {label}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// F. KOKURIKULER
// ============================================================================
export const CocurricularView: React.FC<CommonProps> = ({
  db,
  academicYearId,
  semesterId,
  onSaveCollection,
  onToast,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({
    studentId: db.students[0]?.id || '',
    activityName: '',
    theme: '',
    goal: '',
    description: '',
    progress: 'Berkembang Sesuai Harapan',
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = db.students.find((s) => s.id === form.studentId);
    if (!stu || !form.activityName.trim() || !form.theme.trim()) {
      onToast('error', 'Siswa, nama kegiatan, dan tema wajib diisi.');
      return;
    }
    const item: Cocurricular = {
      id: generateId('coc'),
      studentId: stu.id,
      classId: stu.classId,
      academicYearId,
      semesterId,
      activityName: form.activityName.trim(),
      theme: form.theme.trim(),
      goal: form.goal.trim(),
      description: form.description.trim(),
      progress: form.progress.trim(),
    };
    await onSaveCollection('cocurricular', [...db.cocurricular, item], 'Tambah Kokurikuler', `${stu.fullName}: ${item.activityName}`);
    setForm({ studentId: db.students[0]?.id || '', activityName: '', theme: '', goal: '', description: '', progress: 'Berkembang Sesuai Harapan' });
    setFormOpen(false);
    onToast('success', 'Data kokurikuler berhasil disimpan.');
  };

  const handleDelete = async (item: Cocurricular) => {
    await onSaveCollection('cocurricular', db.cocurricular.filter((c) => c.id !== item.id), 'Hapus Kokurikuler', item.activityName);
    onToast('success', 'Data kokurikuler dihapus.');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Kegiatan Kokurikuler</h1>
          <p className="text-xs text-slate-500 mt-0.5">Kelola proyek kokurikuler, tema, tujuan, dan perkembangan karakter siswa.</p>
        </div>
        <button type="button" onClick={() => setFormOpen((v) => !v)} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer">
          <Plus className="w-4 h-4" />
          Tambah Kokurikuler
        </button>
      </div>

      {formOpen && (
        <form onSubmit={handleAdd} className="p-4 bg-slate-50 border border-slate-200 rounded grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Siswa</label>
            <select value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
              {db.students.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tema Proyek</label>
            <input type="text" required value={form.theme} onChange={(e) => setForm({ ...form, theme: e.target.value })} placeholder="Contoh: Gaya Hidup Berkelanjutan" className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kegiatan</label>
            <input type="text" required value={form.activityName} onChange={(e) => setForm({ ...form, activityName: e.target.value })} placeholder="Contoh: Pengolahan Sampah Organik" className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Perkembangan Siswa</label>
            <select value={form.progress} onChange={(e) => setForm({ ...form, progress: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
              <option value="Mulai Berkembang">Mulai Berkembang</option>
              <option value="Sedang Berkembang">Sedang Berkembang</option>
              <option value="Berkembang Sesuai Harapan">Berkembang Sesuai Harapan</option>
              <option value="Sangat Berkembang">Sangat Berkembang</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tujuan Kegiatan</label>
            <input type="text" value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Deskripsi</label>
            <input type="text" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setFormOpen(false)} className="px-4 py-1.5 text-xs border border-slate-300 bg-white rounded cursor-pointer">Batal</button>
            <button type="submit" className="px-4 py-1.5 text-xs font-medium bg-[#0E7C3A] text-white rounded cursor-pointer">Simpan</button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto border border-slate-200 rounded">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
            <tr>
              <th className="py-2.5 px-3">Siswa</th>
              <th className="py-2.5 px-3">Nama Kegiatan &amp; Tema</th>
              <th className="py-2.5 px-3">Tujuan / Deskripsi</th>
              <th className="py-2.5 px-3">Perkembangan</th>
              <th className="py-2.5 px-3 text-right">Hapus</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {db.cocurricular.length === 0 ? (
              <tr><td colSpan={5} className="py-10 text-center text-slate-500">Belum ada data kokurikuler.</td></tr>
            ) : (
              db.cocurricular.map((c) => {
                const stu = db.students.find((s) => s.id === c.studentId);
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">{stu?.fullName || '-'}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-800">{c.activityName}</div>
                      <div className="text-xs text-slate-500">Tema: {c.theme}</div>
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">{c.goal || c.description || '-'}</td>
                    <td className="py-2.5 px-3 text-xs font-medium text-emerald-700 whitespace-nowrap">{c.progress}</td>
                    <td className="py-2.5 px-3 text-right">
                      <button type="button" onClick={() => handleDelete(c)} aria-label={`Hapus ${c.activityName}`} className="p-1.5 text-slate-500 hover:text-red-600 rounded cursor-pointer">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
