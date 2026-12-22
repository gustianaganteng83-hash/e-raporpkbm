import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  ACCESS_DENIED_MESSAGE,
  canUserAccessClass,
  canUserAccessSubject,
  filterDatabaseForUser,
  getAuthorizedClasses,
  normalizeAssignedClassIds,
  validateAndMergeScopedWrite,
} from './access';
import {
  formatNisNisnCell,
  getTemplateHNumbers,
  parseGradeImportWorkbook,
} from './gradeExcel';
import { buildCompetencyDescription, buildSummativeNote } from './grading';
import type {
  ClassRoom,
  SasScore,
  Student,
  Subject,
  SummativeAssessment,
  SummativeScore,
  UserAccount,
} from '../types';

function makeStudent(overrides: Partial<Student>): Student {
  return {
    id: overrides.id || 'stu1',
    nis: overrides.nis || '1001',
    nisn: overrides.nisn || '001001',
    fullName: overrides.fullName || 'Siswa Uji',
    gender: 'L',
    birthPlace: 'Tasikmalaya',
    birthDate: '2010-01-01',
    religion: 'Islam',
    familyStatus: 'Anak Kandung',
    childOrder: '1',
    address: 'Jl. Merdeka',
    phone: '',
    previousSchool: '',
    acceptedDate: '',
    fatherName: '',
    motherName: '',
    parentAddress: '',
    fatherJob: '',
    motherJob: '',
    guardianName: '',
    guardianJob: '',
    guardianAddress: '',
    classId: overrides.classId || 'cls_7a',
    entryYear: '2026',
    photoUrl: '',
    isActive: true,
    ...overrides,
  };
}

const operatorUser: UserAccount = {
  id: 'u_op',
  username: 'admin',
  fullName: 'Operator',
  nip: '-',
  role: 'operator',
  isActive: true,
  phone: '',
  homeroomClassId: '',
  assignedClassIds: [],
  createdAt: '',
  updatedAt: '',
};

const guruA: UserAccount = {
  id: 'u_guru_a',
  username: 'guru_a',
  fullName: 'Guru A',
  nip: '111',
  role: 'guru',
  isActive: true,
  phone: '',
  homeroomClassId: 'cls_7a',
  assignedClassIds: ['cls_7a'],
  createdAt: '',
  updatedAt: '',
};

const classes: ClassRoom[] = [
  { id: 'cls_7a', name: 'Kelas 7A', program: 'Paket B', level: 'VII', phase: 'D', homeroomTeacherId: 'u_guru_a', academicYearId: 'y1', isActive: true },
  { id: 'cls_7b', name: 'Kelas 7B', program: 'Paket B', level: 'VII', phase: 'D', homeroomTeacherId: 'u_guru_b', academicYearId: 'y1', isActive: true },
];

const subjects: Subject[] = [
  { id: 'subj_mtk_7a', name: 'Matematika', code: 'MTK', classId: 'cls_7a', teacherId: 'u_guru_a', group: 'Wajib', orderIndex: 1, kktp: 75, isActive: true },
  { id: 'subj_mtk_7b', name: 'Matematika', code: 'MTK', classId: 'cls_7b', teacherId: 'u_guru_b', group: 'Wajib', orderIndex: 1, kktp: 75, isActive: true },
];

const students: Student[] = [
  makeStudent({ id: 'stu_a1', nis: '101', nisn: '009901', fullName: 'Ahmad 7A', classId: 'cls_7a' }),
  makeStudent({ id: 'stu_b1', nis: '201', nisn: '009902', fullName: 'Budi 7B', classId: 'cls_7b' }),
];

