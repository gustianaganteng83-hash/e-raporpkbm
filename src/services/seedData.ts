import type { ERaporDatabase, InstitutionSettings } from '../types';
import { hashPassword } from '../utils/crypto';

export const PKBM_LOGO_PATH = '/assets/aistudio/WhatsApp_Image_2026-12-14_at_10.27.50_41157ad2.png';

export const DEFAULT_INSTITUTION_SETTINGS: InstitutionSettings = {
  id: 'default',
  institutionName: 'PKBM AN-NUR',
  ministryLine: 'KEMENTERIAN PENDIDIKAN DASAR DAN MENENGAH',
  programTitle: 'PUSAT KEGIATAN BELAJAR MASYARAKAT',
  programShort: 'PKBM',
  npsn: 'P9948123',
  address: 'Jl. Perintis Kemerdekaan No. 45, Kel. Sambongjaya',
  district: 'Mangkubumi',
  city: 'Kota Tasikmalaya',
  province: 'Jawa Barat',
  postalCode: '46181',
  phone: '(0265) 341890',
  email: 'pkbm.annur.tasik@gmail.com',
  website: 'https://pkbmannur.sch.id',
  principalName: 'H. Deden Ahmad Fauzi, M.Pd.',
  principalNip: '-',
  reportDate: '2026-12-18',
  reportDateCity: 'Tasikmalaya',
  leftLogoUrl: PKBM_LOGO_PATH,
  rightLogoUrl: PKBM_LOGO_PATH,
  coverLogoUrl: PKBM_LOGO_PATH,
  showWatermark: true,
  showQrCode: true,
  paperSize: 'A4',
  marginMm: 14,
  defaultSummativeWeight: 60,
  defaultSasWeight: 40,
  allowTeacherEditWeight: true,
  requireAllScoresBeforeSubmit: true,
};

export async function createSeedDatabase(): Promise<ERaporDatabase> {
  const adminHash = await hashPassword('admin123');
  const now = new Date().toISOString();

  return {
    users: [
      {
        id: 'usr_admin',
        username: 'admin',
        passwordHash: adminHash.hash,
        passwordSalt: adminHash.salt,
        fullName: 'Operator PKBM AN-NUR',
        nip: '-',
        role: 'operator',
        isActive: true,
        phone: '',
        homeroomClassId: '',
        createdAt: now,
        updatedAt: now,
      },
    ],
    academic_years: [
      { id: 'ay_2025_2026', label: '2025/2026', isActive: false },
      { id: 'ay_2026_2027', label: '2026/2027', isActive: true },
    ],
    semesters: [
      { id: 'sem_2026_ganjil', label: 'Ganjil', academicYearId: 'ay_2026_2027', reportDate: '2026-12-18', isActive: true },
      { id: 'sem_2026_genap', label: 'Genap', academicYearId: 'ay_2026_2027', reportDate: '2027-06-19', isActive: false },
    ],
    classes: [],
    subjects: [],
    teacher_assignments: [],
    students: [],
    assessment_weights: [],
    summative_assessments: [],
    summative_scores: [],
    sas_scores: [],
    grade_submissions: [],
    attendance: [],
    teacher_notes: [],
    achievements: [],
    cocurricular: [],
    extracurricular: [
      {
        id: 'ext_pramuka',
        name: 'Pramuka',
        coachName: '',
        description: 'Kegiatan kepramukaan untuk pembentukan karakter, kedisiplinan, dan kerja sama.',
        isActive: true,
      },
    ],
    extracurricular_members: [],
    report_cards: [],
    institution_settings: DEFAULT_INSTITUTION_SETTINGS,
    activity_logs: [],
  };
}
