import React, { useState } from 'react';
import {
  Calendar,
  Clock,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  MonitorSmartphone,
  ShieldCheck,
  TrendingUp,
  User,
  Users,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import type { PublicBootstrapInfo } from '../services/dataService';
import { PKBM_LOGO_PATH } from '../services/seedData';

interface LoginPageProps {
  bootstrapInfo: PublicBootstrapInfo | null;
  onLogin: (params: {
    username: string;
    password: string;
    academicYearId: string;
    semesterId: string;
  }) => Promise<void>;
}

export const LoginPage: React.FC<LoginPageProps> = ({ bootstrapInfo, onLogin }) => {
  const years = bootstrapInfo?.academic_years || [];
  const semesters = bootstrapInfo?.semesters || [];

  const defaultYearId = years.find((y) => y.isActive)?.id || years[0]?.id || 'ay_2026_2027';
  const defaultSemId = semesters.find((s) => s.isActive)?.id || semesters[0]?.id || 'sem_2026_ganjil';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [academicYearId, setAcademicYearId] = useState(defaultYearId);
  const [semesterId, setSemesterId] = useState(defaultSemId);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const logoSrc = bootstrapInfo?.leftLogoUrl || PKBM_LOGO_PATH;
  const institutionName = bootstrapInfo?.institutionName || 'PKBM AN-NUR';
  const city = bootstrapInfo?.city || 'Kota Tasikmalaya';

  const effectiveYearId = years.some((y) => y.id === academicYearId) ? academicYearId : defaultYearId;
  const effectiveSemId = semesters.some((s) => s.id === semesterId) ? semesterId : defaultSemId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Silakan masukkan username dan password Anda.');
      return;
    }
    setLoading(true);
    try {
      await onLogin({
        username: username.trim(),
        password,
        academicYearId: effectiveYearId,
        semesterId: effectiveSemId,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal. Periksa kembali akun Anda.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col lg:flex-row bg-[#F7F9FB]">
      {/* Left Hero Panel (matches RDM 4.0 split-screen aesthetic) */}
      <div className="hidden lg:flex lg:w-[60%] relative overflow-hidden flex-col justify-between bg-[#E6EFF5] border-r border-slate-200">
        <img
          src="/src/assets/images/pkbm_login_illustration_1797696820524.jpg"
          alt="Ilustrasi Kegiatan Belajar PKBM AN-NUR"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-right-bottom opacity-95"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#EEF4F8]/90 via-[#EEF4F8]/38 to-transparent pointer-events-none" />
        <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-white/95 via-white/75 to-transparent pointer-events-none" />

        {/* Top Brand Lockup */}
        <div className="relative z-10 p-10">
          <div className="flex items-center gap-3.5">
            <img
              src={logoSrc}
              alt={`Logo ${institutionName}`}
              className="w-12 h-12 object-contain shrink-0"
            />
            <div>
              <div className="text-xl font-bold tracking-tight text-[#0E5AA7] leading-none">
                E-RAPOR
              </div>
              <div className="text-xs font-semibold text-[#0E7C3A] tracking-wide mt-1">
                {institutionName} · {city}
              </div>
            </div>
          </div>
        </div>

        {/* Middle Headline & 4 Feature Tiles */}
        <div className="relative z-10 px-10 pb-8 max-w-xl">
          <h1 className="text-4xl font-bold text-[#142D4C] leading-[1.15] tracking-tight mb-6 text-balance">
            Sistem Rapor Digital
            <span className="block text-[#0E7C3A]">{institutionName}</span>
            <span className="block text-2xl font-semibold text-slate-700 mt-1">yang Modern &amp; Terpadu</span>
          </h1>

          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            {[
              { icon: FileText, title: 'Rapor Digital', desc: 'Kelola & cetak rapor dengan mudah', color: 'text-[#0E7C3A]' },
              { icon: Users, title: 'Peserta Didik', desc: 'Data siswa & kelas terintegrasi', color: 'text-[#0D6EFD]' },
              { icon: TrendingUp, title: 'Perkembangan', desc: 'Rekap Sumatif H & SAS akurat', color: 'text-[#D97706]' },
              { icon: ShieldCheck, title: 'Aman & Valid', desc: 'Hak akses Operator & Guru terpisah', color: 'text-[#0E5AA7]' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="bg-white/92 backdrop-blur-sm border border-slate-200/80 rounded-lg p-3.5 text-center shadow-sm"
                >
                  <Icon className={`w-6 h-6 mx-auto mb-2 ${item.color}`} />
                  <div className="text-xs font-semibold text-slate-800 leading-tight">{item.title}</div>
                  <div className="text-[11px] text-slate-500 mt-1 leading-tight">{item.desc}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bottom 4 Value Points + Institution Emblem */}
        <div className="relative z-10 px-10 pb-6 flex items-center justify-between gap-4">
          <div className="grid grid-cols-4 gap-5 text-slate-700">
            {[
              { icon: ShieldCheck, title: 'Terintegrasi', sub: 'Satu basis data terpusat' },
              { icon: Clock, title: 'Efisien', sub: 'Hitung nilai akhir otomatis' },
              { icon: MonitorSmartphone, title: 'Akses Mudah', sub: 'Nyaman di desktop & HP' },
              { icon: CheckCircle2, title: 'Transparan', sub: 'Riwayat kirim & verifikasi' },
            ].map((v) => {
              const Icon = v.icon;
              return (
                <div key={v.title} className="flex items-start gap-2">
                  <Icon className="w-4 h-4 text-[#0E5AA7] shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-slate-800 leading-none">{v.title}</div>
                    <div className="text-[10.5px] text-slate-500 mt-1 leading-tight">{v.sub}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right Login Card Panel */}
      <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-10 bg-white lg:bg-[#F7F9FB]">
        <div className="w-full max-w-[420px] bg-white border border-slate-200 rounded-md p-7 sm:p-9 shadow-sm">
          {/* Mobile + Desktop Card Header */}
          <div className="flex items-center gap-3.5 mb-5">
            <img
              src={logoSrc}
              alt={`Logo ${institutionName}`}
              className="w-12 h-12 object-contain shrink-0"
            />
            <div>
              <h2 className="text-base font-medium text-slate-700 leading-tight">
                E-Rapor Digital
              </h2>
              <div className="text-lg font-bold text-slate-900 tracking-tight leading-tight">
                {institutionName}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">{city}</div>
            </div>
          </div>

          <p className="text-sm text-slate-500 mb-5">
            Silahkan login menggunakan akun Anda
          </p>

          {error && (
            <div
              role="alert"
              className="mb-4 px-3.5 py-2.5 bg-red-50 border border-red-200 rounded text-xs font-medium text-red-700"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {/* Username input-group */}
            <div>
              <label htmlFor="login-username" className="sr-only">
                Username
              </label>
              <div className="flex items-stretch border border-slate-300 rounded overflow-hidden focus-within:border-[#0D6EFD] focus-within:ring-2 focus-within:ring-[#0D6EFD]/15 bg-white">
                <span className="w-10 bg-[#ECEFF1] border-r border-slate-300 flex items-center justify-center text-slate-500 shrink-0">
                  <User className="w-4 h-4" />
                </span>
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Username"
                  className="w-full px-3 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 outline-none"
                />
              </div>
            </div>

            {/* Password input-group */}
            <div>
              <label htmlFor="login-password" className="sr-only">
                Password
              </label>
              <div className="flex items-stretch border border-slate-300 rounded overflow-hidden focus-within:border-[#0D6EFD] focus-within:ring-2 focus-within:ring-[#0D6EFD]/15 bg-white">
                <span className="w-10 bg-[#ECEFF1] border-r border-slate-300 flex items-center justify-center text-slate-500 shrink-0">
                  <KeyRound className="w-4 h-4" />
                </span>
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="w-full px-3 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                  className="w-10 bg-[#F8FAFC] border-l border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-700 cursor-pointer shrink-0"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Academic Year selector */}
            <div>
              <label htmlFor="login-year" className="sr-only">
                Tahun Ajaran
              </label>
              <div className="flex items-stretch border border-slate-300 rounded overflow-hidden focus-within:border-[#0D6EFD] focus-within:ring-2 focus-within:ring-[#0D6EFD]/15 bg-white">
                <span className="w-10 bg-[#ECEFF1] border-r border-slate-300 flex items-center justify-center text-slate-500 shrink-0">
                  <Calendar className="w-4 h-4" />
                </span>
                <select
                  id="login-year"
                  value={effectiveYearId}
                  onChange={(e) => setAcademicYearId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm text-slate-800 bg-white outline-none cursor-pointer"
                >
                  {years.length === 0 ? (
                    <option value="ay_2026_2027">2026/2027</option>
                  ) : (
                    years.map((y) => (
                      <option key={y.id} value={y.id}>
                        {y.label}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {/* Semester selector */}
            <div>
              <label htmlFor="login-semester" className="sr-only">
                Semester
              </label>
              <div className="flex items-stretch border border-slate-300 rounded overflow-hidden focus-within:border-[#0D6EFD] focus-within:ring-2 focus-within:ring-[#0D6EFD]/15 bg-white">
                <span className="w-10 bg-[#ECEFF1] border-r border-slate-300 flex items-center justify-center text-slate-500 shrink-0">
                  <Calendar className="w-4 h-4" />
                </span>
                <select
                  id="login-semester"
                  value={effectiveSemId}
                  onChange={(e) => setSemesterId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm text-slate-800 bg-white outline-none cursor-pointer"
                >
                  {semesters.length === 0 ? (
                    <>
                      <option value="sem_2026_ganjil">Ganjil</option>
                      <option value="sem_2026_genap">Genap</option>
                    </>
                  ) : (
                    semesters.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-between gap-4">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-[#0D6EFD] hover:bg-[#0B5ED7] disabled:opacity-60 text-white text-sm font-medium rounded transition-colors cursor-pointer whitespace-nowrap min-w-[110px]"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Masuk...
                  </>
                ) : (
                  'Login'
                )}
              </button>
              <span className="text-xs text-slate-500 text-right leading-snug">
                Akun dibuat oleh Operator
                <span className="block font-medium text-slate-600 whitespace-nowrap">{institutionName}</span>
              </span>
            </div>
          </form>

          <div className="mt-6 pt-4 border-t border-slate-100 text-xs text-slate-500 leading-relaxed space-y-1">
            <p>
              Aplikasi resmi pengolahan nilai dan rapor digital untuk Operator dan Guru {institutionName}.
            </p>
            <p className="text-slate-400">
              Akses awal operator: gunakan username <strong className="text-slate-600">admin</strong> (segera ganti password melalui Pengaturan Akun).
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