test('access: Operator has unrestricted access while Guru A is strictly scoped to 7A', () => {
  assert.equal(canUserAccessClass(operatorUser, 'cls_7b', classes, subjects, []), true);
  assert.equal(canUserAccessClass(guruA, 'cls_7a', classes, subjects, []), true);
  assert.equal(canUserAccessClass(guruA, 'cls_7b', classes, subjects, []), false);

  assert.equal(canUserAccessSubject(guruA, subjects[0], classes, subjects, []), true);
  assert.equal(canUserAccessSubject(guruA, subjects[1], classes, subjects, []), false);

  assert.deepEqual(getAuthorizedClasses(operatorUser, classes, subjects, []).map((c) => c.id), ['cls_7a', 'cls_7b']);
  assert.deepEqual(getAuthorizedClasses(guruA, classes, subjects, []).map((c) => c.id), ['cls_7a']);

  const rawDb = {
    users: [
      { ...operatorUser, passwordHash: 'secret', passwordSalt: 'salt' },
      { ...guruA, passwordHash: 'secret2', passwordSalt: 'salt2' },
    ],
    classes,
    subjects,
    teacher_assignments: [],
    students,
    assessment_weights: [],
    summative_assessments: [],
    summative_scores: [],
    sas_scores: [],
    grade_submissions: [],
    attendance: [
      { id: 'att_a', classId: 'cls_7a', studentId: 'stu_a1', sick: 0, permit: 0, absent: 0 },
      { id: 'att_b', classId: 'cls_7b', studentId: 'stu_b1', sick: 1, permit: 0, absent: 0 },
    ],
    teacher_notes: [],
    achievements: [],
    cocurricular: [],
    extracurricular_members: [],
    report_cards: [],
    activity_logs: [
      { id: 'l1', userId: 'u_guru_a', action: 'A' },
      { id: 'l2', userId: 'u_op', action: 'B' },
    ],
  };

  const scopedOp = filterDatabaseForUser(rawDb, operatorUser);
  assert.equal(scopedOp.students.length, 2);
  assert.equal(scopedOp.users[0].passwordHash, undefined);

  const scopedA = filterDatabaseForUser(rawDb, guruA);
  assert.deepEqual(scopedA.classes.map((c: ClassRoom) => c.id), ['cls_7a']);
  assert.deepEqual(scopedA.students.map((s: Student) => s.id), ['stu_a1']);
  assert.deepEqual(scopedA.subjects.map((s: Subject) => s.id), ['subj_mtk_7a']);
  assert.deepEqual(scopedA.attendance.map((a: any) => a.id), ['att_a']);
  assert.deepEqual(scopedA.activity_logs.map((l: any) => l.id), ['l1']);
});

test('access: validateAndMergeScopedWrite rejects cross-class write with 403 and safely merges allowed write', () => {
  const existingDb = {
    classes,
    subjects,
    teacher_assignments: [],
    students,
    institution_settings: { name: 'PKBM' },
  };

  // Guru cannot modify institution_settings
  const deniedSettings = validateAndMergeScopedWrite(existingDb, guruA, 'institution_settings', { name: 'Hacked' });
  assert.equal(deniedSettings.ok, false);
  if (!deniedSettings.ok) assert.equal(deniedSettings.status, 403);

  // Guru A cannot write a student belonging to Kelas 7B
  const deniedCrossClass = validateAndMergeScopedWrite(existingDb, guruA, 'students', [
    makeStudent({ id: 'stu_b_hack', classId: 'cls_7b', fullName: 'Penyusup' }),
  ]);
  assert.equal(deniedCrossClass.ok, false);
  if (!deniedCrossClass.ok) {
    assert.equal(deniedCrossClass.status, 403);
    assert.equal(deniedCrossClass.error, ACCESS_DENIED_MESSAGE);
  }

  // Guru A saving Kelas 7A MUST preserve Kelas 7B untouched!
  const allowedSave = validateAndMergeScopedWrite(existingDb, guruA, 'students', [
    makeStudent({ id: 'stu_a1', classId: 'cls_7a', fullName: 'Ahmad 7A Revisi' }),
    makeStudent({ id: 'stu_a2', classId: 'cls_7a', fullName: 'Citra 7A Baru' }),
  ]);
  assert.equal(allowedSave.ok, true);
  if (allowedSave.ok) {
    const merged = allowedSave.value as Student[];
    assert.equal(merged.length, 3);
    assert.equal(merged.some((s) => s.id === 'stu_b1' && s.fullName === 'Budi 7B'), true);
    assert.equal(merged.some((s) => s.id === 'stu_a2'), true);
  }

  assert.deepEqual(normalizeAssignedClassIds(['cls_7a', ''], 'cls_7b').sort(), ['cls_7a', 'cls_7b']);
});

test('gradeExcel: getTemplateHNumbers returns H1..H10 minimum and expands beyond H10', () => {
  assert.deepEqual(getTemplateHNumbers([]), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

  const twelveAssessments: SummativeAssessment[] = Array.from({ length: 12 }, (_, idx) => ({
    id: `h_${idx + 1}`,
    subjectId: 'subj_mtk_7a',
    classId: 'cls_7a',
    academicYearId: 'y1',
    semesterId: 'sem1',
    hNumber: idx + 1,
    code: `H${idx + 1}`,
    title: `H${idx + 1}`,
    topic: `Bab ${idx + 1}`,
    description: '',
    date: '2026-10-01',
    createdAt: '',
  }));
  assert.deepEqual(getTemplateHNumbers(twelveAssessments), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(formatNisNisnCell(students[0]), '101 / 009901');
});

function buildWorkbookBuffer(rows: Record<string, any>[], infoRows?: Record<string, any>[]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Nilai');
  if (infoRows) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(infoRows), 'Info_Mapel');
  }
  const u8 = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Uint8Array;
  const copy = new ArrayBuffer(u8.byteLength);
  new Uint8Array(copy).set(u8);
  return copy;
}

