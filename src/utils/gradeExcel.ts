import * as XLSX from 'xlsx';
import type {
  AssessmentWeight,
  ClassRoom,
  ERaporDatabase,
  SasScore,
  Student,
  Subject,
  SummativeAssessment,
  SummativeScore,
} from '../types';
import {
  calculateFinalScore,
  calculateSummativeAverage,
  validateScoreValue,
} from './grading';

export const MIN_H_COLUMNS = 10;

export function getTemplateHNumbers(assessments: SummativeAssessment[]): number[] {
  const maxExisting = assessments.reduce((max, a) => Math.max(max, a.hNumber || 0), 0);
  const count = Math.max(MIN_H_COLUMNS, maxExisting);
  return Array.from({ length: count }, (_, idx) => idx + 1);
}

export function formatNisNisnCell(student: Pick<Student, 'nis' | 'nisn'>): string {
  const nis = String(student.nis || '').trim();
  const nisn = String(student.nisn || '').trim();
  if (nis && nisn) return `${nis} / ${nisn}`;
  return nis || nisn || '';
}

function buildRowsForSubject(params: {
  students: Student[];
  assessments: SummativeAssessment[];
  summativeScores: SummativeScore[];
  sasScores: SasScore[];
  subject: Subject;
  classRoom: ClassRoom;
  semesterId: string;
  weight: Pick<AssessmentWeight, 'summativeWeight' | 'sasWeight'>;
  includeExistingScores: boolean;
}): Record<string, string | number>[] {
  const {
    students,
    assessments,
    summativeScores,
    sasScores,
    subject,
    semesterId,
    weight,
    includeExistingScores,
  } = params;

  const sortedAssessments = assessments
    .filter((a) => a.subjectId === subject.id && a.classId === subject.classId && a.semesterId === semesterId)
    .sort((a, b) => a.hNumber - b.hNumber);
  const hNumbers = getTemplateHNumbers(sortedAssessments);
  const hByNum = new Map<number, SummativeAssessment>(sortedAssessments.map((a) => [a.hNumber, a]));
  const topicSummary = sortedAssessments
    .map((a) => `${a.code}: ${(a.topic || a.title || '').trim()}`)
    .filter(Boolean)
    .join(' | ');

  const sortedStudents = students
    .filter((s) => s.classId === subject.classId && s.isActive)
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));

  return sortedStudents.map((stu, idx) => {
    const row: Record<string, string | number> = {
      No: idx + 1,
      'NIS/NISN': formatNisNisnCell(stu),
      'Nama Siswa': stu.fullName,
      'Mata Pelajaran': subject.name,
      'Materi atau Bab': topicSummary,
    };

    const assessmentIds = sortedAssessments.map((a) => a.id);
    for (const n of hNumbers) {
      const colKey = `H${n}`;
      if (!includeExistingScores) {
        row[colKey] = '';
        continue;
      }
      const assess = hByNum.get(n);
      if (!assess) {
        row[colKey] = '';
        continue;
      }
      const m = summativeScores.find(
        (sc) => sc.assessmentId === assess.id && sc.subjectId === subject.id && sc.studentId === stu.id
      );
      row[colKey] = m && m.score !== null ? m.score : '';
    }

    const sas = sasScores.find(
      (sc) =>
        sc.subjectId === subject.id &&
        sc.classId === subject.classId &&
        sc.semesterId === semesterId &&
        sc.studentId === stu.id
    );
    const avg = calculateSummativeAverage(assessmentIds, stu.id, summativeScores);
    const finalScore = calculateFinalScore(
      avg.average,
      sas?.score ?? null,
      weight.summativeWeight,
      weight.sasWeight
    );

    row['Nilai PTS'] = includeExistingScores && sas?.ptsScore !== null && sas?.ptsScore !== undefined ? sas.ptsScore : '';
    row['Nilai PAS'] = includeExistingScores && sas?.score !== null && sas?.score !== undefined ? sas.score : '';
    row['Nilai Akhir'] = includeExistingScores && finalScore !== null ? finalScore : '';
    return row;
  });
}

