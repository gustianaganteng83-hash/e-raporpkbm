import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Plus, Save, Trash2, Users } from 'lucide-react';
import type {
  ERaporDatabase,
  Extracurricular,
  ExtracurricularMember,
  SafeUser,
} from '../types';
import { generateId } from '../utils/crypto';
import { getAuthorizedClasses } from '../utils/access';

interface ExtracurricularViewProps {
  db: ERaporDatabase;
  user: SafeUser;
  academicYearId: string;
  semesterId: string;
  selectedExtraId?: string;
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

export const ExtracurricularView: React.FC<ExtracurricularViewProps> = ({
  db,
  user,
  academicYearId,
  semesterId,
  selectedExtraId,
  onSaveCollection,
  onAutoSaveCollection,
  onToast,
}) => {
  const isOperator = user.role === 'operator';
  const authorizedClasses = useMemo(
    () => getAuthorizedClasses(user, db.classes, db.subjects, db.teacher_assignments),
    [user, db.classes, db.subjects, db.teacher_assignments]
  );
  const [classFilter, setClassFilter] = useState(authorizedClasses[0]?.id || '');
  const [newFormOpen, setNewFormOpen] = useState(false);
  const [editingExtra, setEditingExtra] = useState<Extracurricular | null>(null);
  const [extraForm, setExtraForm] = useState({ name: '', coachName: '', description: '' });

  useEffect(() => {
    if (!authorizedClasses.some((c) => c.id === classFilter)) {
      setClassFilter(authorizedClasses[0]?.id || '');
    }
  }, [authorizedClasses, classFilter]);

  const activeExtra = selectedExtraId
    ? db.extracurricular.find((e) => e.id === selectedExtraId)
    : null;

  const classStudents = useMemo(
    () =>
      db.students
        .filter((s) => s.classId === classFilter && s.isActive)
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id')),
    [db.students, classFilter]
  );

  const [memberDraft, setMemberDraft] = useState<
    Record<string, { included: boolean; predicate: ExtracurricularMember['predicate']; score: string; description: string }>
  >({});

  const getMemberRow = (
    studentId: string,
    overrideDraft?: Record<string, { included: boolean; predicate: ExtracurricularMember['predicate']; score: string; description: string }>
  ) => {
    const source = overrideDraft || memberDraft;
    if (source[studentId]) return source[studentId];
    const ex = db.extracurricular_members.find(
      (m) =>
        m.extracurricularId === activeExtra?.id &&
        m.studentId === studentId &&
        m.semesterId === semesterId
    );
    return {
      included: Boolean(ex),
      predicate: ex?.predicate || 'Baik',
      score: ex?.score || 'B',
      description: ex?.description || '',
    };
  };

  const buildNextMemberRows = (
    overrideDraft?: Record<string, { included: boolean; predicate: ExtracurricularMember['predicate']; score: string; description: string }>
  ): ExtracurricularMember[] => {
    if (!activeExtra) return db.extracurricular_members;
    const preserved = db.extracurricular_members.filter(
      (m) => !(m.extracurricularId === activeExtra.id && m.classId === classFilter && m.semesterId === semesterId)
    );
    const nextRows: ExtracurricularMember[] = [];
    for (const stu of classStudents) {
      const r = getMemberRow(stu.id, overrideDraft);
      if (r.included) {
        nextRows.push({
          id: `${activeExtra.id}__${stu.id}__${semesterId}`,
          extracurricularId: activeExtra.id,
          studentId: stu.id,
          classId: classFilter,
          academicYearId,
          semesterId,
          predicate: r.predicate || 'Baik',
          score: r.score.trim() || 'B',
          description: r.description.trim(),
        });
      }
    }
    return [...preserved, ...nextRows];
  };

  const updateMemberRow = (
    studentId: string,
    patch: Partial<{ included: boolean; predicate: ExtracurricularMember['predicate']; score: string; description: string }>
  ) => {
    const current = getMemberRow(studentId);
    const nextDraft = {
      ...memberDraft,
      [studentId]: { ...current, ...patch },
    };
    setMemberDraft(nextDraft);
    if (onAutoSaveCollection && activeExtra && classFilter) {
      onAutoSaveCollection('extracurricular_members', buildNextMemberRows(nextDraft));
    }
  };

  const openAddForm = () => {
    setEditingExtra(null);
    setExtraForm({ name: '', coachName: '', description: '' });
    setNewFormOpen(true);
  };

  const openEditForm = (ext: Extracurricular) => {
    setEditingExtra(ext);
    setExtraForm({
      name: ext.name,
      coachName: ext.coachName === '-' ? '' : ext.coachName,
      description: ext.description || '',
    });
    setNewFormOpen(true);
  };

  const handleSaveExtra = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extraForm.name.trim()) {
      onToast('error', 'Nama ekstrakurikuler wajib diisi.');
      return;
    }
    if (editingExtra) {
      const updated = db.extracurricular.map((item) =>
        item.id === editingExtra.id
          ? {
              ...item,
              name: extraForm.name.trim(),
              coachName: extraForm.coachName.trim(),
              description: extraForm.description.trim(),
            }
          : item
      );
      await onSaveCollection('extracurricular', updated, 'Edit Ekstrakurikuler', extraForm.name.trim());
      onToast('success', `Ekstrakurikuler "${extraForm.name.trim()}" berhasil diperbarui.`);
    } else {
      const item: Extracurricular = {
        id: generateId('ext'),
        name: extraForm.name.trim(),
        coachName: extraForm.coachName.trim(),
        description: extraForm.description.trim(),
        isActive: true,
      };
      await onSaveCollection('extracurricular', [...db.extracurricular, item], 'Tambah Ekstrakurikuler', item.name);
      onToast('success', `Ekstrakurikuler "${item.name}" ditambahkan dan otomatis tampil di sidebar.`);
    }
    setExtraForm({ name: '', coachName: '', description: '' });
    setEditingExtra(null);
    setNewFormOpen(false);
  };

  const handleDeleteExtra = async (ext: Extracurricular) => {
    await onSaveCollection(
      'extracurricular',
      db.extracurricular.filter((e) => e.id !== ext.id),
      'Hapus Ekstrakurikuler',
      ext.name
    );
    await onSaveCollection(
      'extracurricular_members',
      db.extracurricular_members.filter((m) => m.extracurricularId !== ext.id)
    );
    onToast('success', `Ekstrakurikuler "${ext.name}" dihapus.`);
  };

  const handleSaveMembers = async () => {
    if (!activeExtra || !classFilter) return;
    const allRows = buildNextMemberRows();
    const classCount = allRows.filter(
      (m) => m.extracurricularId === activeExtra.id && m.classId === classFilter && m.semesterId === semesterId
    ).length;
    await onSaveCollection(
      'extracurricular_members',
      allRows,
      'Simpan Nilai Ekstrakurikuler',
      `${activeExtra.name} (${classCount} peserta)`
    );
    setMemberDraft({});
    onToast('success', `Nilai ekstrakurikuler ${activeExtra.name} berhasil disimpan.`);
  };

  // Manage Extracurricular Master List (when no specific extraId selected)
  if (!activeExtra) {
    return (
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Kelola Ekstrakurikuler</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Tambahkan atau ubah ekstrakurikuler secara dinamis; otomatis muncul pada sidebar dan Halaman 4 Rapor.
            </p>
          </div>
          {isOperator && (
            <button
              type="button"
              onClick={openAddForm}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Tambah Ekstrakurikuler
            </button>
          )}
        </div>

        {isOperator && newFormOpen && (
          <form onSubmit={handleSaveExtra} className="p-4 bg-slate-50 border border-slate-200 rounded grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2 text-xs font-semibold text-slate-700">
              {editingExtra ? `Edit Ekstrakurikuler: ${editingExtra.name}` : 'Tambah Ekstrakurikuler Baru'}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Ekstrakurikuler *</label>
              <input
                type="text"
                required
                value={extraForm.name}
                onChange={(e) => setExtraForm({ ...extraForm, name: e.target.value })}
                placeholder="Contoh: Olahraga / Kesenian / Keagamaan"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Pembina</label>
              <input
                type="text"
                value={extraForm.coachName}
                onChange={(e) => setExtraForm({ ...extraForm, coachName: e.target.value })}
                placeholder="Nama pembina..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Deskripsi Kegiatan</label>
              <input
                type="text"
                value={extraForm.description}
                onChange={(e) => setExtraForm({ ...extraForm, description: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setNewFormOpen(false);
                  setEditingExtra(null);
                }}
                className="px-4 py-1.5 text-xs border border-slate-300 bg-white rounded cursor-pointer"
              >
                Batal
              </button>
              <button type="submit" className="px-4 py-1.5 text-xs font-medium bg-[#0E7C3A] text-white rounded cursor-pointer">
                {editingExtra ? 'Perbarui' : 'Simpan'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto border border-slate-200 rounded">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
              <tr>
                <th className="py-2.5 px-3 w-10 text-center">No</th>
                <th className="py-2.5 px-3">Nama Ekstrakurikuler</th>
                <th className="py-2.5 px-3">Pembina</th>
                <th className="py-2.5 px-3 text-center">Peserta</th>
                <th className="py-2.5 px-3">Deskripsi</th>
                {isOperator && <th className="py-2.5 px-3 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {db.extracurricular.length === 0 ? (
                <tr>
                  <td colSpan={isOperator ? 6 : 5} className="py-10 text-center text-slate-500">
                    Belum ada data ekstrakurikuler. Silakan tambahkan ekstrakurikuler.
                  </td>
                </tr>
              ) : (
                db.extracurricular.map((e, idx) => {
                  const count = db.extracurricular_members.filter(
                    (m) => m.extracurricularId === e.id && m.semesterId === semesterId
                  ).length;
                  return (
                    <tr key={e.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 text-center tabular-nums text-slate-500">{idx + 1}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">{e.name}</td>
                      <td className="py-2.5 px-3 text-slate-600">{e.coachName || '-'}</td>
                      <td className="py-2.5 px-3 text-center tabular-nums">
                        <span className="inline-flex items-center gap-1 text-xs text-slate-700">
                          <Users className="w-3.5 h-3.5" /> {count}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500">{e.description || '-'}</td>
                      {isOperator && (
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditForm(e)}
                            aria-label={`Edit ${e.name}`}
                            className="p-1.5 text-slate-500 hover:text-[#0D6EFD] rounded cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteExtra(e)}
                            aria-label={`Hapus ${e.name}`}
                            className="p-1.5 text-slate-500 hover:text-red-600 rounded cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Specific Extracurricular Member & Grading View
  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Ekstrakurikuler: {activeExtra.name}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Pembina: {activeExtra.coachName || '-'} · {activeExtra.description || 'Centang siswa peserta dan isi predikat/nilai.'}
          </p>
        </div>
        {authorizedClasses.length > 0 && (
          <select
            value={classFilter}
            onChange={(e) => {
              setClassFilter(e.target.value);
              setMemberDraft({});
            }}
            className="px-3 py-2 text-sm border border-slate-300 rounded bg-white outline-none focus:border-[#0D6EFD] cursor-pointer"
          >
            {authorizedClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {db.classes.length === 0 ? (
        <div className="py-10 text-center border border-dashed border-slate-200 rounded text-sm text-slate-500">
          Belum ada data kelas. Silakan tambahkan kelas dan siswa terlebih dahulu untuk mengisi peserta ekstrakurikuler.
        </div>
      ) : (
        <>
          <div className="overflow-x-auto border border-slate-200 rounded">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                <tr>
                  <th className="py-2.5 px-3 w-12 text-center">Ikut</th>
                  <th className="py-2.5 px-3 min-w-[200px]">Nama Siswa</th>
                  <th className="py-2.5 px-3 w-36">Predikat</th>
                  <th className="py-2.5 px-3 w-20 text-center">Nilai</th>
                  <th className="py-2.5 px-3 min-w-[240px]">Keterangan / Deskripsi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {classStudents.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500">
                      Belum ada data siswa aktif pada kelas ini. Silakan tambahkan data siswa.
                    </td>
                  </tr>
                ) : (
                  classStudents.map((stu) => {
                    const r = getMemberRow(stu.id);
                    return (
                      <tr key={stu.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Pilih ${stu.fullName}`}
                            checked={r.included}
                            onChange={(e) => updateMemberRow(stu.id, { included: e.target.checked })}
                            className="w-4 h-4 accent-[#0D6EFD] cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{stu.fullName}</td>
                        <td className="py-2.5 px-3">
                          <select
                            disabled={!r.included}
                            value={r.predicate}
                            onChange={(e) =>
                              updateMemberRow(stu.id, {
                                predicate: e.target.value as ExtracurricularMember['predicate'],
                              })
                            }
                            className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white disabled:bg-slate-100"
                          >
                            <option value="Sangat Baik">Sangat Baik</option>
                            <option value="Baik">Baik</option>
                            <option value="Cukup">Cukup</option>
                            <option value="Kurang">Kurang</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="text"
                            disabled={!r.included}
                            value={r.score}
                            onChange={(e) => updateMemberRow(stu.id, { score: e.target.value })}
                            placeholder="A / B"
                            className="w-full px-2 py-1.5 text-xs text-center border border-slate-300 rounded disabled:bg-slate-100"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="text"
                            disabled={!r.included}
                            value={r.description}
                            onChange={(e) => updateMemberRow(stu.id, { description: e.target.value })}
                            placeholder="Deskripsi keaktifan siswa..."
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded disabled:bg-slate-100"
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {classStudents.length > 0 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleSaveMembers}
                className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] hover:bg-[#0B5ED7] text-white text-sm font-medium rounded cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Simpan Peserta &amp; Nilai
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