test('gradeExcel: parseGradeImportWorkbook validates NISN matching, bounds, duplicates, conflicts, and mismatch', () => {
  const classStudents = [
    makeStudent({ id: 'stu_a1', nis: '101', nisn: '009901', fullName: 'Ahmad 7A', classId: 'cls_7a' }),
    makeStudent({ id: 'stu_a2', nis: '102', nisn: '009902', fullName: 'Citra 7A', classId: 'cls_7a' }),
  ];
  const assessments: SummativeAssessment[] = [
    {
      id: 'h1',
      subjectId: 'subj_mtk_7a',
      classId: 'cls_7a',
      academicYearId: 'y1',
      semesterId: 'sem1',
      hNumber: 1,
      code: 'H1',
      title: 'H1',
      topic: 'Bilangan Bulat',
      description: '',
      date: '2026-09-01',
      createdAt: '',
    },
  ];
  const existingSummativeScores: SummativeScore[] = [
    { id: 'h1__stu_a1', assessmentId: 'h1', subjectId: 'subj_mtk_7a', classId: 'cls_7a', studentId: 'stu_a1', score: 75, note: '', updatedAt: '' },
  ];
  const existingSasScores: SasScore[] = [];

  const buf = buildWorkbookBuffer(
    [
      // Valid with conflict on H1 (75 -> 80)
      { No: 1, 'NIS/NISN': '101 / 009901', 'Nama Siswa': 'Ahmad 7A', 'Mata Pelajaran': 'Matematika', H1: 80, H2: 90, 'Nilai PTS': 85, 'Nilai PAS': 90 },
      // Invalid duplicate student
      { No: 2, 'NIS/NISN': '009901', 'Nama Siswa': 'Ahmad 7A', 'Mata Pelajaran': 'Matematika', H1: 88, H2: '', 'Nilai PTS': '', 'Nilai PAS': '' },
      // Invalid score > 100
      { No: 3, 'NIS/NISN': '102 / 009902', 'Nama Siswa': 'Citra 7A', 'Mata Pelajaran': 'Matematika', H1: 120, H2: 'abc', 'Nilai PTS': '', 'Nilai PAS': 80 },
      // Unknown NISN (name matches Ahmad 7A, MUST STILL BE REJECTED!)
      { No: 4, 'NIS/NISN': '999999', 'Nama Siswa': 'Ahmad 7A', 'Mata Pelajaran': 'Matematika', H1: 70, H2: '', 'Nilai PTS': '', 'Nilai PAS': 70 },
    ],
    [
      { Keterangan: 'ID Kelas', Nilai: 'cls_7a' },
      { Keterangan: 'ID Mapel', Nilai: 'subj_mtk_7a' },
    ]
  );

  const parsed = parseGradeImportWorkbook({
    arrayBuffer: buf,
    classStudents,
    assessments,
    existingSummativeScores,
    existingSasScores,
    subject: subjects[0],
    classRoom: classes[0],
    semesterId: 'sem1',
    weight: { summativeWeight: 60, sasWeight: 40 },
  });

  assert.equal(parsed.metadataMismatch, null);
  assert.equal(parsed.validCount, 1);
  assert.equal(parsed.errorCount, 3);
  assert.equal(parsed.conflictCount, 1);
  assert.equal(parsed.rows[0].studentId, 'stu_a1');
  assert.equal(parsed.rows[0].hasConflict, true);
  assert.equal(parsed.rows[0].ptsScore, 85);
  assert.equal(parsed.rows[0].sasScore, 90);
  // avg(80, 90) = 85 -> 85 * 0.6 + 90 * 0.4 = 87
  assert.equal(parsed.rows[0].previewFinalScore, 87);
  assert.match(parsed.rows[1].errors[0], /Duplikat/);
  assert.equal(parsed.rows[2].errors.length, 2);
  assert.match(parsed.rows[3].errors[0], /tidak ditemukan/);

  // Wrong class metadata must trigger mismatch error
  const mismatchBuf = buildWorkbookBuffer(
    [{ No: 1, 'NIS/NISN': '101 / 009901', 'Nama Siswa': 'Ahmad 7A', H1: 80 }],
    [
      { Keterangan: 'Kelas', Nilai: 'Kelas 7B' },
      { Keterangan: 'ID Kelas', Nilai: 'cls_7b' },
      { Keterangan: 'ID Mapel', Nilai: 'subj_mtk_7a' },
    ]
  );
  const mismatched = parseGradeImportWorkbook({
    arrayBuffer: mismatchBuf,
    classStudents,
    assessments,
    existingSummativeScores,
    existingSasScores,
    subject: subjects[0],
    classRoom: classes[0],
    semesterId: 'sem1',
    weight: { summativeWeight: 60, sasWeight: 40 },
  });
  assert.ok(mismatched.metadataMismatch);
  assert.equal(mismatched.globalErrors.length, 1);
});

