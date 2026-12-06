/**
 * Gemini AI Vision Scanner Module
 * Uses @google/genai Interactions API with structured JSON output
 * to read Indonesian grid answer sheets (X marks, '=' cancellations, scribbles,
 * replacement answers, student metadata, and optional Essay transcription).
 */

import { GoogleGenAI } from 'https://esm.sh/@google/genai@latest';

/**
 * Convert an HTMLImageElement to a compressed JPEG base64 string (max 1600px)
 * so AI Vision gets crisp detail while staying fast.
 */
function imageToBase64(img, maxDim = 1600) {
  let w = img.naturalWidth;
  let h = img.naturalHeight;
  if (w > maxDim || h > maxDim) {
    const scale = maxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  return dataUrl.split(',')[1];
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    student: {
      type: 'object',
      properties: {
        nama: { type: 'string' },
        kelas: { type: 'string' },
        mapel: { type: 'string' },
        no_peserta: { type: 'string' },
      },
    },
    answers: {
      type: 'array',
      description: 'Daftar tepat 40 jawaban pilihan ganda dari nomor 1 sampai 40.',
      items: {
        type: 'object',
        properties: {
          number: { type: 'integer' },
          final_answer: {
            type: 'string',
            description: 'Huruf jawaban akhir yang sah: A, B, C, D, E, atau string kosong "" jika kosong, atau "A/B" jika ganda tanpa coretan.',
          },
          cancelled: {
            type: 'array',
            description: 'Daftar opsi yang dibatalkan/dicoret (= atau arsir) di nomor ini.',
            items: {
              type: 'object',
              properties: {
                option: { type: 'string' },
                type: { type: 'string', description: '"=" jika dicoret garis sama dengan, atau "coret" jika diarsir/dicoret' },
              },
            },
          },
          status: {
            type: 'string',
            description: 'Salah satu dari: OK, CHANGED, MULTIPLE, EMPTY',
          },
          note: { type: 'string' },
        },
        required: ['number', 'final_answer', 'cancelled', 'status'],
      },
    },
    essay_summary: {
      type: 'string',
      description: 'Transkripsi singkat jawaban Bagian B (Essay) jika ada dan diminta.',
    },
  },
  required: ['student', 'answers'],
};

/**
 * Scan answer sheet image using Gemini Interactions API.
 */
export async function scanSheetWithAI(img, { apiKey, model = 'gemini-4-hydrogen', readEssay = true }) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Masukkan Gemini API Key terlebih dahulu di menu ⚙ Pengaturan AI.');
  }

  const base64Data = imageToBase64(img);

  const promptText = `Kamu adalah pemeriksa lembar jawaban ujian sekolah di Indonesia yang sangat teliti.
Perhatikan foto lembar jawaban ini dengan seksama:

1. IDENTITAS SISWA: Baca tulisan tangan pada bagian atas: Nama, Kelas/Program, Mata Pelajaran, dan No. Peserta.
2. BAGIAN A — PILIHAN GANDA (Nomor 1 sampai 40, Opsi A, B, C, D, E):
   - Lembar jawaban berbentuk TABEL KOTAK-KOTAK:
     * Tabel 1: Nomor 1 s/d 20 (kolom 1..20, baris A..E)
     * Tabel 2: Nomor 21 s/d 40 (kolom 21..40, baris A..E)
   - ATURAN SANGAT PENTING (WAJIB TELITI):
     * Jawaban SAH ditandai dengan tanda silang (X) yang bersih di dalam kotak.
     * Jawaban BATAL / RALAT ditandai dengan:
       - Tanda sama dengan (=) di atas tanda silang X (menjadi X ditimpa garis horizontal =), ATAU
       - Dicoret / diarsir / diblok penuh.
     * Jika dalam satu nomor soal ada kotak yang dicoret (= atau arsir) DAN ada kotak lain yang disilang X bersih:
       - Masukkan opsi yang dicoret ke array "cancelled" (dengan type "=" atau "coret").
       - Ambil opsi X yang bersih sebagai "final_answer".
       - Set "status" menjadi "CHANGED" dan isi "note" misalnya "Dicoret C (=) → Diganti B".
     * Jika tidak ada coretan dan hanya 1 tanda X bersih: set "status" = "OK", "cancelled" = [].
     * Jika ada 2 atau lebih tanda X bersih tanpa tanda batal (= / coret): set "status" = "MULTIPLE", "final_answer" = "A/B".
     * Jika tidak ada jawaban sah sama sekali: set "status" = "EMPTY", "final_answer" = "".
   - Pastikan mengembalikan TEPAT 40 item berurutan dari nomor 1 sampai 40.
3. ${readEssay ? 'BAGIAN B — ESSAY: Transkripsikan secara ringkas dan rapi jawaban essay tulisan tangan siswa per nomor.' : 'BAGIAN B — ESSAY: Kosongkan field essay_summary.'}

Kembalikan HANYA JSON sesuai skema.`;

  const ai = new GoogleGenAI({ apiKey: apiKey.trim() });

  const interaction = await ai.interactions.create({
    model,
    store: false,
    input: [
      { type: 'text', text: promptText },
      { type: 'image', data: base64Data, mime_type: 'image/jpeg' },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: RESPONSE_SCHEMA,
    },
  });

  const rawText = interaction.output_text;
  if (!rawText) {
    throw new Error('AI tidak mengembalikan hasil teks. Coba lagi.');
  }

  const parsed = JSON.parse(rawText);
  const byNum = new Map();
  for (const item of parsed.answers || []) {
    byNum.set(Number(item.number), item);
  }

  const questions = [];
  for (let n = 1; n <= 40; n++) {
    const it = byNum.get(n) || { number: n, final_answer: '', cancelled: [], status: 'EMPTY', note: '' };
    const cleanAns = String(it.final_answer || '').toUpperCase().trim();
    const cancelled = Array.isArray(it.cancelled)
      ? it.cancelled.map((c) => ({
          option: String(c.option || '').toUpperCase().trim(),
          type: c.type === '=' ? '=' : 'coret',
        }))
      : [];

    questions.push({
      number: n,
      tableIndex: n <= 20 ? 1 : 2,
      col: n <= 20 ? n - 1 : n - 21,
      answer: cleanAns,
      cancelled,
      detectionStatus: it.status || (cleanAns ? (cancelled.length ? 'CHANGED' : 'OK') : 'EMPTY'),
      note: it.note || (cancelled.length && cleanAns ? `Dicoret ${cancelled.map((c) => `${c.option} (${c.type})`).join(', ')} → Diganti ${cleanAns}` : ''),
      cells: [],
      thumb: null,
      manualOverride: false,
    });
  }

  return {
    student: parsed.student || {},
    questions,
    essaySummary: parsed.essay_summary || '',
  };
}
