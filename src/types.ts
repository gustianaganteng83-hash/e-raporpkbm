export type UserRole = 'operator' | 'guru';

export interface UserAccount {
  id: string;
  username: string;
  passwordHash?: string;
  passwordSalt?: string;
  fullName: string;
  nip: string;
  role: UserRole;
  isActive: boolean;
  phone: string;
  homeroomClassId: string;
  assignedClassIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Student {
  id: string;
  nis: string;
  nisn: string;
  fullName: string;
  gender: 'L' | 'P';
  birthPlace: string;
  birthDate: string;
  religion: string;
  familyStatus: string;
  childOrder: string;
  address: string;
  phone: string;
  previousSchool: string;
  acceptedDate: string;
  fatherName: string;
  motherName: string;
  parentAddress: string;
  fatherJob: string;
  motherJob: string;
  guardianName: string;
  guardianJob: string;
  guardianAddress: string;
  classId: string;
  entryYear: string;
  photoUrl: string;
  isActive: boolean;
}

export interface ClassRoom {
  id: string;
  name: string;
  program: string; // Paket A / Paket B / Paket C
  level: string;   // Kelas 1..12
  phase: string;   // A..F
  homeroomTeacherId: string;
  academicYearId: string;
  isActive: boolean;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  group: string; // Kelompok Umum, Pemberdayaan, Muatan Lokal, Pilihan
  parentLabel?: string; // Optional sub-group label like "Pendidikan Agama Islam"
  orderIndex: number;
  classId: string;
  teacherId: string;
  kktp: number;
  isActive: boolean;
}

export interface TeacherAssignment {
  id: string;
  teacherId: string;
  classId: string;
  subjectId: string;
  academicYearId: string;
  semesterId: string;
}

export interface AcademicYear {
  id: string;
  label: string;
  isActive: boolean;
}

export interface Semester {
  id: string;
  label: 'Ganjil' | 'Genap';
  academicYearId: string;
  reportDate: string;
  isActive: boolean;
}

export interface AssessmentWeight {
  id: string;
  subjectId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  summativeWeight: number;
  sasWeight: number;
  updatedAt: string;
}

export interface SummativeAssessment {
  id: string;
  subjectId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  hNumber: number;
  code: string; // H1, H2, H3, ...
  title: string;
  topic: string;
  description: string;
  date: string;
  createdAt: string;
}

export interface SummativeScore {
  id: string; // `${assessmentId}__${studentId}`
  assessmentId: string;
  subjectId: string;
  classId: string;
  studentId: string;
  score: number | null;
  note: string;
  updatedAt: string;
}

export interface SasScore {
  id: string; // `${subjectId}__${classId}__${semesterId}__${studentId}`
  subjectId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  studentId: string;
  score: number | null;
  ptsScore?: number | null;
  note: string;
  description: string;
  updatedAt: string;
}

export type SubmissionStatus =
  | 'belum_lengkap'
  | 'siap_dikirim'
  | 'sudah_dikirim'
  | 'perlu_diperbaiki'
  | 'diverifikasi';

export interface SubmissionHistoryItem {
  status: SubmissionStatus;
  byUserId: string;
  byUserName: string;
  timestamp: string;
  note: string;
}

export interface GradeSubmission {
  id: string; // `${subjectId}__${classId}__${semesterId}`
  subjectId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  teacherId: string;
  status: SubmissionStatus;
  submittedAt: string;
  verifiedAt: string;
  note: string;
  history: SubmissionHistoryItem[];
}

export interface AttendanceRecord {
  id: string; // `${studentId}__${classId}__${semesterId}`
  studentId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  sick: number;
  permit: number;
  absent: number;
  updatedAt: string;
}

export interface TeacherNote {
  id: string; // `${studentId}__${classId}__${semesterId}`
  studentId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  note: string;
  parentResponse: string;
  updatedAt: string;
}

export interface Achievement {
  id: string;
  studentId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  type: string;
  level: string;
  date: string;
  description: string;
}

export interface Cocurricular {
  id: string;
  studentId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  activityName: string;
  theme: string;
  goal: string;
  description: string;
  progress: string;
}

export interface Extracurricular {
  id: string;
  name: string;
  coachName: string;
  description: string;
  isActive: boolean;
}

export interface ExtracurricularMember {
  id: string; // `${extracurricularId}__${studentId}__${semesterId}`
  extracurricularId: string;
  studentId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  predicate: 'Sangat Baik' | 'Baik' | 'Cukup' | 'Kurang' | '';
  score: string;
  description: string;
}

export interface ReportCardSnapshot {
  id: string;
  studentId: string;
  classId: string;
  academicYearId: string;
  semesterId: string;
  issuedDate: string;
  totalScore: number;
  averageScore: number;
  subjectCount: number;
  updatedAt: string;
}

export interface InstitutionSettings {
  id: string;
  institutionName: string;
  ministryLine: string;
  programTitle: string;
  programShort: string;
  npsn: string;
  address: string;
  district: string;
  city: string;
  province: string;
  postalCode: string;
  phone: string;
  email: string;
  website: string;
  principalName: string;
  principalNip: string;
  reportDate: string;
  reportDateCity: string;
  leftLogoUrl: string;
  rightLogoUrl: string;
  coverLogoUrl: string;
  showWatermark: boolean;
  showQrCode: boolean;
  paperSize: 'A4' | 'F4';
  marginMm: number;
  defaultSummativeWeight: number;
  defaultSasWeight: number;
  allowTeacherEditWeight: boolean;
  requireAllScoresBeforeSubmit: boolean;
}

export interface ActivityLog {
  id: string;
  userId: string;
  userName: string;
  role: string;
  action: string;
  detail: string;
  timestamp: string;
}

export interface ERaporDatabase {
  users: UserAccount[];
  students: Student[];
  classes: ClassRoom[];
  subjects: Subject[];
  teacher_assignments: TeacherAssignment[];
  academic_years: AcademicYear[];
  semesters: Semester[];
  assessment_weights: AssessmentWeight[];
  summative_assessments: SummativeAssessment[];
  summative_scores: SummativeScore[];
  sas_scores: SasScore[];
  grade_submissions: GradeSubmission[];
  attendance: AttendanceRecord[];
  teacher_notes: TeacherNote[];
  achievements: Achievement[];
  cocurricular: Cocurricular[];
  extracurricular: Extracurricular[];
  extracurricular_members: ExtracurricularMember[];
  report_cards: ReportCardSnapshot[];
  institution_settings: InstitutionSettings;
  activity_logs: ActivityLog[];
}

export type SafeUser = Omit<UserAccount, 'passwordHash' | 'passwordSalt'>;

export interface SessionInfo {
  user: SafeUser;
  academicYearId: string;
  semesterId: string;
  token?: string;
  storageMode: 'firestore' | 'server' | 'local';
}

export type ActiveRoute =
  | { page: 'dashboard' }
  | { page: 'subjects' }
  | { page: 'subject_detail'; subjectId: string; tab?: 'bobot' | 'penilaian'; subTab?: 'sumatif' | 'sas' | 'kirim' }
  | { page: 'students' }
  | { page: 'attendance' }
  | { page: 'teacher_notes' }
  | { page: 'achievements' }
  | { page: 'grade_status' }
  | { page: 'cocurricular' }
  | { page: 'report_cards' }
  | { page: 'extracurricular'; extraId?: string }
  | { page: 'settings'; section: SettingsSection };

export type SettingsSection =
  | 'pkbm'
  | 'logo'
  | 'kop'
  | 'teachers'
  | 'classes'
  | 'subjects'
  | 'academic_years'
  | 'semesters'
  | 'grading'
  | 'account'
  | 'backup';