test('grading: buildCompetencyDescription returns empty when no materials exist and combines topic + description + subjectName', () => {
  assert.equal(buildCompetencyDescription([], {}, 90, 'Matematika'), '');

  const blankAssessments: SummativeAssessment[] = [
    {
      id: 'h_blank',
      subjectId: 's1',
      classId: 'c1',
      academicYearId: 'y1',
      semesterId: 'sem1',
      hNumber: 1,
      code: 'H1',
      title: '',
      topic: '',
      description: '',
      date: '2026-09-01',
      createdAt: '',
    },
  ];
  assert.equal(buildCompetencyDescription(blankAssessments, { h_blank: 85 }, 85, 'Bahasa Indonesia'), '');

  const filled: SummativeAssessment[] = [
    {
      id: 'h1',
      subjectId: 's1',
      classId: 'c1',
      academicYearId: 'y1',
      semesterId: 'sem1',
      hNumber: 1,
      code: 'H1',
      title: 'H1',
      topic: 'Teks Deskripsi',
      description: 'mengidentifikasi struktur dan kebahasaan',
      date: '2026-09-01',
      createdAt: '',
    },
    {
      id: 'h2',
      subjectId: 's1',
      classId: 'c1',
      academicYearId: 'y1',
      semesterId: 'sem1',
      hNumber: 2,
      code: 'H2',
      title: 'H2',
      topic: 'Teks Narasi',
      description: 'menulis cerita imajinasi',
      date: '2026-10-01',
      createdAt: '',
    },
  ];

  const desc = buildCompetencyDescription(filled, { h1: 94, h2: 78 }, 86, 'Bahasa Indonesia');
  assert.match(desc, /Bahasa Indonesia/);
  assert.match(desc, /Teks Deskripsi/);
  assert.match(desc, /mengidentifikasi struktur dan kebahasaan/);
  assert.match(desc, /Teks Narasi/);
  assert.match(desc, /baik/);
});

test('grading: buildSummativeNote auto-fills Keterangan from teacher material and score without fabricating', () => {
  const emptyAssess = { topic: '', title: '', description: '' };
  assert.equal(buildSummativeNote(emptyAssess, 85), '');
  assert.equal(buildSummativeNote(null, 85), '');

  const alQuranH1 = {
    topic: "Al-Qur'an & Sunah sebagai Pedoman Hidup",
    title: 'H1',
    description:
      "Fokus pada Q.S. an-Nisā'/4: 59 dan Q.S. an-Naḥl/16: 64, fungsi hadis terhadap Al-Qur'an (seperti bayān al-taqrīr, bayān al-tafsīr, bayān al-tasyrī', dan bayān al-nasakh), serta tajwid dasar (alif lam syamsiyyah dan qamariyyah).",
  };

  assert.equal(buildSummativeNote(alQuranH1, null), '');
  assert.match(buildSummativeNote(alQuranH1, 95), /^Sangat baik dalam Al-Qur'an & Sunah sebagai Pedoman Hidup \(Fokus pada Q\.S\. an-Nisā'\/4: 59/);
  assert.match(buildSummativeNote(alQuranH1, 85), /^Baik dalam Al-Qur'an & Sunah sebagai Pedoman Hidup \(Fokus pada Q\.S\./);
  assert.match(buildSummativeNote(alQuranH1, 75), /^Cukup baik dalam Al-Qur'an & Sunah sebagai Pedoman Hidup \(Fokus pada Q\.S\./);
  assert.match(buildSummativeNote(alQuranH1, 60), /^Perlu bimbingan dalam Al-Qur'an & Sunah sebagai Pedoman Hidup \(Fokus pada Q\.S\./);
  // Ensure no double trailing period or ".)" punctuation glitch
  assert.equal(buildSummativeNote(alQuranH1, 75).endsWith(')).'), true);
  assert.equal(buildSummativeNote(alQuranH1, 75).includes('.)).'), false);

  const topicOnly = { topic: 'Bilangan Bulat', title: 'H1', description: '' };
  assert.equal(buildSummativeNote(topicOnly, 88), 'Baik dalam Bilangan Bulat.');
});

