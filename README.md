# E-RAPOR PKBM AN-NUR

Aplikasi web pengolahan nilai dan cetak rapor resmi 5 halaman untuk **PKBM AN-NUR Kota Tasikmalaya**, mendukung peran **Operator** dan **Guru**.

## Fitur Utama

- **Autentikasi Aman**: Login dengan `Username` dan `Password` (tanpa email/Google login). Password di-hash dengan `scrypt` (tidak pernah disimpan teks biasa).
- **Dashboard Langsung**: Statistik siswa, guru, kelas, mapel, grafik status pengisian nilai, statistik absensi, dan aktivitas terbaru.
- **Sistem Mata Pelajaran Dinamis**:
  - **Bobot**: Pengaturan persentase Sumatif & SAS (validasi total 100%).
  - **Sumatif (H Dinamis)**: Tambah, edit, dan hapus `H1, H2, H3, ...` tanpa batas, lengkap dengan materi/bab, tabel nilai terpisah per H, dan rekap otomatis.
  - **SAS**: Input nilai SAS, catatan, dan generator deskripsi capaian kompetensi otomatis.
  - **Kirim**: Pemeriksaan kelengkapan otomatis, penguncian setelah dikirim, mekanisme verifikasi & buka kembali oleh Operator, serta riwayat pengiriman.
- **Menu Wali Kelas**: Data Siswa (impor/ekspor Excel & upload foto), Absensi Siswa, Catatan Wali Kelas, Prestasi, Matriks Status Nilai, dan Kokurikuler.
- **Ekstrakurikuler Dinamis**: Operator dapat menambah/menghapus kegiatan ekstrakurikuler yang otomatis tampil di sidebar dan Halaman 4 Rapor.
- **Cetak Rapor Resmi 5 Halaman**:
  1. Sampul
  2. Identitas Peserta Didik (QR Code & Foto 3x4)
  3. Capaian Hasil Belajar
  4. Data Pendukung (Ekstrakurikuler, Prestasi, Ketidakhadiran, Catatan Wali Kelas, Tanggapan Orang Tua, Tanda Tangan)
  5. Rekap Capaian Hasil Belajar
- **Ekspor**: Unduh PDF Rapor Lengkap (vector via jsPDF), Legger PDF (landscape), Legger Excel (`.xlsx`), dan Backup/Restore JSON.

## Akun Awal Operator

- **Username**: `admin`
- **Password awal**: `admin123` (atau nilai `INITIAL_ADMIN_PASSWORD` pada `.env`). Segera ganti password melalui menu **Pengaturan → Pengaturan Akun**.

Contoh akun guru bawaan: `enah` / `guru123` dan `ridwan` / `guru123`.

## Konfigurasi & Menjalankan Secara Lokal

1. Instal dependensi:
   ```bash
   npm install
   ```
2. Salin `.env.example` menjadi `.env` jika diperlukan.
3. Jalankan server pengembangan:
   ```bash
   npm run dev
   ```
4. Buka `http://localhost:3000`.

## Konfigurasi Firebase Firestore

Proyek ini telah dilengkapi:
- `firebase-blueprint.json` (skema 21 koleksi)
- `firestore.rules` (security rules berbasis peran Operator/Guru)
- `src/lib/firebase.ts` (inisialisasi SDK dengan `firestoreDatabaseId`)

Untuk mengaktifkan sinkronisasi langsung dengan login username/password di Cloud Firestore:
1. Buka Firebase Console → **Authentication → Sign-in method**.
2. Aktifkan provider **Email/Password** (username dipetakan secara internal ke alias domain internal tanpa menampilkan kolom email pada pengguna).
3. Deploy rules dengan `firebase deploy --only firestore:rules`.
4. Di dalam aplikasi sebagai Operator, buka **Pengaturan → Pengaturan Akun** dan klik **Sinkronkan ke Cloud Firestore**.

## Pengujian Unit

```bash
npx tsx --test src/utils/grading.test.ts
```

## Build Production, GitHub & Vercel

1. Build produksi:
   ```bash
   npm run build
   ```
2. Push repository ke GitHub (pastikan `.env` dan `data/` berada di `.gitignore`).
3. Impor repository di Vercel, atur Environment Variables dari `.env.example`, lalu deploy.
