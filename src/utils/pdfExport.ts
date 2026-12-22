import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import type {
  Achievement,
  AttendanceRecord,
  ClassRoom,
  ERaporDatabase,
  Extracurricular,
  ExtracurricularMember,
  InstitutionSettings,
  Student,
  Subject,
  TeacherNote,
} from '../types';
import {
  buildCompetencyDescription,
  calculateFinalScore,
  calculateSummativeAverage,
  formatBirthInfo,
  formatIndonesianDate,
} from './grading';

export interface SubjectReportRow {
  number: string;
  subjectName: string;
  group?: string;
  parentLabel?: string;
  finalScore: number | null;
  competency: string;
}

export interface StudentReportBundle {
  student: Student;
  classRoom: ClassRoom;
  academicYearLabel: string;
  semesterLabel: string;
  homeroomTeacherName: string;
  homeroomTeacherNip: string;
  rows: SubjectReportRow[];
  totalScore: number;
  extracurriculars: { name: string; predicate: string; score: string; description: string }[];
  achievements: Achievement[];
  attendance: AttendanceRecord;
  teacherNote: TeacherNote | null;
  qrDataUrl: string;
}

async function loadImageAsDataUrl(src: string): Promise<string | null> {
  if (!src) return null;
  if (src.startsWith('data:image/')) return src;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 300;
        canvas.height = img.naturalHeight || 300;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function generateQrCodeDataUrl(text: string): Promise<string> {
  try {
    return await QRCode.toDataURL(text, {
      margin: 1,
      width: 240,
      color: { dark: '#111111', light: '#ffffff' },
    });
  } catch {
    return '';
  }
}

export async function buildStudentReportBundle(
  db: ERaporDatabase,
  student: Student,
  classId: string,
  academicYearId: string,
  semesterId: string
): Promise<StudentReportBundle> {
  const classRoom = db.classes.find((c) => c.id === classId) || {
    id: classId,
    name: '-',
    program: 'PKBM',
    level: '-',
    phase: '-',
    homeroomTeacherId: '',
    academicYearId,
    isActive: true,
  };
  const academicYearLabel =
    db.academic_years.find((y) => y.id === academicYearId)?.label || '2026/2027';
  const semesterLabel = db.semesters.find((s) => s.id === semesterId)?.label || 'Ganjil';
  const homeroomTeacher = db.users.find((u) => u.id === classRoom.homeroomTeacherId);

  const classSubjects = db.subjects
    .filter((s) => s.classId === classId && s.isActive)
    .sort((a, b) => a.orderIndex - b.orderIndex);

  let totalScore = 0;
  const rows: SubjectReportRow[] = classSubjects.map((subj: Subject, idx: number) => {
    const weight =
      db.assessment_weights.find(
        (w) => w.subjectId === subj.id && w.classId === classId && w.semesterId === semesterId
      ) || {
        summativeWeight: db.institution_settings.defaultSummativeWeight,
        sasWeight: db.institution_settings.defaultSasWeight,
      };
    const assessments = db.summative_assessments
      .filter((a) => a.subjectId === subj.id && a.classId === classId && a.semesterId === semesterId)
      .sort((a, b) => a.hNumber - b.hNumber);
    const scoreMap: Record<string, number | null> = {};
    for (const a of assessments) {
      const m = db.summative_scores.find(
        (sc) => sc.assessmentId === a.id && sc.studentId === student.id && sc.subjectId === subj.id
      );
      scoreMap[a.id] = m ? m.score : null;
    }
    const avg = calculateSummativeAverage(
      assessments.map((a) => a.id),
      student.id,
      db.summative_scores
    );
    const sas = db.sas_scores.find(
      (sc) =>
        sc.subjectId === subj.id &&
        sc.classId === classId &&
        sc.semesterId === semesterId &&
        sc.studentId === student.id
    );
    const finalScore = calculateFinalScore(
      avg.average,
      sas ? sas.score : null,
      weight.summativeWeight,
      weight.sasWeight
    );
    if (finalScore !== null) totalScore += finalScore;

    const competency =
      sas?.description?.trim() ||
      buildCompetencyDescription(assessments, scoreMap, finalScore, subj.name) ||
      '';

    return {
      number: String(idx + 1),
      subjectName: subj.name,
      group: subj.group,
      parentLabel: subj.parentLabel,
      finalScore,
      competency,
    };
  });

  const extraMembers = db.extracurricular_members.filter(
    (m: ExtracurricularMember) =>
      m.studentId === student.id && m.classId === classId && m.semesterId === semesterId
  );
  const extracurriculars = extraMembers.map((m) => {
    const ext = db.extracurricular.find((e: Extracurricular) => e.id === m.extracurricularId);
    return {
      name: ext?.name || 'Ekstrakurikuler',
      predicate: m.predicate || m.score || '-',
      score: m.score || '',
      description: m.description || '-',
    };
  });

  const achievements = db.achievements.filter(
    (a) => a.studentId === student.id && a.classId === classId && a.semesterId === semesterId
  );
  const attendance =
    db.attendance.find(
      (a) => a.studentId === student.id && a.classId === classId && a.semesterId === semesterId
    ) || {
      id: `${student.id}__${classId}__${semesterId}`,
      studentId: student.id,
      classId,
      academicYearId,
      semesterId,
      sick: 0,
      permit: 0,
      absent: 0,
      updatedAt: '',
    };
  const teacherNote =
    db.teacher_notes.find(
      (n) => n.studentId === student.id && n.classId === classId && n.semesterId === semesterId
    ) || null;

  const qrPayload = `E-RAPOR ${db.institution_settings.institutionName} | ${student.fullName} | NISN: ${student.nisn || student.nis} | Kelas: ${classRoom.name} | ${semesterLabel} ${academicYearLabel} | Total: ${totalScore}`;
  const qrDataUrl = db.institution_settings.showQrCode ? await generateQrCodeDataUrl(qrPayload) : '';

  return {
    student,
    classRoom,
    academicYearLabel,
    semesterLabel,
    homeroomTeacherName: homeroomTeacher?.fullName || '-',
    homeroomTeacherNip: homeroomTeacher?.nip || '-',
    rows,
    totalScore,
    extracurriculars,
    achievements,
    attendance,
    teacherNote,
    qrDataUrl,
  };
}

function drawKopHeader(
  pdf: jsPDF,
  settings: InstitutionSettings,
  leftLogo: string | null,
  rightLogo: string | null,
  marginX: number
) {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const topY = 10;
  if (leftLogo) {
    pdf.addImage(leftLogo, 'PNG', marginX, topY, 18, 18);
  }
  if (rightLogo) {
    pdf.addImage(rightLogo, 'PNG', pageWidth - marginX - 18, topY, 18, 18);
  }
  pdf.setFont('times', 'bold');
  pdf.setFontSize(10.5);
  pdf.text((settings.ministryLine || '').toUpperCase(), pageWidth / 2, topY + 5, { align: 'center' });
  pdf.setFontSize(13);
  pdf.text((settings.institutionName || 'PKBM AN-NUR').toUpperCase(), pageWidth / 2, topY + 10.5, { align: 'center' });
  pdf.setFont('times', 'italic');
  pdf.setFontSize(8.5);
  pdf.text(settings.address || '', pageWidth / 2, topY + 15, { align: 'center' });
  pdf.text(
    `Kecamatan ${settings.district || '-'}, ${settings.city || 'Kota Tasikmalaya'} - ${settings.province || 'Jawa Barat'}`,
    pageWidth / 2,
    topY + 19,
    { align: 'center' }
  );
  pdf.setLineWidth(0.6);
  pdf.line(marginX, topY + 22, pageWidth - marginX, topY + 22);
  pdf.setLineWidth(0.2);
  pdf.line(marginX, topY + 23.2, pageWidth - marginX, topY + 23.2);
  return topY + 29;
}

function drawStudentMetaGrid(
  pdf: jsPDF,
  bundle: StudentReportBundle,
  settings: InstitutionSettings,
  marginX: number,
  startY: number
) {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const rightColX = pageWidth / 2 + 22;
  pdf.setFont('times', 'normal');
  pdf.setFontSize(9.5);
  const linesLeft = [
    ['NAMA', `:  ${bundle.student.fullName.toUpperCase()}`],
    ['NIS/NISN', `:  ${bundle.student.nis} / ${bundle.student.nisn || '-'}`],
    ['Satuan Pendidikan', `:  ${settings.institutionName.toUpperCase()}`],
    ['Alamat', `:  ${bundle.student.address || settings.address}`],
  ];
  const linesRight = [
    ['Kelas', `:  ${bundle.classRoom.name}`],
    ['Fase', `:  ${bundle.classRoom.phase || '-'}`],
    ['Semester', `:  ${bundle.semesterLabel}`],
    ['Tahun Ajaran', `:  ${bundle.academicYearLabel}`],
  ];
  let y = startY;
  linesLeft.forEach(([label, val], idx) => {
    pdf.text(label, marginX, y);
    pdf.text(val, marginX + 30, y, { maxWidth: pageWidth / 2 - marginX - 12 });
    const [rLabel, rVal] = linesRight[idx];
    pdf.text(rLabel, rightColX, y);
    pdf.text(rVal, rightColX + 24, y);
    y += 5;
  });
  pdf.setLineWidth(0.4);
  pdf.line(marginX, y - 1, pageWidth - marginX, y - 1);
  return y + 5;
}

function drawPdfWatermark(
  pdf: jsPDF,
  settings: InstitutionSettings,
  centerLogo: string | null,
  includeCenterLogo: boolean
) {
  if (!settings.showWatermark) return;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const label = (settings.institutionName || 'PKBM AN-NUR').toUpperCase().trim();
  const stripText = ` * ${label}`.repeat(20);

  pdf.saveGraphicsState();
  pdf.setFont('times', 'normal');
  pdf.setFontSize(9.5);
  // Crisp soft sage-green so "PKBM AN-NUR" reads clearly without overpowering report text
  pdf.setTextColor(186, 214, 189);

  // Use true parallel 42-degree lines: stagger ONLY along the line vector (cos θ, -sin θ)
  // so perpendicular spacing stays uniform (~13.4mm) and lines never overlap each other.
  const angleDeg = 42;
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const tanA = Math.tan(rad);

  const baseX = -100;
  const stepY = 18;
  const maxBaseY = pageHeight + (pageWidth - baseX) * tanA + 20;

  let rowIdx = 0;
  for (let baseY = 0; baseY <= maxBaseY; baseY += stepY) {
    const alongOffset = rowIdx % 2 === 1 ? -16 : 0;
    const startX = baseX + alongOffset * cosA;
    const startY = baseY - alongOffset * sinA;
    pdf.text(stripText, startX, startY, { angle: angleDeg });
    rowIdx++;
  }

  if (includeCenterLogo && centerLogo) {
    const gState = new (pdf as any).GState({ opacity: 0.08 });
    if (typeof pdf.setGState === 'function') {
      pdf.setGState(gState);
      pdf.addImage(centerLogo, 'PNG', pageWidth / 2 - 34, pageHeight / 2 - 34, 68, 68);
    }
  }
  pdf.restoreGraphicsState();
  pdf.setTextColor(17, 17, 17);
}

export async function downloadReportCardPdf(
  bundles: StudentReportBundle[],
  settings: InstitutionSettings,
  mode: 'sampul' | 'identitas' | 'nilai' | 'lengkap' | 'rekap' = 'lengkap',
  fileName = 'Rapor_PKBM_AN-NUR.pdf'
): Promise<void> {
  const format = settings.paperSize === 'F4' ? [215, 330] : 'a4';
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = Math.max(10, Math.min(24, settings.marginMm || 14));

  const leftLogo = await loadImageAsDataUrl(settings.leftLogoUrl);
  const rightLogo = await loadImageAsDataUrl(settings.rightLogoUrl);
  const coverLogo = await loadImageAsDataUrl(settings.coverLogoUrl || settings.leftLogoUrl);

  const includePages = {
    p1: mode === 'sampul' || mode === 'lengkap',
    p2: mode === 'identitas' || mode === 'lengkap',
    p3: mode === 'nilai' || mode === 'lengkap',
    p4: mode === 'nilai' || mode === 'lengkap',
    p5: mode === 'rekap' || mode === 'lengkap',
  };

  let isFirstPage = true;
  const addPageIfNeeded = () => {
    if (!isFirstPage) pdf.addPage();
    isFirstPage = false;
  };

  for (const bundle of bundles) {
    const footerLeft = `${bundle.classRoom.name}_${bundle.student.fullName.toUpperCase()}_${bundle.student.nisn || bundle.student.nis}`;
    const issuedText = `${settings.reportDateCity || settings.city}, ${formatIndonesianDate(settings.reportDate)}`;

    // Page 1: Sampul
    if (includePages.p1) {
      addPageIfNeeded();
      drawPdfWatermark(pdf, settings, coverLogo, false);
      if (leftLogo) pdf.addImage(leftLogo, 'PNG', pageWidth / 2 - 14, 24, 28, 28);
      pdf.setFont('times', 'bold');
      pdf.setFontSize(11);
      pdf.text((settings.ministryLine || '').toUpperCase(), pageWidth / 2, 60, { align: 'center' });
      pdf.setFontSize(16);
      pdf.text('LAPORAN HASIL BELAJAR', pageWidth / 2, 82, { align: 'center' });
      pdf.text((settings.programTitle || 'PUSAT KEGIATAN BELAJAR MASYARAKAT').toUpperCase(), pageWidth / 2, 91, { align: 'center' });
      pdf.text(`(${settings.institutionName.toUpperCase()})`, pageWidth / 2, 100, { align: 'center' });

      if (coverLogo) {
        pdf.addImage(coverLogo, 'PNG', pageWidth / 2 - 32, 120, 64, 64);
      }

      pdf.setFontSize(12);
      const infoY = 205;
      pdf.text('NAMA', 34, infoY);
      pdf.text(`:  ${bundle.student.fullName.toUpperCase()}`, 76, infoY);
      pdf.text('NIS', 34, infoY + 11);
      pdf.text(`:  ${bundle.student.nis}`, 76, infoY + 11);
      pdf.text('NISN', 34, infoY + 22);
      pdf.text(`:  ${bundle.student.nisn || '-'}`, 76, infoY + 22);

      pdf.setFontSize(13);
      pdf.text(settings.institutionName.toUpperCase(), pageWidth / 2, pageHeight - 40, { align: 'center' });
      pdf.setFontSize(11.5);
      pdf.text((settings.city || '').toUpperCase(), pageWidth / 2, pageHeight - 33, { align: 'center' });
      pdf.text(`PROVINSI ${(settings.province || '').toUpperCase()}`, pageWidth / 2, pageHeight - 26, { align: 'center' });
      pdf.setFont('times', 'normal');
      pdf.setFontSize(9.5);
      pdf.text(`Semester ${bundle.semesterLabel} · Tahun Ajaran ${bundle.academicYearLabel}`, pageWidth / 2, pageHeight - 17, { align: 'center' });
    }

    // Page 2: Identitas Peserta Didik
    if (includePages.p2) {
      addPageIfNeeded();
      drawPdfWatermark(pdf, settings, coverLogo, true);
      let y = drawKopHeader(pdf, settings, leftLogo, rightLogo, marginX);
      pdf.setFont('times', 'bold');
      pdf.setFontSize(12.5);
      pdf.text('IDENTITAS PESERTA DIDIK', pageWidth / 2, y + 4, { align: 'center' });
      y += 14;

      const s = bundle.student;
      const fields: [string, string, string][] = [
        ['1.', 'Nama Peserta Didik', s.fullName.toUpperCase()],
        ['2.', 'NIS', s.nis],
        ['3.', 'NISN', s.nisn || '-'],
        ['4.', 'Tempat Tanggal Lahir', formatBirthInfo(s.birthPlace, s.birthDate)],
        ['5.', 'Jenis Kelamin', s.gender === 'L' ? 'Laki-laki' : 'Perempuan'],
        ['6.', 'Agama', s.religion || 'Islam'],
        ['7.', 'Status dalam Keluarga', s.familyStatus || 'Anak Kandung'],
        ['8.', 'Anak ke', s.childOrder || '-'],
        ['9.', 'Alamat Peserta Didik', s.address || '-'],
        ['10.', 'Nomor Telepon Rumah/HP', s.phone || '-'],
        ['11.', 'Sekolah Asal', s.previousSchool || '-'],
        ['12.', 'Diterima di satuan pendidikan ini', ''],
        ['', 'a. Di kelas', bundle.classRoom.name],
        ['', 'b. Pada tanggal', formatIndonesianDate(s.acceptedDate)],
        ['13.', 'Nama Orang Tua', ''],
        ['', 'a. Ayah', s.fatherName || '-'],
        ['', 'b. Ibu', s.motherName || '-'],
        ['14.', 'Alamat Orang Tua', s.parentAddress || s.address || '-'],
        ['15.', 'Pekerjaan Orang Tua', ''],
        ['', 'a. Ayah', s.fatherJob || '-'],
        ['', 'b. Ibu', s.motherJob || '-'],
        ['16.', 'Nama Wali Siswa', s.guardianName || '-'],
        ['', 'Pekerjaan Wali', s.guardianJob || '-'],
        ['', 'Alamat Wali Siswa', s.guardianAddress || '-'],
      ];

      pdf.setFont('times', 'normal');
      pdf.setFontSize(10);
      for (const [num, label, val] of fields) {
        pdf.text(num, marginX + 2, y);
        pdf.text(label, marginX + 12, y);
        pdf.text(`:  ${val}`, marginX + 74, y, { maxWidth: pageWidth - marginX * 2 - 76 });
        y += 6.5;
      }

      const sigY = Math.max(y + 12, pageHeight - 78);
      if (bundle.qrDataUrl) {
        pdf.addImage(bundle.qrDataUrl, 'PNG', marginX + 4, sigY + 14, 24, 24);
      }
      pdf.rect(marginX + 48, sigY + 6, 28, 36);
      pdf.setFontSize(8.5);
      pdf.text('Foto 3x4', marginX + 62, sigY + 25, { align: 'center' });

      pdf.setFontSize(10);
      pdf.text(issuedText, pageWidth - marginX - 66, sigY + 6);
      pdf.text(`Kepala ${settings.programShort || 'PKBM'}`, pageWidth - marginX - 66, sigY + 12);
      pdf.setFont('times', 'bold');
      pdf.text(settings.principalName, pageWidth - marginX - 66, sigY + 38);
      pdf.setFont('times', 'normal');
      pdf.text(`NIP. ${settings.principalNip || '-'}`, pageWidth - marginX - 66, sigY + 43);

      pdf.setFontSize(8);
      pdf.text(footerLeft, marginX, pageHeight - 8);
      pdf.text('Halaman 2', pageWidth - marginX, pageHeight - 8, { align: 'right' });
    }

    // Page 3: Capaian Hasil Belajar
    if (includePages.p3) {
      addPageIfNeeded();
      drawPdfWatermark(pdf, settings, coverLogo, true);
      let y = drawKopHeader(pdf, settings, leftLogo, rightLogo, marginX);
      y = drawStudentMetaGrid(pdf, bundle, settings, marginX, y);
      pdf.setFont('times', 'bold');
      pdf.setFontSize(11.5);
      pdf.text('CAPAIAN HASIL BELAJAR', pageWidth / 2, y + 3, { align: 'center' });

      autoTable(pdf, {
        startY: y + 7,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        styles: {
          font: 'times',
          fontSize: 8.5,
          textColor: [17, 17, 17],
          lineColor: [17, 17, 17],
          lineWidth: 0.25,
          cellPadding: 2,
          valign: 'middle',
          fillColor: false,
        },
        headStyles: {
          fillColor: false,
          textColor: [17, 17, 17],
          fontStyle: 'bold',
          halign: 'center',
        },
        head: [['No', 'Mata Pelajaran', 'Nilai Akhir', 'Capaian Kompetensi']],
        body: [
          ...bundle.rows.map((r) => [
            r.number,
            r.subjectName,
            r.finalScore !== null ? String(r.finalScore) : '',
            r.competency,
          ]),
          [
            { content: 'Jumlah', colSpan: 2, styles: { fontStyle: 'bold' } },
            { content: String(bundle.totalScore), styles: { fontStyle: 'bold', halign: 'center' } },
            '',
          ],
        ],
        columnStyles: {
          0: { cellWidth: 10, halign: 'center' },
          1: { cellWidth: 50 },
          2: { cellWidth: 18, halign: 'center' },
          3: { cellWidth: pageWidth - marginX * 2 - 78 },
        },
      });

      pdf.setFont('times', 'normal');
      pdf.setFontSize(8);
      pdf.text(footerLeft, marginX, pageHeight - 8);
      pdf.text('Halaman 3', pageWidth - marginX, pageHeight - 8, { align: 'right' });
    }

    // Page 4: Data Pendukung Rapor
    if (includePages.p4) {
      addPageIfNeeded();
      drawPdfWatermark(pdf, settings, coverLogo, true);
      let y = 16;
      pdf.setFont('times', 'bold');
      pdf.setFontSize(10);
      pdf.text('Ekstrakurikuler', marginX, y);

      const extraRows = bundle.extracurriculars.length > 0
        ? bundle.extracurriculars.map((e, i) => [String(i + 1), e.name, e.predicate, e.description])
        : [
            ['1', '', '', ''],
            ['2', '', '', ''],
          ];
      autoTable(pdf, {
        startY: y + 2,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        styles: { font: 'times', fontSize: 9, textColor: [17, 17, 17], lineColor: [17, 17, 17], lineWidth: 0.25, fillColor: false },
        headStyles: { fillColor: false, textColor: [17, 17, 17], fontStyle: 'bold', halign: 'center' },
        head: [['No', 'Kegiatan Ekstrakurikuler', 'Nilai', 'Keterangan']],
        body: extraRows,
        columnStyles: { 0: { cellWidth: 10, halign: 'center' }, 1: { cellWidth: 52 }, 2: { cellWidth: 26, halign: 'center' } },
      });

      y = (pdf as any).lastAutoTable.finalY + 8;
      pdf.setFont('times', 'bold');
      pdf.text('Prestasi', marginX, y);
      const achRows = bundle.achievements.length > 0
        ? bundle.achievements.map((a, i) => [String(i + 1), a.type, `${a.level ? `${a.level} - ` : ''}${a.description}`])
        : [
            ['1', '', ''],
            ['2', '', ''],
            ['3', '', ''],
          ];
      autoTable(pdf, {
        startY: y + 2,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        styles: { font: 'times', fontSize: 9, textColor: [17, 17, 17], lineColor: [17, 17, 17], lineWidth: 0.25, fillColor: false },
        headStyles: { fillColor: false, textColor: [17, 17, 17], fontStyle: 'bold', halign: 'center' },
        head: [['No', 'Jenis Prestasi', 'Keterangan']],
        body: achRows,
        columnStyles: { 0: { cellWidth: 10, halign: 'center' }, 1: { cellWidth: 58 } },
      });

      y = (pdf as any).lastAutoTable.finalY + 8;
      pdf.setFont('times', 'bold');
      pdf.text('Ketidakhadiran', marginX, y);
      autoTable(pdf, {
        startY: y + 2,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        styles: { font: 'times', fontSize: 9, textColor: [17, 17, 17], lineColor: [17, 17, 17], lineWidth: 0.25, fillColor: false },
        body: [
          ['Sakit', String(bundle.attendance.sick), 'Hari'],
          ['Izin', String(bundle.attendance.permit), 'Hari'],
          ['Alpa', String(bundle.attendance.absent), 'Hari'],
        ],
        columnStyles: { 0: { cellWidth: 72, fontStyle: 'bold' }, 1: { cellWidth: 22, halign: 'center' } },
      });

      y = (pdf as any).lastAutoTable.finalY + 8;
      pdf.setFont('times', 'bold');
      pdf.text('Catatan Wali Kelas', marginX, y);
      pdf.rect(marginX, y + 2, pageWidth - marginX * 2, 18);
      pdf.setFont('times', 'normal');
      pdf.text(bundle.teacherNote?.note || '', marginX + 3, y + 8, { maxWidth: pageWidth - marginX * 2 - 6 });

      y += 26;
      pdf.setFont('times', 'bold');
      pdf.text('Tanggapan Orang Tua/Wali', marginX, y);
      pdf.rect(marginX, y + 2, pageWidth - marginX * 2, 18);
      pdf.setFont('times', 'normal');
      pdf.text(bundle.teacherNote?.parentResponse || '', marginX + 3, y + 8, { maxWidth: pageWidth - marginX * 2 - 6 });

      const sigY = y + 32;
      pdf.setFontSize(9.5);
      pdf.text('Orang Tua/Wali', marginX + 8, sigY);
      pdf.line(marginX + 4, sigY + 22, marginX + 44, sigY + 22);
      if (bundle.qrDataUrl) {
        pdf.addImage(bundle.qrDataUrl, 'PNG', marginX + 4, sigY + 28, 22, 22);
      }

      pdf.text(issuedText, pageWidth - marginX - 60, sigY);
      pdf.text('Wali Kelas', pageWidth - marginX - 60, sigY + 5);
      pdf.setFont('times', 'bold');
      pdf.text(bundle.homeroomTeacherName, pageWidth - marginX - 60, sigY + 24);
      pdf.setFont('times', 'normal');
      pdf.text(`NIP. ${bundle.homeroomTeacherNip || '-'}`, pageWidth - marginX - 60, sigY + 29);

      pdf.text('Mengetahui', pageWidth / 2, sigY + 34, { align: 'center' });
      pdf.text(`Kepala ${settings.programShort || 'PKBM'}`, pageWidth / 2, sigY + 39, { align: 'center' });
      pdf.setFont('times', 'bold');
      pdf.text(settings.principalName, pageWidth / 2, sigY + 58, { align: 'center' });
      pdf.setFont('times', 'normal');
      pdf.text(`NIP. ${settings.principalNip || '-'}`, pageWidth / 2, sigY + 63, { align: 'center' });

      pdf.setFontSize(8);
      pdf.text(footerLeft, marginX, pageHeight - 8);
      pdf.text('Halaman 4', pageWidth - marginX, pageHeight - 8, { align: 'right' });
    }

    // Page 5: Rekap Capaian Hasil Belajar
    if (includePages.p5) {
      addPageIfNeeded();
      drawPdfWatermark(pdf, settings, coverLogo, true);
      let y = drawKopHeader(pdf, settings, leftLogo, rightLogo, marginX);
      y = drawStudentMetaGrid(pdf, bundle, settings, marginX, y);
      pdf.setFont('times', 'bold');
      pdf.setFontSize(11.5);
      pdf.text('CAPAIAN HASIL BELAJAR', pageWidth / 2, y + 3, { align: 'center' });

      autoTable(pdf, {
        startY: y + 7,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        styles: { font: 'times', fontSize: 9.5, textColor: [17, 17, 17], lineColor: [17, 17, 17], lineWidth: 0.25, cellPadding: 2.5, fillColor: false },
        headStyles: { fillColor: false, textColor: [17, 17, 17], fontStyle: 'bold', halign: 'center' },
        head: [['No', 'Mata Pelajaran', 'Nilai Akhir']],
        body: [
          ...bundle.rows.map((r) => [r.number, r.subjectName, r.finalScore !== null ? String(r.finalScore) : '']),
          [
            { content: 'Jumlah', colSpan: 2, styles: { fontStyle: 'bold' } },
            { content: String(bundle.totalScore), styles: { fontStyle: 'bold', halign: 'center' } },
          ],
        ],
        columnStyles: { 0: { cellWidth: 14, halign: 'center' }, 2: { cellWidth: 28, halign: 'center' } },
      });

      const sigY = (pdf as any).lastAutoTable.finalY + 14;
      pdf.setFont('times', 'normal');
      pdf.setFontSize(9.5);
      pdf.text('Mengetahui', marginX + 6, sigY);
      pdf.text(`Kepala ${settings.programShort || 'PKBM'}`, marginX + 6, sigY + 5);
      pdf.setFont('times', 'bold');
      pdf.text(settings.principalName, marginX + 6, sigY + 26);
      pdf.setFont('times', 'normal');
      pdf.text(`NIP. ${settings.principalNip || '-'}`, marginX + 6, sigY + 31);

      if (bundle.qrDataUrl) {
        pdf.addImage(bundle.qrDataUrl, 'PNG', pageWidth / 2 - 12, sigY + 4, 24, 24);
      }

      pdf.text(issuedText, pageWidth - marginX - 60, sigY);
      pdf.text('Wali Kelas', pageWidth - marginX - 60, sigY + 5);
      pdf.setFont('times', 'bold');
      pdf.text(bundle.homeroomTeacherName, pageWidth - marginX - 60, sigY + 26);
      pdf.setFont('times', 'normal');
      pdf.text(`NIP. ${bundle.homeroomTeacherNip || '-'}`, pageWidth - marginX - 60, sigY + 31);

      pdf.setFontSize(8);
      pdf.text(footerLeft, marginX, pageHeight - 8);
      pdf.text('Halaman 5', pageWidth - marginX, pageHeight - 8, { align: 'right' });
    }
  }

  pdf.save(fileName);
}

export async function downloadLeggerPdf(
  bundles: StudentReportBundle[],
  subjects: Subject[],
  classRoom: ClassRoom,
  settings: InstitutionSettings,
  academicYearLabel: string,
  semesterLabel: string
): Promise<void> {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  pdf.setFont('times', 'bold');
  pdf.setFontSize(14);
  pdf.text(`LEGGER NILAI - ${settings.institutionName.toUpperCase()}`, pageWidth / 2, 14, { align: 'center' });
  pdf.setFont('times', 'normal');
  pdf.setFontSize(10);
  pdf.text(
    `Kelas: ${classRoom.name}  |  Semester: ${semesterLabel}  |  Tahun Ajaran: ${academicYearLabel}`,
    pageWidth / 2,
    20,
    { align: 'center' }
  );

  const head = [
    ['No', 'NIS/NISN', 'Nama Siswa', ...subjects.map((s) => s.code || s.name.slice(0, 6)), 'Total', 'Rata-rata', 'S', 'I', 'A'],
  ];
  const body = bundles.map((b, i) => {
    const filled = b.rows.filter((r) => r.finalScore !== null).length;
    const avg = filled > 0 ? (b.totalScore / filled).toFixed(1) : '-';
    return [
      String(i + 1),
      `${b.student.nis}\n${b.student.nisn || '-'}`,
      b.student.fullName,
      ...b.rows.map((r) => (r.finalScore !== null ? String(r.finalScore) : '-')),
      String(b.totalScore),
      avg,
      String(b.attendance.sick),
      String(b.attendance.permit),
      String(b.attendance.absent),
    ];
  });

  autoTable(pdf, {
    startY: 26,
    head,
    body,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2, halign: 'center', textColor: [17, 17, 17], lineColor: [17, 17, 17], lineWidth: 0.2 },
    headStyles: { fillColor: [34, 48, 60], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: { 2: { halign: 'left', cellWidth: 46 } },
  });

  pdf.save(`Legger_${classRoom.name.replace(/\s+/g, '_')}_${semesterLabel}.pdf`);
}

export function exportLeggerExcel(
  bundles: StudentReportBundle[],
  subjects: Subject[],
  classRoom: ClassRoom,
  academicYearLabel: string,
  semesterLabel: string
): void {
  const rows = bundles.map((b, i) => {
    const filled = b.rows.filter((r) => r.finalScore !== null).length;
    const avg = filled > 0 ? Number((b.totalScore / filled).toFixed(2)) : '';
    const record: Record<string, string | number> = {
      No: i + 1,
      NIS: b.student.nis,
      NISN: b.student.nisn || '',
      'Nama Lengkap': b.student.fullName,
      'L/P': b.student.gender,
    };
    subjects.forEach((subj, idx) => {
      record[subj.name] = b.rows[idx]?.finalScore ?? '';
    });
    record['Jumlah Nilai'] = b.totalScore;
    record['Rata-rata'] = avg;
    record['Sakit'] = b.attendance.sick;
    record['Izin'] = b.attendance.permit;
    record['Alpa'] = b.attendance.absent;
    return record;
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Legger Nilai');
  XLSX.writeFile(
    wb,
    `Legger_${classRoom.name.replace(/\s+/g, '_')}_${semesterLabel}_${academicYearLabel.replace('/', '-')}.xlsx`
  );
}

export function exportStudentsExcel(students: Student[], classes: ClassRoom[]): void {
  const classNameMap = new Map(classes.map((c) => [c.id, c.name]));
  const rows = students.map((s, idx) => ({
    No: idx + 1,
    NIS: s.nis,
    NISN: s.nisn,
    'Nama Lengkap': s.fullName,
    'Jenis Kelamin (L/P)': s.gender,
    'Tempat Lahir': s.birthPlace,
    'Tanggal Lahir (YYYY-MM-DD)': s.birthDate,
    Agama: s.religion,
    Alamat: s.address,
    'Nomor Telepon': s.phone,
    'Nama Ayah': s.fatherName,
    'Nama Ibu': s.motherName,
    'Pekerjaan Ayah': s.fatherJob,
    'Pekerjaan Ibu': s.motherJob,
    Kelas: classNameMap.get(s.classId) || s.classId,
    'Tahun Masuk': s.entryYear,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data Siswa');
  XLSX.writeFile(wb, 'Data_Siswa_PKBM_AN-NUR.xlsx');
}

export async function parseStudentsExcelFile(
  file: File,
  classes: ClassRoom[],
  defaultClassId: string
): Promise<Partial<Student>[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const jsonRows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });

  return jsonRows
    .map((r) => {
      const fullName = String(r['Nama Lengkap'] || r['Nama'] || r['nama'] || '').trim();
      const nis = String(r['NIS'] || r['nis'] || '').trim();
      if (!fullName || !nis) return null;
      const genderRaw = String(r['Jenis Kelamin (L/P)'] || r['Jenis Kelamin'] || r['L/P'] || 'L').toUpperCase();
      const classLabel = String(r['Kelas'] || '').trim().toLowerCase();
      const foundClass = classes.find((c) => c.name.toLowerCase() === classLabel || c.id === classLabel);
      return {
        nis,
        nisn: String(r['NISN'] || r['nisn'] || '').trim(),
        fullName: fullName.toUpperCase(),
        gender: genderRaw.startsWith('P') ? 'P' : 'L',
        birthPlace: String(r['Tempat Lahir'] || '').trim(),
        birthDate: String(r['Tanggal Lahir (YYYY-MM-DD)'] || r['Tanggal Lahir'] || '').trim(),
        religion: String(r['Agama'] || 'Islam').trim(),
        address: String(r['Alamat'] || '').trim(),
        phone: String(r['Nomor Telepon'] || r['Telepon'] || '').trim(),
        fatherName: String(r['Nama Ayah'] || '').trim(),
        motherName: String(r['Nama Ibu'] || '').trim(),
        fatherJob: String(r['Pekerjaan Ayah'] || '').trim(),
        motherJob: String(r['Pekerjaan Ibu'] || '').trim(),
        classId: foundClass?.id || defaultClassId,
        entryYear: String(r['Tahun Masuk'] || '2026').trim(),
        isActive: true,
      } as Partial<Student>;
    })
    .filter(Boolean) as Partial<Student>[];
}
