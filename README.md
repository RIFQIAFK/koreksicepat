# KoreksiCepat — Scanner Kamera Lembar Jawaban (Silang X & Coretan `=`)

Aplikasi web & mobile (PWA) untuk mengoreksi lembar jawaban pilihan ganda berbentuk tabel silang (`X`) 40 soal (Tabel 1: 1–20, Tabel 2: 21–40, opsi A–E) secara cepat menggunakan kamera HP.

## Fitur Utama
- **Scanner Kamera Live** dengan bingkai panduan Tabel 1 & Tabel 2 + Flash/Senter + Kamera Depan/Belakang.
- **Deteksi Coretan (`=`) & Ganti Jawaban**: otomatis mengenali tanda `X` yang dicoret dengan `=` atau diarsir, lalu mengambil silang `X` baru sebagai jawaban akhir.
- **Mode Offline (Grid OMR)** tanpa API Key & **Mode AI Vision (Gemini)** untuk membaca identitas siswa, jawaban PG, dan transkripsi Essay.
- **Manajemen Kunci Jawaban** (40 soal, input cepat & simpan paket) dan **Rekap Nilai Kelas** dengan ekspor CSV/Excel.

## Menjalankan Secara Lokal
```bash
node server.mjs
```
Buka `http://localhost:3456` di browser.
