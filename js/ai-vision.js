/**
 * AI Vision scanner via Firebase AI Logic (Gemini Developer API backend).
 * No API key is stored in the app: requests go through the koreksicepat-app Firebase project.
 */

import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAI, getGenerativeModel, GoogleAIBackend } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-ai.js';

const firebaseConfig = {
  apiKey: 'AIzaSyBiqqKVIH15qcv4OoV6Dm1PEPnninRZpDs',
  authDomain: 'koreksicepat-app.firebaseapp.com',
  projectId: 'koreksicepat-app',
  storageBucket: 'koreksicepat-app.firebasestorage.app',
  messagingSenderId: '893061703393',
  appId: '1:893061703393:web:ad588daaa5a81d204039a0',
};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const ai = getAI(app, { backend: new GoogleAIBackend() });

// Tried in order; falls back to the next one if a model is unavailable on this project.
const MODEL_CHAIN = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

function imageToBase64(img, maxDim = 2000) {
  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  if (w > maxDim || h > maxDim) {
    const s = maxDim / Math.max(w, h);
    w = Math.round(w * s);
    h = Math.round(h * s);
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', 0.92).split(',')[1];
}

function buildPrompt(readEssay) {
  return `Kamu adalah guru pemeriksa lembar jawaban ujian SMA di Indonesia. Baca foto lembar jawaban ini dengan sangat teliti.

IDENTITAS: baca Nama, Kelas/Program, Mata Pelajaran, No. Peserta (tulisan tangan di bagian atas).

BAGIAN A - PILIHAN GANDA (40 soal):
- Ada 2 tabel kotak-kotak. Tabel 1 = nomor 1-20 (kolom), Tabel 2 = nomor 21-40 (kolom). Baris = opsi A, B, C, D, E dari atas ke bawah.
- Untuk SETIAP nomor, lihat kolom nomor itu dan tentukan di baris mana ada tanda silang (X).
- Hati-hati membaca baris: hitung baris dari atas (A paling atas, E paling bawah). Jangan tertukar dengan baris sebelahnya. Ujung silang yang melewati garis kotak tetap milik kotak tempat pusat silangnya berada.
- Silang X bersih = jawaban sah.
- Silang yang ditimpa tanda sama dengan (=), atau diarsir/dicoret tebal = DIBATALKAN.
- Jika ada yang dibatalkan dan ada silang bersih lain di nomor yang sama: jawaban = silang bersih, status "CHANGED".
- Hanya 1 silang bersih tanpa coretan: status "OK".
- 2+ silang bersih tanpa coretan: answer gabungan seperti "A/C", status "MULTIPLE".
- Tidak ada jawaban sah: answer "", status "EMPTY".
- JANGAN mengarang coretan. Hanya tandai "cancelled" jika benar-benar terlihat tanda = atau arsiran di kotak itu.

${readEssay ? 'BAGIAN B - ESSAY: ringkas jawaban essay per nomor dalam essay_summary.' : 'essay_summary diisi string kosong.'}

Balas HANYA JSON dengan format persis:
{
  "student": {"nama": "", "kelas": "", "mapel": "", "no_peserta": ""},
  "answers": [
    {"number": 1, "answer": "A", "cancelled": [{"option": "C", "type": "="}], "status": "CHANGED"}
  ],
  "essay_summary": ""
}
"answers" harus berisi tepat 40 item, nomor 1 sampai 40 berurutan. "type" isinya "=" atau "coret".`;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('Respons AI bukan JSON yang valid.');
  }
}

export async function scanSheetWithAI(img, { model, readEssay = true } = {}) {
  const base64 = imageToBase64(img);
  const prompt = buildPrompt(readEssay);
  const chain = model ? [model, ...MODEL_CHAIN.filter((m) => m !== model)] : MODEL_CHAIN;

  let lastErr = null;
  let text = null;
  for (const name of chain) {
    try {
      const gm = getGenerativeModel(ai, {
        model: name,
        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
      });
      const result = await gm.generateContent([
        prompt,
        { inlineData: { data: base64, mimeType: 'image/jpeg' } },
      ]);
      text = result.response.text();
      break;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err);
      // Only fall through to the next model for "model not found / not supported" errors
      if (!/not found|404|not supported|unsupported|is not available/i.test(msg)) {
        throw friendlyError(err);
      }
    }
  }
  if (text == null) throw friendlyError(lastErr);

  const parsed = parseJson(text);
  const byNum = new Map();
  for (const it of parsed.answers || []) byNum.set(Number(it.number), it);

  const questions = [];
  for (let n = 1; n <= 40; n++) {
    const it = byNum.get(n) || { answer: '', cancelled: [], status: 'EMPTY' };
    const answer = String(it.answer ?? it.final_answer ?? '').toUpperCase().replace(/\s/g, '');
    const cancelled = Array.isArray(it.cancelled)
      ? it.cancelled
          .map((c) => ({
            option: String(c.option || '').toUpperCase().trim(),
            type: c.type === '=' ? '=' : 'coret',
          }))
          .filter((c) => /^[A-E]$/.test(c.option))
      : [];
    const status = it.status || (answer ? (cancelled.length ? 'CHANGED' : 'OK') : 'EMPTY');
    questions.push({
      number: n,
      tableIndex: n <= 20 ? 1 : 2,
      col: n <= 20 ? n - 1 : n - 21,
      answer,
      cancelled,
      detectionStatus: status,
      note:
        cancelled.length && answer
          ? `Dicoret ${cancelled.map((c) => `${c.option} (${c.type})`).join(', ')} → Diganti ${answer}`
          : '',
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

function friendlyError(err) {
  const msg = String(err?.message || err || '');
  if (/api-not-enabled|has not been used|disabled|SERVICE_DISABLED|firebasevertexai|firebaseml/i.test(msg)) {
    return new Error('AI Logic belum diaktifkan di Firebase Console (AI Logic → Get started → Gemini Developer API).');
  }
  if (/quota|429|RESOURCE_EXHAUSTED/i.test(msg)) {
    return new Error('Kuota AI gratis habis sementara. Coba lagi beberapa menit lagi.');
  }
  return new Error(msg || 'Gagal menghubungi AI.');
}
