import React, { useEffect, useRef, useState } from 'react';
import {
  CloudUpload,
  Download,
  Edit3,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ClassRoom,
  ERaporDatabase,
  InstitutionSettings,
  SafeUser,
  SettingsSection,
  Subject,
} from '../types';
import { generateId } from '../utils/crypto';
import { PKBM_LOGO_PATH } from '../services/seedData';
import {
  changePassword,
  deleteUserAccount,
  isFirebaseEmailAuthEnabled,
  restoreBackupToBackend,
  setFirebaseEmailAuthEnabled,
  syncDatabaseToFirestore,
  upsertUserAccount,
} from '../services/dataService';

interface SettingsViewProps {
  db: ERaporDatabase;
  user: SafeUser;
  section: SettingsSection;
  token?: string;
  storageMode: 'firestore' | 'server' | 'local';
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
  onUsersChanged: (users: SafeUser[]) => void;
  onDatabaseReplaced: (nextDb: ERaporDatabase) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  db,
  user,
  section,
  token,
  storageMode,
  onSaveCollection,
  onAutoSaveCollection,
  onUsersChanged,
  onDatabaseReplaced,
  onToast,
}) => {
  const isOperator = user.role === 'operator';
  const [settingsForm, setSettingsForm] = useState<InstitutionSettings>(db.institution_settings);
  const lastSectionRef = useRef<SettingsSection>(section);

  useEffect(() => {
    if (lastSectionRef.current !== section) {
      lastSectionRef.current = section;
      setSettingsForm(db.institution_settings);
    }
  }, [section, db.institution_settings]);

  // Guard: Guru cannot open Operator-only settings even via state change
  if (!isOperator && section !== 'account') {
    return (
      <div className="bg-white border border-red-200 rounded-md p-8 text-center">
        <ShieldCheck className="w-8 h-8 text-red-500 mx-auto mb-2" />
        <h2 className="text-base font-semibold text-slate-900">Akses Dibatasi</h2>
        <p className="text-sm text-slate-600 mt-1">
          Halaman pengaturan ini hanya dapat diakses oleh akun <strong>Operator</strong>.
        </p>
      </div>
    );
  }

  const updateSettingsField = (patch: Partial<InstitutionSettings>) => {
    const next = { ...settingsForm, ...patch };
    setSettingsForm(next);
    if (onAutoSaveCollection) {
      onAutoSaveCollection('institution_settings', next);
    }
  };

  const saveSettings = async (patch: Partial<InstitutionSettings>, logLabel: string) => {
    const next = { ...settingsForm, ...patch };
    setSettingsForm(next);
    await onSaveCollection('institution_settings', next, logLabel, next.institutionName);
    onToast('success', `${logLabel} berhasil disimpan dan langsung diterapkan pada pratinjau rapor.`);
  };

  // Logo Upload Helper
  const handleLogoFile = (
    field: 'leftLogoUrl' | 'rightLogoUrl' | 'coverLogoUrl',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 600 * 1024) {
      onToast('error', 'Ukuran gambar logo maksimal 600 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      updateSettingsField({ [field]: String(reader.result || '') });
    };
    reader.readAsDataURL(file);
  };

  // ------------------------------------------------------------------
  // 1. DATA PKBM
  // ------------------------------------------------------------------
  if (section === 'pkbm') {
    return (
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <h1 className="text-lg font-bold text-slate-900">Data PKBM</h1>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            ['institutionName', 'Nama Lembaga / PKBM'],
            ['programTitle', 'Nama Lengkap Program'],
            ['programShort', 'Singkatan Lembaga'],
            ['npsn', 'NPSN'],
            ['address', 'Alamat Lengkap'],
            ['district', 'Kecamatan'],
            ['city', 'Kabupaten / Kota'],
            ['province', 'Provinsi'],
            ['postalCode', 'Kode Pos'],
            ['phone', 'Nomor Telepon'],
            ['email', 'Email Lembaga'],
            ['website', 'Website'],
            ['principalName', 'Nama Kepala PKBM'],
            ['principalNip', 'NIP / NUPTK Kepala PKBM'],
          ].map(([key, label]) => (
            <div key={key}>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{label}</label>
              <input
                type="text"
                value={String((settingsForm as any)[key] || '')}
                onChange={(e) => updateSettingsField({ [key]: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded outline-none focus:border-[#0D6EFD]"
              />
            </div>
          ))}
        </div>
        <div className="flex justify-end pt-2">
          <button type="button" onClick={() => saveSettings({}, 'Simpan Data PKBM')} className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] text-white text-sm font-medium rounded hover:bg-[#0B5ED7] cursor-pointer">
            <Save className="w-4 h-4" /> Simpan Data PKBM
          </button>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // 2. PENGATURAN LOGO
  // ------------------------------------------------------------------
  if (section === 'logo') {
    const slots: { field: 'leftLogoUrl' | 'rightLogoUrl' | 'coverLogoUrl'; title: string; desc: string }[] = [
      { field: 'leftLogoUrl', title: 'Logo Kiri (Kop & Aplikasi)', desc: 'Muncul di kiri kop rapor, sidebar, login, dan sampul atas.' },
      { field: 'rightLogoUrl', title: 'Logo Kanan (Kop Rapor)', desc: 'Muncul di sebelah kanan kop rapor Halaman 2, 3, dan 5.' },
      { field: 'coverLogoUrl', title: 'Logo Utama Sampul & Watermark', desc: 'Logo besar di tengah Halaman 1 (Sampul) dan watermark.' },
    ];
    return (
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-5">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Pengaturan Logo</h1>
          <p className="text-xs text-slate-500 mt-0.5">Unggah logo resmi PKBM AN-NUR (PNG/JPG maks. 600 KB) atau kembalikan ke logo awal.</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {slots.map((slot) => (
            <div key={slot.field} className="border border-slate-200 rounded p-4 flex flex-col items-center text-center space-y-3">
              <div className="w-28 h-28 bg-slate-50 border border-slate-200 rounded flex items-center justify-center p-2">
                <img src={settingsForm[slot.field] || PKBM_LOGO_PATH} alt={slot.title} className="max-w-full max-h-full object-contain" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900">{slot.title}</div>
                <div className="text-xs text-slate-500 mt-0.5">{slot.desc}</div>
              </div>
              <input type="file" accept="image/*" onChange={(e) => handleLogoFile(slot.field, e)} className="w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-slate-100 file:text-slate-700" />
              <button
                type="button"
                onClick={() => updateSettingsField({ [slot.field]: PKBM_LOGO_PATH })}
                className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-[#0D6EFD] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Gunakan Logo Awal
              </button>
            </div>
          ))}
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={() => saveSettings({}, 'Simpan Pengaturan Logo')} className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] text-white text-sm font-medium rounded hover:bg-[#0B5ED7] cursor-pointer">
            <Save className="w-4 h-4" /> Simpan Logo
          </button>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // 3. PENGATURAN KOP RAPOR & CETAK
  // ------------------------------------------------------------------
  if (section === 'kop') {
    return (
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-5">
        <h1 className="text-lg font-bold text-slate-900">Pengaturan Kop Rapor &amp; Tata Letak Cetak</h1>

        {/* Live Kop Preview */}
        <div className="border border-slate-300 rounded p-4 bg-white">
          <div className="text-[11px] text-slate-400 mb-2">Pratinjau Kop Dokumen:</div>
          <div className="flex items-center justify-between gap-4 border-b-2 border-slate-900 pb-2.5 font-report-serif">
            <img src={settingsForm.leftLogoUrl || PKBM_LOGO_PATH} alt="Logo Kiri" className="w-16 h-16 object-contain shrink-0" />
            <div className="text-center flex-1 leading-tight">
              <div className="text-xs font-bold uppercase tracking-wide">{settingsForm.ministryLine}</div>
              <div className="text-lg font-bold uppercase">{settingsForm.institutionName}</div>
              <div className="text-[11px] italic">{settingsForm.address}</div>
              <div className="text-[11px] italic">Kecamatan {settingsForm.district}, {settingsForm.city} - {settingsForm.province}</div>
            </div>
            <img src={settingsForm.rightLogoUrl || PKBM_LOGO_PATH} alt="Logo Kanan" className="w-16 h-16 object-contain shrink-0" />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Baris Instansi Induk</label>
            <input type="text" value={settingsForm.ministryLine} onChange={(e) => updateSettingsField({ ministryLine: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Kota Tanggal Penerbitan</label>
            <input type="text" value={settingsForm.reportDateCity} onChange={(e) => updateSettingsField({ reportDateCity: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tanggal Penerbitan Rapor</label>
            <input type="date" value={settingsForm.reportDate} onChange={(e) => updateSettingsField({ reportDate: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Ukuran Kertas</label>
            <select value={settingsForm.paperSize} onChange={(e) => updateSettingsField({ paperSize: e.target.value as 'A4' | 'F4' })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
              <option value="A4">A4 (210 × 297 mm)</option>
              <option value="F4">F4 / Folio (215 × 330 mm)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Margin Cetak (mm)</label>
            <input type="number" min={8} max={25} value={settingsForm.marginMm} onChange={(e) => updateSettingsField({ marginMm: Number(e.target.value) || 14 })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded tabular-nums" />
          </div>
          <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" checked={settingsForm.showWatermark} onChange={(e) => updateSettingsField({ showWatermark: e.target.checked })} className="w-4 h-4 accent-[#0D6EFD]" />
            Tampilkan Watermark di belakang halaman rapor
          </label>
          <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" checked={settingsForm.showQrCode} onChange={(e) => updateSettingsField({ showQrCode: e.target.checked })} className="w-4 h-4 accent-[#0D6EFD]" />
            Tampilkan QR Code validasi rapor (Halaman 2, 4, dan 5)
          </label>
        </div>

        <div className="flex justify-end">
          <button type="button" onClick={() => saveSettings({}, 'Simpan Pengaturan Kop Rapor')} className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] text-white text-sm font-medium rounded hover:bg-[#0B5ED7] cursor-pointer">
            <Save className="w-4 h-4" /> Simpan Pengaturan Kop
          </button>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // 4. DATA GURU (Operator creates accounts with hashed passwords)
  // ------------------------------------------------------------------
  if (section === 'teachers') {
    return <TeachersSettingsPanel db={db} token={token} storageMode={storageMode} onUsersChanged={onUsersChanged} onToast={onToast} />;
  }

  // ------------------------------------------------------------------
  // 5. DATA KELAS
  // ------------------------------------------------------------------
  if (section === 'classes') {
    return <ClassesSettingsPanel db={db} onSaveCollection={onSaveCollection} onToast={onToast} />;
  }

  // ------------------------------------------------------------------
  // 6. DATA MATA PELAJARAN
  // ------------------------------------------------------------------
  if (section === 'subjects') {
    return <SubjectsSettingsPanel db={db} onSaveCollection={onSaveCollection} onToast={onToast} />;
  }

  // ------------------------------------------------------------------
  // 7. TAHUN AJARAN
  // ------------------------------------------------------------------
  if (section === 'academic_years') {
    return <AcademicYearsPanel db={db} onSaveCollection={onSaveCollection} onToast={onToast} />;
  }

  // ------------------------------------------------------------------
  // 8. SEMESTER
  // ------------------------------------------------------------------
  if (section === 'semesters') {
    return <SemestersPanel db={db} onSaveCollection={onSaveCollection} onToast={onToast} />;
  }

  // ------------------------------------------------------------------
  // 9. PENGATURAN PENILAIAN
  // ------------------------------------------------------------------
  if (section === 'grading') {
    return (
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4 max-w-2xl">
        <h1 className="text-lg font-bold text-slate-900">Pengaturan Penilaian</h1>
        <p className="text-xs text-slate-500">Atur ketentuan default bobot Sumatif dan SAS serta aturan pengisian nilai guru.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Bobot Default Sumatif (%)</label>
            <input type="number" min={0} max={100} value={settingsForm.defaultSummativeWeight} onChange={(e) => { const n = Number(e.target.value); if (n >= 0 && n <= 100) updateSettingsField({ defaultSummativeWeight: n, defaultSasWeight: 100 - n }); }} className="w-full px-3 py-2 text-sm border border-slate-300 rounded tabular-nums" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Bobot Default SAS (%)</label>
            <input type="number" min={0} max={100} value={settingsForm.defaultSasWeight} onChange={(e) => { const n = Number(e.target.value); if (n >= 0 && n <= 100) updateSettingsField({ defaultSasWeight: n, defaultSummativeWeight: 100 - n }); }} className="w-full px-3 py-2 text-sm border border-slate-300 rounded tabular-nums" />
          </div>
        </div>
        <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
          <input type="checkbox" checked={settingsForm.allowTeacherEditWeight} onChange={(e) => updateSettingsField({ allowTeacherEditWeight: e.target.checked })} className="w-4 h-4 accent-[#0D6EFD]" />
          Izinkan Guru menyesuaikan bobot Sumatif &amp; SAS pada mapelnya
        </label>
        <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
          <input type="checkbox" checked={settingsForm.requireAllScoresBeforeSubmit} onChange={(e) => updateSettingsField({ requireAllScoresBeforeSubmit: e.target.checked })} className="w-4 h-4 accent-[#0D6EFD]" />
          Wajibkan seluruh nilai terisi lengkap sebelum guru mengirim nilai
        </label>
        <div className="pt-2">
          <button type="button" onClick={() => saveSettings({}, 'Simpan Pengaturan Penilaian')} className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] text-white text-sm font-medium rounded hover:bg-[#0B5ED7] cursor-pointer">
            <Save className="w-4 h-4" /> Simpan Pengaturan Penilaian
          </button>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // 10. PENGATURAN AKUN
  // ------------------------------------------------------------------
  if (section === 'account') {
    return <AccountSettingsPanel user={user} token={token} storageMode={storageMode} db={db} onToast={onToast} />;
  }

  // ------------------------------------------------------------------
  // 11. BACKUP DATA
  // ------------------------------------------------------------------
  return <BackupSettingsPanel db={db} token={token} onDatabaseReplaced={onDatabaseReplaced} onToast={onToast} />;
};

// ===== Sub-panels =====
const TeachersSettingsPanel: React.FC<{
  db: ERaporDatabase;
  token?: string;
  storageMode: 'firestore' | 'server' | 'local';
  onUsersChanged: (users: SafeUser[]) => void;
  onToast: (t: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ db, token, storageMode, onUsersChanged, onToast }) => {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    username: '',
    fullName: '',
    nip: '-',
    phone: '',
    role: 'guru' as 'operator' | 'guru',
    homeroomClassId: '',
    assignedClassIds: [] as string[],
    password: '',
    isActive: true,
  });

  const toggleAssignedClass = (classId: string) => {
    setForm((prev) => {
      const exists = prev.assignedClassIds.includes(classId);
      const next = exists
        ? prev.assignedClassIds.filter((id) => id !== classId)
        : [...prev.assignedClassIds, classId];
      return { ...prev, assignedClassIds: next };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const mergedClasses = Array.from(
        new Set([...form.assignedClassIds, ...(form.homeroomClassId ? [form.homeroomClassId] : [])])
      );
      const users = await upsertUserAccount(
        {
          id: editingId || generateId('usr'),
          username: form.username.trim(),
          fullName: form.fullName.trim(),
          nip: form.nip.trim() || '-',
          phone: form.phone.trim(),
          role: form.role,
          homeroomClassId: form.homeroomClassId,
          assignedClassIds: form.role === 'guru' ? mergedClasses : [],
          isActive: form.isActive,
        },
        form.password || undefined,
        token
      );
      onUsersChanged(users);
      setFormOpen(false);
      setEditingId(null);
      setForm({ username: '', fullName: '', nip: '-', phone: '', role: 'guru', homeroomClassId: '', assignedClassIds: [], password: '', isActive: true });
      onToast('success', editingId ? 'Akun berhasil diperbarui.' : 'Akun guru baru berhasil dibuat.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal menyimpan akun.');
    }
  };

  const handleDelete = async (u: SafeUser) => {
    try {
      const users = await deleteUserAccount(u.id, token);
      onUsersChanged(users);
      onToast('success', `Akun ${u.username} dihapus.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal menghapus akun.');
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Data Guru &amp; Akun Pengguna</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {storageMode === 'firestore'
              ? 'Akun tersinkron otomatis ke Cloud Firestore — langsung bisa digunakan login dari HP maupun komputer lain.'
              : storageMode === 'local'
                ? 'Perhatian: mode browser lokal aktif — akun baru hanya tersimpan di browser ini dan belum bisa login di HP/komputer lain. Aktifkan Email/Password di Firebase Console agar langsung tersinkron.'
                : 'Buat akun guru, atur kelas tanggung jawab, dan kelola status aktif akun (disimpan terenkripsi scrypt).'}
          </p>
        </div>
        <button type="button" onClick={() => { setEditingId(null); setForm({ username: '', fullName: '', nip: '-', phone: '', role: 'guru', homeroomClassId: '', assignedClassIds: [], password: '', isActive: true }); setFormOpen((v) => !v); }} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer">
          <Plus className="w-4 h-4" /> Tambah Akun Guru
        </button>
      </div>

      {formOpen && (
        <form onSubmit={handleSave} className="p-4 bg-slate-50 border border-slate-200 rounded grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Username *</label>
            <input type="text" required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="contoh: ahmad" className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap *</label>
            <input type="text" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{editingId ? 'Password Baru (kosongkan jika tetap)' : 'Password Awal *'}</label>
            <input type="password" required={!editingId} minLength={6} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Minimal 6 karakter" className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">NIP / NUPTK</label>
            <input type="text" value={form.nip} onChange={(e) => setForm({ ...form, nip: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Peran</label>
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'operator' | 'guru' })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
              <option value="guru">Guru</option>
              <option value="operator">Operator</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Wali Kelas Utama</label>
            <select value={form.homeroomClassId} onChange={(e) => setForm({ ...form, homeroomClassId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
              <option value="">- Bukan Wali Kelas -</option>
              {db.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          {form.role === 'guru' && (
            <div className="sm:col-span-3 p-3 bg-white border border-slate-200 rounded space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Kelas Tanggung Jawab Guru (guru hanya dapat mengakses kelas yang dicentang)
              </div>
              {db.classes.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada kelas. Tambahkan kelas di menu Pengaturan → Data Kelas.</p>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {db.classes.map((c) => {
                    const checked = form.assignedClassIds.includes(c.id) || form.homeroomClassId === c.id;
                    return (
                      <label key={c.id} className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAssignedClass(c.id)}
                          className="w-4 h-4 accent-[#0D6EFD]"
                        />
                        <span>{c.name}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                className="w-4 h-4 accent-[#0E7C3A]"
              />
              <span>Akun aktif (dapat login ke aplikasi)</span>
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={() => setFormOpen(false)} className="px-4 py-1.5 text-xs border border-slate-300 bg-white rounded cursor-pointer">Batal</button>
              <button type="submit" className="px-4 py-1.5 text-xs font-medium bg-[#0E7C3A] text-white rounded cursor-pointer">Simpan Akun</button>
            </div>
          </div>
        </form>
      )}

      <div className="overflow-x-auto border border-slate-200 rounded">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
            <tr>
              <th className="py-2.5 px-3">Username</th>
              <th className="py-2.5 px-3">Nama Lengkap</th>
              <th className="py-2.5 px-3">Peran</th>
              <th className="py-2.5 px-3">Kelas Tanggung Jawab</th>
              <th className="py-2.5 px-3 text-center">Status</th>
              <th className="py-2.5 px-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {db.users.map((u) => {
              const assignedIds = Array.from(
                new Set([
                  ...(u.homeroomClassId ? [u.homeroomClassId] : []),
                  ...(Array.isArray(u.assignedClassIds) ? u.assignedClassIds : []),
                  ...db.classes.filter((c) => c.homeroomTeacherId === u.id).map((c) => c.id),
                ])
              );
              const classNames = assignedIds
                .map((cid) => db.classes.find((c) => c.id === cid)?.name)
                .filter(Boolean)
                .join(', ');
              return (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3 font-mono text-xs text-slate-800">{u.username}</td>
                  <td className="py-2.5 px-3 font-medium text-slate-900">{u.fullName}</td>
                  <td className="py-2.5 px-3 capitalize text-xs">{u.role}</td>
                  <td className="py-2.5 px-3 text-xs text-slate-600">
                    {u.role === 'operator' ? 'Semua Kelas' : (classNames || '-')}
                  </td>
                  <td className="py-2.5 px-3 text-center text-xs">
                    <span className={u.isActive ? 'text-emerald-700 font-medium' : 'text-red-600 font-medium'}>
                      {u.isActive ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(u.id);
                        setForm({
                          username: u.username,
                          fullName: u.fullName,
                          nip: u.nip || '-',
                          phone: u.phone || '',
                          role: u.role,
                          homeroomClassId: u.homeroomClassId || '',
                          assignedClassIds: assignedIds,
                          password: '',
                          isActive: u.isActive,
                        });
                        setFormOpen(true);
                      }}
                      className="p-1.5 text-slate-600 hover:text-[#0D6EFD] rounded cursor-pointer"
                      aria-label={`Edit akun ${u.username}`}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={() => handleDelete(u)} className="p-1.5 text-slate-600 hover:text-red-600 rounded cursor-pointer" aria-label={`Hapus akun ${u.username}`}>
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const ClassesSettingsPanel: React.FC<{
  db: ERaporDatabase;
  onSaveCollection: SettingsViewProps['onSaveCollection'];
  onToast: SettingsViewProps['onToast'];
}> = ({ db, onSaveCollection, onToast }) => {
  const [form, setForm] = useState({ name: '', program: 'Paket A', level: 'VI', phase: 'C', homeroomTeacherId: db.users.find((u) => u.role === 'guru')?.id || '' });
  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const item: ClassRoom = {
      id: generateId('cls'),
      name: form.name.trim(),
      program: form.program,
      level: form.level,
      phase: form.phase,
      homeroomTeacherId: form.homeroomTeacherId,
      academicYearId: db.academic_years.find((y) => y.isActive)?.id || db.academic_years[0]?.id || '',
      isActive: true,
    };
    await onSaveCollection('classes', [...db.classes, item], 'Tambah Kelas', item.name);
    setForm({ ...form, name: '' });
    onToast('success', `Kelas "${item.name}" berhasil ditambahkan.`);
  };
  const handleDelete = async (c: ClassRoom) => {
    await onSaveCollection('classes', db.classes.filter((x) => x.id !== c.id), 'Hapus Kelas', c.name);
    onToast('success', `Kelas "${c.name}" dihapus.`);
  };
  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <h1 className="text-lg font-bold text-slate-900">Data Kelas / Rombongan Belajar</h1>
      <form onSubmit={handleAdd} className="p-4 bg-slate-50 border border-slate-200 rounded grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Kelas *</label>
          <input type="text" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Contoh: Paket C - XII" className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Program</label>
          <select value={form.program} onChange={(e) => setForm({ ...form, program: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
            <option value="Paket A">Paket A</option>
            <option value="Paket B">Paket B</option>
            <option value="Paket C">Paket C</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Wali Kelas</label>
          <select value={form.homeroomTeacherId} onChange={(e) => setForm({ ...form, homeroomTeacherId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
            <option value="">- Pilih -</option>
            {db.users.filter((u) => u.role === 'guru').map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
          </select>
        </div>
        <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer">
          Tambah
        </button>
      </form>
      <div className="overflow-x-auto border border-slate-200 rounded">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
            <tr>
              <th className="py-2.5 px-3">Nama Kelas</th>
              <th className="py-2.5 px-3">Program</th>
              <th className="py-2.5 px-3">Fase</th>
              <th className="py-2.5 px-3">Wali Kelas</th>
              <th className="py-2.5 px-3 text-right">Hapus</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {db.classes.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-slate-500">
                  Belum ada data kelas. Silakan tambahkan kelas menggunakan formulir di atas.
                </td>
              </tr>
            ) : (
              db.classes.map((c) => (
                <tr key={c.id}>
                  <td className="py-2.5 px-3 font-medium text-slate-900">{c.name}</td>
                  <td className="py-2.5 px-3">{c.program}</td>
                  <td className="py-2.5 px-3">{c.phase || '-'}</td>
                  <td className="py-2.5 px-3 text-xs text-slate-600">{db.users.find((u) => u.id === c.homeroomTeacherId)?.fullName || '-'}</td>
                  <td className="py-2.5 px-3 text-right">
                    <button type="button" onClick={() => handleDelete(c)} aria-label={`Hapus kelas ${c.name}`} className="p-1.5 text-slate-500 hover:text-red-600 rounded cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const SubjectsSettingsPanel: React.FC<{
  db: ERaporDatabase;
  onSaveCollection: SettingsViewProps['onSaveCollection'];
  onToast: SettingsViewProps['onToast'];
}> = ({ db, onSaveCollection, onToast }) => {
  const [form, setForm] = useState({
    code: '',
    name: '',
    group: 'Kelompok Umum',
    classId: db.classes[0]?.id || '',
    teacherId: db.users.find((u) => u.role === 'guru')?.id || '',
    orderIndex: db.subjects.length + 1,
    kktp: 70,
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.classId) return;
    const item: Subject = {
      id: generateId('subj'),
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      group: form.group,
      parentLabel: '',
      orderIndex: Number(form.orderIndex) || 1,
      classId: form.classId,
      teacherId: form.teacherId,
      kktp: Number(form.kktp) || 70,
      isActive: true,
    };
    await onSaveCollection('subjects', [...db.subjects, item], 'Tambah Mapel', `${item.name} (${db.classes.find((c) => c.id === item.classId)?.name || ''})`);
    setForm({ ...form, code: '', name: '', orderIndex: db.subjects.length + 2 });
    onToast('success', `Mata pelajaran "${item.name}" ditambahkan.`);
  };

  const handleDelete = async (s: Subject) => {
    await onSaveCollection('subjects', db.subjects.filter((x) => x.id !== s.id), 'Hapus Mapel', s.name);
    onToast('success', `Mata pelajaran "${s.name}" dihapus.`);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
      <h1 className="text-lg font-bold text-slate-900">Data Mata Pelajaran</h1>
      <form onSubmit={handleAdd} className="p-4 bg-slate-50 border border-slate-200 rounded grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Kode</label>
          <input type="text" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="IPA" className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Mata Pelajaran *</label>
          <input type="text" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ilmu Pengetahuan Alam" className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Kelas</label>
          <select value={form.classId} onChange={(e) => setForm({ ...form, classId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
            {db.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Guru Pengampu</label>
          <select value={form.teacherId} onChange={(e) => setForm({ ...form, teacherId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white">
            {db.users.filter((u) => u.role === 'guru').map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
          </select>
        </div>
        <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0D6EFD] text-white rounded hover:bg-[#0B5ED7] cursor-pointer">
          Tambah
        </button>
      </form>
      <div className="overflow-x-auto border border-slate-200 rounded">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
            <tr>
              <th className="py-2.5 px-3 w-14 text-center">Urut</th>
              <th className="py-2.5 px-3">Kode</th>
              <th className="py-2.5 px-3">Nama Mata Pelajaran</th>
              <th className="py-2.5 px-3">Kelas</th>
              <th className="py-2.5 px-3">Guru Pengampu</th>
              <th className="py-2.5 px-3 text-right">Hapus</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {db.subjects.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-500">
                  {db.classes.length === 0
                    ? 'Belum ada data kelas. Silakan tambahkan kelas terlebih dahulu sebelum menambahkan mata pelajaran.'
                    : 'Belum ada data mata pelajaran. Silakan tambahkan mata pelajaran menggunakan formulir di atas.'}
                </td>
              </tr>
            ) : (
              db.subjects.slice().sort((a, b) => a.orderIndex - b.orderIndex).map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 px-3 text-center tabular-nums">{s.orderIndex}</td>
                  <td className="py-2.5 px-3 font-mono text-xs">{s.code || '-'}</td>
                  <td className="py-2.5 px-3 font-medium text-slate-900">{s.name}</td>
                  <td className="py-2.5 px-3 text-xs">{db.classes.find((c) => c.id === s.classId)?.name || '-'}</td>
                  <td className="py-2.5 px-3 text-xs text-slate-600">{db.users.find((u) => u.id === s.teacherId)?.fullName || '-'}</td>
                  <td className="py-2.5 px-3 text-right">
                    <button type="button" onClick={() => handleDelete(s)} aria-label={`Hapus mapel ${s.name}`} className="p-1.5 text-slate-500 hover:text-red-600 rounded cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const AcademicYearsPanel: React.FC<{
  db: ERaporDatabase;
  onSaveCollection: SettingsViewProps['onSaveCollection'];
  onToast: SettingsViewProps['onToast'];
}> = ({ db, onSaveCollection, onToast }) => {
  const [label, setLabel] = useState('');
  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    await onSaveCollection('academic_years', [...db.academic_years, { id: generateId('ay'), label: label.trim(), isActive: false }], 'Tambah Tahun Ajaran', label.trim());
    setLabel('');
    onToast('success', 'Tahun ajaran ditambahkan.');
  };
  const setActive = async (id: string) => {
    await onSaveCollection('academic_years', db.academic_years.map((y) => ({ ...y, isActive: y.id === id })), 'Aktifkan Tahun Ajaran', id);
    onToast('success', 'Tahun ajaran aktif diperbarui.');
  };
  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4 max-w-xl">
      <h1 className="text-lg font-bold text-slate-900">Tahun Ajaran</h1>
      <form onSubmit={handleAdd} className="flex gap-2">
        <input type="text" required value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Contoh: 2027/2028" className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded" />
        <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0D6EFD] text-white rounded cursor-pointer">Tambah</button>
      </form>
      <div className="divide-y divide-slate-200 border border-slate-200 rounded">
        {db.academic_years.map((y) => (
          <div key={y.id} className="px-4 py-3 flex items-center justify-between">
            <span className="font-medium text-slate-900 tabular-nums">{y.label}</span>
            {y.isActive ? (
              <span className="text-xs font-semibold text-emerald-700">Aktif</span>
            ) : (
              <button type="button" onClick={() => setActive(y.id)} className="text-xs font-medium text-[#0D6EFD] hover:underline cursor-pointer">Jadikan Aktif</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

const SemestersPanel: React.FC<{
  db: ERaporDatabase;
  onSaveCollection: SettingsViewProps['onSaveCollection'];
  onToast: SettingsViewProps['onToast'];
}> = ({ db, onSaveCollection, onToast }) => {
  const setActive = async (id: string) => {
    await onSaveCollection('semesters', db.semesters.map((s) => ({ ...s, isActive: s.id === id })), 'Aktifkan Semester', id);
    onToast('success', 'Semester aktif diperbarui.');
  };
  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4 max-w-xl">
      <h1 className="text-lg font-bold text-slate-900">Semester</h1>
      <div className="divide-y divide-slate-200 border border-slate-200 rounded">
        {db.semesters.map((s) => {
          const ay = db.academic_years.find((y) => y.id === s.academicYearId);
          return (
            <div key={s.id} className="px-4 py-3 flex items-center justify-between">
              <div>
                <div className="font-medium text-slate-900">Semester {s.label}</div>
                <div className="text-xs text-slate-500">Tahun Ajaran {ay?.label || '-'}</div>
              </div>
              {s.isActive ? (
                <span className="text-xs font-semibold text-emerald-700">Aktif</span>
              ) : (
                <button type="button" onClick={() => setActive(s.id)} className="text-xs font-medium text-[#0D6EFD] hover:underline cursor-pointer">Jadikan Aktif</button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const AccountSettingsPanel: React.FC<{
  user: SafeUser;
  token?: string;
  storageMode: 'firestore' | 'server' | 'local';
  db: ERaporDatabase;
  onToast: SettingsViewProps['onToast'];
}> = ({ user, token, storageMode, db, onToast }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [fbAuthEnabled, setFbAuthEnabled] = useState(() => isFirebaseEmailAuthEnabled());

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      onToast('error', 'Konfirmasi password baru tidak cocok.');
      return;
    }
    try {
      await changePassword({ currentPassword, newPassword }, token);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onToast('success', 'Password Anda berhasil diperbarui.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal mengubah password.');
    }
  };

  const handleCloudSync = async () => {
    setSyncing(true);
    try {
      const res = await syncDatabaseToFirestore(db);
      if (res.skippedLegacyUsers.length > 0) {
        onToast(
          'info',
          `Berhasil menyinkronkan ${res.synced} data ke Cloud Firestore. Silakan daftarkan ulang ${res.skippedLegacyUsers.length} akun guru lama di menu Data Guru agar bisa login dari HP/komputer lain.`
        );
      } else {
        onToast('success', `Berhasil menyinkronkan ${res.synced} dokumen ke Cloud Firestore.`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Sinkronisasi Firestore gagal.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-4 max-w-xl">
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <h1 className="text-lg font-bold text-slate-900">Pengaturan Akun &amp; Ganti Password</h1>
        <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded p-3">
          Masuk sebagai <strong>{user.fullName}</strong> (username: <code className="font-mono">{user.username}</code> · peran: {user.role})
        </div>
        <form onSubmit={handleChangePassword} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Password Lama</label>
            <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Password Baru (min. 6 karakter)</label>
            <input type="password" required minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Ulangi Password Baru</label>
            <input type="password" required minLength={6} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
          </div>
          <button type="submit" className="inline-flex items-center gap-2 px-5 py-2 bg-[#0D6EFD] text-white text-sm font-medium rounded hover:bg-[#0B5ED7] cursor-pointer">
            <Save className="w-4 h-4" /> Perbarui Password
          </button>
        </form>
      </div>

      {user.role === 'operator' && (
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Sinkronisasi Firebase Cloud Firestore</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Mode penyimpanan aktif saat ini:{' '}
            <strong>
              {storageMode === 'firestore'
                ? 'Firebase Cloud Firestore'
                : storageMode === 'local'
                  ? 'Penyimpanan Browser Permanen (IndexedDB — Hosting Statis)'
                  : 'Penyimpanan Server Persisten (siap disinkronkan ke Firestore)'}
            </strong>
            .{' '}
            {storageMode === 'firestore'
              ? 'Seluruh akun guru, siswa, kelas, nilai, dan pengaturan sudah tersinkron otomatis ke Cloud Firestore sehingga langsung bisa dibuka dan login dari HP maupun komputer lain.'
              : storageMode === 'local'
                ? 'Saat ini Email/Password di Firebase Console (proyek gen-lang-client-0335026026) belum diaktifkan, sehingga akun guru dan data di Vercel masih tersimpan lokal di browser ini saja dan belum terbaca di HP/komputer lain. Buka Firebase Console → Authentication → Sign-in method → aktifkan Email/Password, lalu login ulang sebagai Operator (admin) untuk sinkronisasi otomatis ke semua perangkat.'
                : 'Data tersimpan pada server host ini. Agar akun guru dan data langsung terbaca di Vercel, HP, maupun komputer lain, buka Firebase Console (gen-lang-client-0335026026) → Authentication → Sign-in method → aktifkan Email/Password, lalu login ulang sebagai Operator (admin).'}
          </p>
          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer select-none py-1">
            <input
              type="checkbox"
              checked={fbAuthEnabled}
              onChange={(e) => {
                const next = e.target.checked;
                setFbAuthEnabled(next);
                setFirebaseEmailAuthEnabled(next);
                onToast(
                  'info',
                  next
                    ? 'Sinkronisasi login Firebase diaktifkan. Silakan login ulang setelah Email/Password aktif di Firebase Console.'
                    : 'Sinkronisasi login Firebase dinonaktifkan.'
                );
              }}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>Aktifkan autentikasi Firebase Email/Password saat login berikutnya</span>
          </label>
          <button
            type="button"
            disabled={syncing}
            onClick={handleCloudSync}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#0E7C3A] text-white rounded hover:bg-[#0B6630] disabled:opacity-60 cursor-pointer"
          >
            <CloudUpload className="w-4 h-4" />
            {syncing ? 'Menyinkronkan...' : 'Sinkronkan ke Cloud Firestore'}
          </button>
        </div>
      )}
    </div>
  );
};

const BackupSettingsPanel: React.FC<{
  db: ERaporDatabase;
  token?: string;
  onDatabaseReplaced: (nextDb: ERaporDatabase) => void;
  onToast: SettingsViewProps['onToast'];
}> = ({ db, token, onDatabaseReplaced, onToast }) => {
  const fileRef = useRef<HTMLInputElement>(null);

  const handleDownloadBackup = () => {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Backup_ERAPOR_PKBM_AN-NUR_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('success', 'File backup JSON berhasil diunduh.');
  };

  const handleRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const restored = await restoreBackupToBackend(json, token);
      onDatabaseReplaced(restored);
      onToast('success', 'Backup data berhasil dipulihkan.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gagal memulihkan file backup.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4 max-w-xl">
      <h1 className="text-lg font-bold text-slate-900">Backup &amp; Pulihkan Data</h1>
      <p className="text-xs text-slate-600">
        Unduh seluruh data siswa, kelas, mata pelajaran, nilai Sumatif/SAS, absensi, ekstrakurikuler, dan pengaturan lembaga dalam format JSON.
      </p>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={handleDownloadBackup} className="inline-flex items-center gap-2 px-4 py-2 bg-[#0D6EFD] text-white text-sm font-medium rounded hover:bg-[#0B5ED7] cursor-pointer">
          <Download className="w-4 h-4" /> Unduh Backup JSON
        </button>
        <input ref={fileRef} type="file" accept="application/json" onChange={handleRestore} className="hidden" />
        <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-300 text-slate-700 text-sm font-medium rounded hover:bg-slate-50 cursor-pointer">
          <Upload className="w-4 h-4" /> Pulihkan dari Backup
        </button>
      </div>
    </div>
  );
};