function buildInfoSheet(subject: Subject, classRoom: ClassRoom, semesterLabel: string, assessments: SummativeAssessment[]) {
  const rows: Record<string, string | number>[] = [
    { Keterangan: 'Kelas', Nilai: classRoom.name },
    { Keterangan: 'ID Kelas', Nilai: classRoom.id },
    { Keterangan: 'Mata Pelajaran', Nilai: subject.name },
    { Keterangan: 'ID Mapel', Nilai: subject.id },
    { Keterangan: 'Semester', Nilai: semesterLabel },
    { Keterangan: 'Petunjuk', Nilai: 'Jangan ubah kolom NIS/NISN atau Nama Siswa. Isi nilai dengan angka 0-100.' },
  ];
  for (const a of assessments.slice().sort((x, y) => x.hNumber - y.hNumber)) {
    rows.push({
      Keterangan: `Kolom ${a.code}`,
      Nilai: `${a.topic || a.title}${a.description ? ` — ${a.description}` : ''}`,
    });
  }
  return XLSX.utils.json_to_sheet(rows);
}

export function exportSubjectGradeTemplateExcel(params: {
  students: Student[];
  assessments: SummativeAssessment[];
  summativeScores: SummativeScore[];
  sasScores: SasScore[];
  subject: Subject;
  classRoom: ClassRoom;
  semesterId: string;
  semesterLabel: string;
  weight: Pick<AssessmentWeight, 'summativeWeight' | 'sasWeight'>;
  includeExistingScores?: boolean;
}): void {
  const {
    students,
    assessments,
    summativeScores,
    sasScores,
    subject,
    classRoom,
    semesterId,
    semesterLabel,
    weight,
    includeExistingScores = false,
  } = params;
  const rows = buildRowsForSubject({
    students,
    assessments,
    summativeScores,
    sasScores,
    subject,
    classRoom,
    semesterId,
    weight,
    includeExistingScores,
  });

  const sortedAssessments = assessments.filter(
    (a) => a.subjectId === subject.id && a.classId === subject.classId && a.semesterId === semesterId
  );
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [
    { wch: 5 },
    { wch: 22 },
    { wch: 28 },
    { wch: 24 },
    { wch: 30 },
    ...getTemplateHNumbers(sortedAssessments).map(() => ({ wch: 7 })),
    { wch: 11 },
    { wch: 11 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Nilai');
  XLSX.utils.book_append_sheet(wb, buildInfoSheet(subject, classRoom, semesterLabel, sortedAssessments), 'Info_Mapel');

  const safeClass = classRoom.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeSubj = subject.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const prefix = includeExistingScores ? 'Nilai' : 'Template_Nilai';
  XLSX.writeFile(wb, `${prefix}_${safeClass}_${safeSubj}.xlsx`);
}

export function exportAllClassesGradesExcel(
  db: ERaporDatabase,
  semesterId: string,
  allowedClassIds?: Set<string> | null
): void {
  const semesterLabel = db.semesters.find((s) => s.id === semesterId)?.label || 'Semester';
  const classes = db.classes.filter((c) => !allowedClassIds || allowedClassIds.has(c.id));
  const wb = XLSX.utils.book_new();
  const allRows: Record<string, string | number>[] = [];

  for (const cls of classes) {
    const subjects = db.subjects
      .filter((s) => s.classId === cls.id && s.isActive)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    for (const subj of subjects) {
      const weight = db.assessment_weights.find(
        (w) => w.subjectId === subj.id && w.classId === cls.id && w.semesterId === semesterId
      ) || {
        summativeWeight: db.institution_settings.defaultSummativeWeight,
        sasWeight: db.institution_settings.defaultSasWeight,
      };
      const rows = buildRowsForSubject({
        students: db.students,
        assessments: db.summative_assessments,
        summativeScores: db.summative_scores,
        sasScores: db.sas_scores,
        subject: subj,
        classRoom: cls,
        semesterId,
        weight,
        includeExistingScores: true,
      });
      for (const r of rows) {
        allRows.push({
          Kelas: cls.name,
          ...r,
        });
      }
    }
  }

  const ws = XLSX.utils.json_to_sheet(
    allRows.length > 0 ? allRows : [{ Informasi: 'Belum ada data nilai untuk diekspor.' }]
  );
  XLSX.utils.book_append_sheet(wb, ws, 'Rekap_Nilai');
  const label = allowedClassIds ? 'Kelas_Diampu' : 'Semua_Kelas';
  XLSX.writeFile(wb, `Ekspor_Nilai_${label}_${semesterLabel}.xlsx`);
}

export interface ParsedGradeImportRow {
  rowNumber: number;
  studentId: string;
  studentName: string;
  nisNisnDisplay: string;
  hScores: Record<number, number | null>;
  ptsScore: number | null;
  sasScore: number | null;
  previewFinalScore: number | null;
  hasConflict: boolean;
  conflictFields: string[];
  errors: string[];
  isValid: boolean;
}

export interface GradeImportParseResult {
  rows: ParsedGradeImportRow[];
  globalErrors: string[];
  hNumbersFound: number[];
  validCount: number;
  errorCount: number;
  conflictCount: number;
  metadataMismatch: string | null;
}

function normalizeToken(val: unknown): string {
  return String(val ?? '').trim().toLowerCase().replace(/\s+/g, '');
}

function findStudentByIdentifier(
  rawIdOrNisNisn: string,
  classStudents: Student[]
): Student | null {
  const cleanRaw = rawIdOrNisNisn.trim();
  if (!cleanRaw) return null;
  const parts = cleanRaw
    .split(/[\/|,;]+/)
    .map((p) => normalizeToken(p))
    .filter(Boolean);

  // Match strictly by Student ID, NISN, or NIS (never by name alone!)
  for (const token of parts) {
    const exactId = classStudents.find((s) => normalizeToken(s.id) === token);
    if (exactId) return exactId;
  }
  for (const token of parts) {
    if (token === '-') continue;
    const exactNisn = classStudents.find((s) => s.nisn && normalizeToken(s.nisn) === token);
    if (exactNisn) return exactNisn;
  }
  for (const token of parts) {
    if (token === '-') continue;
    const exactNis = classStudents.find((s) => s.nis && normalizeToken(s.nis) === token);
    if (exactNis) return exactNis;
  }
  return null;
}

export function parseGradeImportWorkbook(params: {
  arrayBuffer: ArrayBuffer;
  classStudents: Student[];
  assessments: SummativeAssessment[];
  existingSummativeScores: SummativeScore[];
  existingSasScores: SasScore[];
  subject: Subject;
  classRoom: ClassRoom;
  semesterId: string;
  weight: Pick<AssessmentWeight, 'summativeWeight' | 'sasWeight'>;
}): GradeImportParseResult {
  const {
    arrayBuffer,
    classStudents,
    assessments,
    existingSummativeScores,
    existingSasScores,
    subject,
    classRoom,
    semesterId,
    weight,
  } = params;

  const globalErrors: string[] = [];
  let metadataMismatch: string | null = null;

  const wb = XLSX.read(arrayBuffer, { type: 'array' });
  const sheetName = wb.SheetNames.includes('Nilai') ? 'Nilai' : wb.SheetNames[0];
  if (!sheetName) {
    return {
      rows: [],
      globalErrors: ['File Excel tidak memiliki lembar kerja (sheet).'],
      hNumbersFound: [],
      validCount: 0,
      errorCount: 0,
      conflictCount: 0,
      metadataMismatch: null,
    };
  }

  // Optional metadata check when using official Info_Mapel template
  if (wb.SheetNames.includes('Info_Mapel')) {
    const infoRows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets['Info_Mapel'], {
      defval: '',
    });
    const infoMap = new Map(
      infoRows.map((r) => [String(r['Keterangan'] || '').trim().toLowerCase(), String(r['Nilai'] || '').trim()])
    );
    const tplClassId = infoMap.get('id kelas');
    const tplSubjectId = infoMap.get('id mapel');
    if (tplClassId && tplClassId !== classRoom.id) {
      metadataMismatch = `Template ini berasal dari kelas berbeda (${infoMap.get('kelas') || tplClassId}), bukan ${classRoom.name}.`;
    } else if (tplSubjectId && tplSubjectId !== subject.id) {
      metadataMismatch = `Template ini berasal dari mata pelajaran berbeda (${infoMap.get('mata pelajaran') || tplSubjectId}), bukan ${subject.name}.`;
    }
  }

  const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[sheetName], {
    defval: '',
  });
  if (rawRows.length === 0) {
    return {
      rows: [],
      globalErrors: ['File Excel kosong atau tidak memiliki baris nilai siswa.'],
      hNumbersFound: [],
      validCount: 0,
      errorCount: 0,
      conflictCount: 0,
      metadataMismatch,
    };
  }

  const sampleKeys = Object.keys(rawRows[0] || {});
  const hColumns: { key: string; hNumber: number }[] = [];
  for (const key of sampleKeys) {
    const match = key.trim().match(/^H(\d+)$/i);
    if (match) {
      hColumns.push({ key, hNumber: Number(match[1]) });
    }
  }
  hColumns.sort((a, b) => a.hNumber - b.hNumber);

  const hasIdCol = sampleKeys.some((k) =>
    ['nis/nisn', 'nis', 'nisn', 'id siswa', 'idsiswa'].includes(k.trim().toLowerCase())
  );
  if (!hasIdCol) {
    globalErrors.push('Kolom wajib "NIS/NISN" tidak ditemukan. Gunakan template resmi dari tombol Ekspor Template Excel.');
  }

  const hByNum = new Map(
    assessments
      .filter((a) => a.subjectId === subject.id && a.classId === classRoom.id && a.semesterId === semesterId)
      .map((a) => [a.hNumber, a])
  );

  const seenStudentIds = new Set<string>();
  const rows: ParsedGradeImportRow[] = [];

  rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 2; // Header is row 1
    const errors: string[] = [];

    const lookupValue = (candidates: string[]): unknown => {
      for (const k of Object.keys(raw)) {
        if (candidates.includes(k.trim().toLowerCase())) {
          return raw[k];
        }
      }
      return '';
    };

    const rawId = String(lookupValue(['id siswa', 'idsiswa']) || '').trim();
    const rawNisNisn = String(lookupValue(['nis/nisn', 'nisn', 'nis']) || '').trim();
    const rawName = String(lookupValue(['nama siswa', 'nama lengkap', 'nama']) || '').trim();
    const rawSubj = String(lookupValue(['mata pelajaran', 'mapel']) || '').trim();

    if (!rawId && !rawNisNisn && !rawName) {
      // Skip completely empty trailing rows
      return;
    }

    if (rawSubj && normalizeToken(rawSubj) !== normalizeToken(subject.name) && normalizeToken(rawSubj) !== normalizeToken(subject.code)) {
      errors.push(`Mata pelajaran "${rawSubj}" tidak cocok dengan "${subject.name}".`);
    }

    const stu =
      (rawId ? findStudentByIdentifier(rawId, classStudents) : null) ||
      (rawNisNisn ? findStudentByIdentifier(rawNisNisn, classStudents) : null);

    if (!stu) {
      errors.push(
        `Siswa dengan NIS/NISN "${rawNisNisn || rawId || '-'}" tidak ditemukan pada kelas ${classRoom.name} (pencocokan wajib berdasarkan NIS/NISN atau ID, bukan nama saja).`
      );
    } else if (seenStudentIds.has(stu.id)) {
      errors.push(`Duplikat baris untuk siswa ${stu.fullName} (${stu.nis || stu.nisn}).`);
    } else {
      seenStudentIds.add(stu.id);
    }

    const hScores: Record<number, number | null> = {};
    const conflictFields: string[] = [];
    const numericHScoresForPreview: number[] = [];

    for (const col of hColumns) {
      const cellVal = raw[col.key];
      const strVal = String(cellVal ?? '').trim();
      if (strVal === '') {
        hScores[col.hNumber] = null;
        continue;
      }
      const checked = validateScoreValue(strVal);
      if (!checked.valid) {
        errors.push(`Kolom ${col.key}: ${checked.message || 'Nilai tidak valid'}`);
        hScores[col.hNumber] = null;
      } else {
        hScores[col.hNumber] = checked.value;
        if (checked.value !== null) numericHScoresForPreview.push(checked.value);
        if (stu) {
          const assess = hByNum.get(col.hNumber);
          if (assess) {
            const ex = existingSummativeScores.find(
              (sc) => sc.assessmentId === assess.id && sc.studentId === stu.id && sc.subjectId === subject.id
            );
            if (ex && ex.score !== null && ex.score !== checked.value) {
              conflictFields.push(`${col.key} (${ex.score} → ${checked.value})`);
            }
          }
        }
      }
    }

    const rawPts = String(lookupValue(['nilai pts', 'pts']) ?? '').trim();
    const checkedPts = validateScoreValue(rawPts);
    if (!checkedPts.valid) {
      errors.push(`Nilai PTS: ${checkedPts.message}`);
    }

    const rawSas = String(lookupValue(['nilai pas', 'nilai sas', 'pas', 'sas']) ?? '').trim();
    const checkedSas = validateScoreValue(rawSas);
    if (!checkedSas.valid) {
      errors.push(`Nilai PAS/SAS: ${checkedSas.message}`);
    }

    if (stu) {
      const exSas = existingSasScores.find(
        (sc) =>
          sc.subjectId === subject.id &&
          sc.classId === classRoom.id &&
          sc.semesterId === semesterId &&
          sc.studentId === stu.id
      );
      if (checkedPts.valid && checkedPts.value !== null && exSas && exSas.ptsScore !== null && exSas.ptsScore !== undefined && exSas.ptsScore !== checkedPts.value) {
        conflictFields.push(`PTS (${exSas.ptsScore} → ${checkedPts.value})`);
      }
      if (checkedSas.valid && checkedSas.value !== null && exSas && exSas.score !== null && exSas.score !== checkedSas.value) {
        conflictFields.push(`PAS/SAS (${exSas.score} → ${checkedSas.value})`);
      }
    }

    const previewAvg =
      numericHScoresForPreview.length > 0
        ? Math.round((numericHScoresForPreview.reduce((a, b) => a + b, 0) / numericHScoresForPreview.length) * 100) / 100
        : null;
    const previewFinalScore = calculateFinalScore(
      previewAvg,
      checkedSas.value,
      weight.summativeWeight,
      weight.sasWeight
    );

    rows.push({
      rowNumber,
      studentId: stu?.id || '',
      studentName: stu?.fullName || rawName || '-',
      nisNisnDisplay: stu ? formatNisNisnCell(stu) : (rawNisNisn || rawId || '-'),
      hScores,
      ptsScore: checkedPts.valid ? checkedPts.value : null,
      sasScore: checkedSas.valid ? checkedSas.value : null,
      previewFinalScore,
      hasConflict: conflictFields.length > 0,
      conflictFields,
      errors,
      isValid: errors.length === 0 && Boolean(stu),
    });
  });

  if (metadataMismatch) {
    globalErrors.push(metadataMismatch);
  }

  return {
    rows,
    globalErrors,
    hNumbersFound: hColumns.map((c) => c.hNumber),
    validCount: rows.filter((r) => r.isValid).length,
    errorCount: rows.filter((r) => !r.isValid).length,
    conflictCount: rows.filter((r) => r.isValid && r.hasConflict).length,
    metadataMismatch,
  };
}

export async function parseGradeImportFile(params: {
  file: File;
  classStudents: Student[];
  assessments: SummativeAssessment[];
  existingSummativeScores: SummativeScore[];
  existingSasScores: SasScore[];
  subject: Subject;
  classRoom: ClassRoom;
  semesterId: string;
  weight: Pick<AssessmentWeight, 'summativeWeight' | 'sasWeight'>;
}): Promise<GradeImportParseResult> {
  const { file, ...rest } = params;
  const arrayBuffer = await file.arrayBuffer();
  return parseGradeImportWorkbook({ arrayBuffer, ...rest });
}
