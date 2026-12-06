import {
  OPTIONS,
  getDefaultQuads,
  quadPoint,
  scanSheetOffline,
  autoDetectTableQuads,
  autoOrientSheetToCanvas,
  rotateSourceToCanvas,
} from './omr-engine.js?v=5';
import { scanSheetWithAI } from './ai-vision.js?v=5';

// ==================== CONSTANTS & STORAGE KEYS ====================
const STORAGE_KEYS = {
  ANSWER_KEY: 'koreksicepat_answer_key_v1',
  KEY_PRESETS: 'koreksicepat_key_presets_v1',
  REKAP: 'koreksicepat_rekap_v1',
  SETTINGS: 'koreksicepat_settings_v1',
};

const SAMPLE_KEY = [
  'C','B','D','E','E','E','A','A','A','E',
  'A','A','A','C','B','C','C','E','C','C',
  'C','B','D','E','A','A','C','C','A','B',
  'E','B','E','A','B','A','D','E','A','C',
];

// ==================== APPLICATION STATE ====================
const state = {
  mode: 'offline', // 'offline' | 'ai'
  image: null,
  quads: getDefaultQuads(),
  dragging: null, // { table: 'table1'|'table2', idx: 0..3 }
  answerKey: loadJSON(STORAGE_KEYS.ANSWER_KEY, [...SAMPLE_KEY]),
  keyPresets: loadJSON(STORAGE_KEYS.KEY_PRESETS, {}),
  rekap: loadJSON(STORAGE_KEYS.REKAP, []),
  settings: loadJSON(STORAGE_KEYS.SETTINGS, {
    apiKey: '',
    model: 'gemini-4-hydrogen',
    readEssay: true,
  }),
  results: null, // Array of 40 question result objects
  isScanning: false,
  camera: {
    stream: null,
    facingMode: 'environment',
    torchOn: false,
  },
};

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

// ==================== DOM REFERENCES ====================
const $ = (id) => document.getElementById(id);

const els = {
  // Tabs (Desktop + Mobile Bottom Nav)
  navTabs: document.querySelectorAll('.nav-tab'),
  mnavBtns: document.querySelectorAll('.mnav-btn[data-tab]'),
  tabPanels: document.querySelectorAll('.tab-panel'),
  navKeyCount: $('navKeyCount'),
  navRekapCount: $('navRekapCount'),
  mNavKeyCount: $('mNavKeyCount'),
  mNavRekapCount: $('mNavRekapCount'),
  btnSettingsMobile: $('btnSettingsMobile'),

  // Camera & Canvas
  nativeCamInput: $('nativeCamInput'),
  galleryInput: $('galleryInput'),
  btnOpenCamera: $('btnOpenCamera'),
  btnOpenCameraHero: $('btnOpenCameraHero'),
  btnCloseCamera: $('btnCloseCamera'),
  btnSwitchCamera: $('btnSwitchCamera'),
  btnToggleTorch: $('btnToggleTorch'),
  btnCapturePhoto: $('btnCapturePhoto'),
  photoActionFloat: $('photoActionFloat'),
  btnRotLeft: $('btnRotLeft'),
  btnRotRight: $('btnRotRight'),
  btnRetakeFloat: $('btnRetakeFloat'),
  chkAutoScanAfterCapture: $('chkAutoScanAfterCapture'),
  cameraView: $('cameraView'),
  cameraVideo: $('cameraVideo'),
  guideBoxT1: $('guideBoxT1'),
  guideBoxT2: $('guideBoxT2'),
  btnLoadSample: $('btnLoadSample'),
  btnLoadSampleInner: $('btnLoadSampleInner'),
  canvasStage: $('canvasStage'),
  dropPlaceholder: $('dropPlaceholder'),
  sheetCanvas: $('sheetCanvas'),
  loupeCanvas: $('loupeCanvas'),
  resultsPanel: $('resultsPanel'),
  offlineDetails: $('offlineDetails'),

  // Mode & Scan
  btnModeOffline: $('btnModeOffline'),
  btnModeAI: $('btnModeAI'),
  btnScanNow: $('btnScanNow'),
  offlineControls: $('offlineControls'),
  btnAutoDetect: $('btnAutoDetect'),
  btnResetCorners: $('btnResetCorners'),
  chkShowOverlay: $('chkShowOverlay'),
  chkShowGrid: $('chkShowGrid'),
  sliderInk: $('sliderInk'),
  sliderCancel: $('sliderCancel'),
  valInk: $('valInk'),
  valCancel: $('valCancel'),

  // Student info
  inpNama: $('inpNama'),
  inpKelas: $('inpKelas'),
  inpMapel: $('inpMapel'),
  inpNoPeserta: $('inpNoPeserta'),
  btnSaveToRekap: $('btnSaveToRekap'),

  // Stats
  statNilai: $('statNilai'),
  statNilaiSub: $('statNilaiSub'),
  statBenar: $('statBenar'),
  statSalah: $('statSalah'),
  statKosong: $('statKosong'),
  statRalat: $('statRalat'),
  badgeRalatCount: $('badgeRalatCount'),

  // Subtabs & Tables
  subtabs: document.querySelectorAll('.subtab'),
  subtabPanels: document.querySelectorAll('.subtab-panel'),
  filterStatus: $('filterStatus'),
  answersTableBody: $('answersTableBody'),
  ralatList: $('ralatList'),

  // Essay
  chkIncludeEssay: $('chkIncludeEssay'),
  inpWeightPG: $('inpWeightPG'),
  inpWeightEssay: $('inpWeightEssay'),
  inpScoreEssay: $('inpScoreEssay'),
  txtEssayNotes: $('txtEssayNotes'),

  // Answer Key
  inpQuickKey: $('inpQuickKey'),
  btnApplyQuickKey: $('btnApplyQuickKey'),
  btnUseSampleKey: $('btnUseSampleKey'),
  inpKeyPresetName: $('inpKeyPresetName'),
  btnSaveKeyPreset: $('btnSaveKeyPreset'),
  selKeyPresets: $('selKeyPresets'),
  keyGrid1: $('keyGrid1'),
  keyGrid2: $('keyGrid2'),

  // Rekap
  rekapTotal: $('rekapTotal'),
  rekapAvg: $('rekapAvg'),
  rekapMax: $('rekapMax'),
  rekapMin: $('rekapMin'),
  rekapTableBody: $('rekapTableBody'),
  btnExportCSV: $('btnExportCSV'),
  btnClearRekap: $('btnClearRekap'),

  // Settings Modal
  btnSettings: $('btnSettings'),
  settingsModal: $('settingsModal'),
  btnCloseSettings: $('btnCloseSettings'),
  btnSaveSettings: $('btnSaveSettings'),
  inpGeminiKey: $('inpGeminiKey'),
  selGeminiModel: $('selGeminiModel'),
  chkAIReadEssay: $('chkAIReadEssay'),

  toast: $('toast'),
};

// ==================== TOAST HELPER ====================
let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 3200);
}

// ==================== NAVIGATION & TABS ====================
function switchMainTab(target) {
  if (target !== 'scanner') {
    stopCamera();
  }
  els.navTabs.forEach((b) => {
    const active = b.dataset.tab === target;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  els.mnavBtns.forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === target);
  });
  els.tabPanels.forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${target}`);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

els.navTabs.forEach((btn) => {
  btn.addEventListener('click', () => switchMainTab(btn.dataset.tab));
});
els.mnavBtns.forEach((btn) => {
  btn.addEventListener('click', () => switchMainTab(btn.dataset.tab));
});
els.btnSettingsMobile?.addEventListener('click', openSettingsModal);

els.subtabs.forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.subtab;
    els.subtabs.forEach((b) => b.classList.toggle('active', b === btn));
    els.subtabPanels.forEach((p) => p.classList.toggle('active', p.id === `subtab-${target}`));
  });
});

// ==================== SCANNER MODE SWITCH ====================
function setMode(mode) {
  state.mode = mode;
  els.btnModeOffline.classList.toggle('active', mode === 'offline');
  els.btnModeAI.classList.toggle('active', mode === 'ai');
  els.offlineControls.style.display = mode === 'offline' ? 'flex' : 'none';
  drawCanvas();
}

els.btnModeOffline.addEventListener('click', () => setMode('offline'));
els.btnModeAI.addEventListener('click', () => {
  setMode('ai');
  if (!state.settings.apiKey) {
    showToast('Tips: Masukkan Gemini API Key di ⚙ Pengaturan AI untuk Mode AI Vision.');
  }
});

// ==================== LIVE CAMERA ENGINE ====================
let lastLiveCameraQuads = null;

function measureLiveGuideQuads() {
  const vRect = els.cameraVideo.getBoundingClientRect();
  const r1 = els.guideBoxT1?.getBoundingClientRect();
  const r2 = els.guideBoxT2?.getBoundingClientRect();
  if (!vRect.width || !vRect.height || !r1 || !r2) {
    return getDefaultQuads();
  }
  const toQuad = (r) => {
    const x0 = Math.max(0, Math.min(1, (r.left - vRect.left) / vRect.width));
    const y0 = Math.max(0, Math.min(1, (r.top - vRect.top) / vRect.height));
    const x1 = Math.max(0, Math.min(1, (r.right - vRect.left) / vRect.width));
    const y1 = Math.max(0, Math.min(1, (r.bottom - vRect.top) / vRect.height));
    return [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ];
  };
  return {
    table1: toQuad(r1),
    table2: toQuad(r2),
  };
}

function stopCamera() {
  if (state.camera.stream) {
    state.camera.stream.getTracks().forEach((t) => t.stop());
    state.camera.stream = null;
  }
  state.camera.torchOn = false;
  els.btnToggleTorch.classList.remove('active');
  els.btnToggleTorch.hidden = true;
  els.cameraVideo.srcObject = null;
  els.cameraView.hidden = true;
}

async function startCamera(facingMode = state.camera.facingMode) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast('Browser memblokir kamera live di HTTP. Gunakan tombol "📱 Kamera HP"!');
    els.nativeCamInput.click();
    return;
  }

  stopCamera();
  state.camera.facingMode = facingMode;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });

    state.camera.stream = stream;
    els.cameraVideo.srcObject = stream;
    els.dropPlaceholder.hidden = true;
    els.sheetCanvas.hidden = true;
    els.photoActionFloat.hidden = true;
    els.cameraView.hidden = false;

    // Check torch/flash capability on mobile rear camera
    const track = stream.getVideoTracks()[0];
    const caps = track?.getCapabilities ? track.getCapabilities() : {};
    if (caps.torch) {
      els.btnToggleTorch.hidden = false;
    }

    showToast('Kamera aktif! Foto bebas bagian Pilihan Ganda, kotak akan menyesuaikan otomatis.');
  } catch (err) {
    console.warn('Camera error:', err);
    showToast('Kamera tidak tersedia/ditolak. Membuka kamera bawaan HP...');
    els.nativeCamInput.click();
  }
}

function captureFromLiveCamera() {
  const video = els.cameraVideo;
  if (!video.videoWidth || !video.videoHeight) {
    showToast('Kamera belum siap, tunggu sebentar...');
    return;
  }

  // Capture full uncropped high-resolution camera sensor frame (up to 1600px)
  // so left/right columns (1 and 20) are never cut off and lines stay super sharp!
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const maxDim = 1600;
  const scale = Math.min(1, maxDim / Math.max(vw, vh));
  const outW = Math.round(vw * scale);
  const outH = Math.round(vh * scale);

  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d');
  ctx.drawImage(video, 0, 0, outW, outH);

  const dataUrl = c.toDataURL('image/jpeg', 0.94);
  stopCamera();
  loadImageFromSrc(dataUrl, 'camera-live');
}

els.btnOpenCamera.addEventListener('click', () => startCamera('environment'));
els.btnOpenCameraHero.addEventListener('click', () => startCamera('environment'));
els.btnRetakeFloat.addEventListener('click', () => startCamera(state.camera.facingMode));
els.btnCloseCamera.addEventListener('click', () => {
  stopCamera();
  if (state.image) {
    els.sheetCanvas.hidden = false;
    els.photoActionFloat.hidden = false;
  } else {
    els.dropPlaceholder.hidden = false;
  }
});

els.btnSwitchCamera.addEventListener('click', () => {
  const next = state.camera.facingMode === 'environment' ? 'user' : 'environment';
  startCamera(next);
});

els.btnToggleTorch.addEventListener('click', async () => {
  const track = state.camera.stream?.getVideoTracks?.()[0];
  if (!track) return;
  try {
    state.camera.torchOn = !state.camera.torchOn;
    await track.applyConstraints({ advanced: [{ torch: state.camera.torchOn }] });
    els.btnToggleTorch.classList.toggle('active', state.camera.torchOn);
  } catch {
    showToast('Flash tidak didukung di perangkat ini.');
  }
});

els.btnCapturePhoto.addEventListener('click', captureFromLiveCamera);

// ==================== IMAGE LOADING & AUTO-ORIENTATION ====================
function applyPreparedSource(canvasSource, label = '', orientInfo = null) {
  const readyImg = new Image();
  readyImg.onload = () => {
    state.image = readyImg;
    state.results = null;
    els.dropPlaceholder.hidden = true;
    els.sheetCanvas.hidden = false;
    els.photoActionFloat.hidden = false;
    els.btnScanNow.disabled = false;
    els.btnAutoDetect.disabled = false;
    els.btnResetCorners.disabled = false;
    els.btnSaveToRekap.disabled = true;

    const maxW = 920;
    const scale = Math.min(1, maxW / readyImg.naturalWidth);
    els.sheetCanvas.width = Math.round(readyImg.naturalWidth * scale);
    els.sheetCanvas.height = Math.round(readyImg.naturalHeight * scale);

    state.quads = autoDetectTableQuads(readyImg);

    if (label === 'sample') {
      els.inpNama.value = 'INTAN ZALIANTY';
      els.inpKelas.value = 'XII 1';
      els.inpMapel.value = 'Ekonomi';
      els.inpNoPeserta.value = '12-018';
      showToast('Contoh lembar jawaban dimuat & tabel terdeteksi otomatis!');
    }

    drawCanvas();
    renderResults();

    const autoTrigger =
      (label === 'camera-live' || label === 'camera-native' || label === 'gallery' || label === 'rotate') &&
      (label === 'rotate' || els.chkAutoScanAfterCapture.checked);

    if (autoTrigger) {
      if (state.mode === 'offline') {
        runOfflineScan(false);
        const rotMsg =
          orientInfo && (orientInfo.appliedRotation !== 0 || Math.abs(orientInfo.appliedTilt) >= 1)
            ? ` (Diluruskan otomatis)`
            : '';
        if (state.quads._detected) {
          const ralatCount = state.results.filter((q) => q.cancelled.length > 0).length;
          showToast(`✓ Tabel terkunci otomatis${rotMsg}! (${ralatCount} ralat/coretan)`);
        } else {
          showToast('⚠ Garis tabel kurang jelas — tekan ⟲/⟳ Putar jika terbalik, atau geser sudut.');
        }
      } else {
        runAIScan();
      }
      if (window.innerWidth <= 768 && label !== 'rotate') {
        setTimeout(() => {
          els.resultsPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 250);
      }
    }
  };
  readyImg.src = canvasSource.toDataURL('image/jpeg', 0.93);
}

function loadImageFromSrc(src, label = '') {
  stopCamera();
  const rawImg = new Image();
  rawImg.crossOrigin = 'anonymous';
  rawImg.onload = () => {
    // Automatically fix 90/180/270 sideways phone photos & crooked angles!
    const oriented = autoOrientSheetToCanvas(rawImg);
    applyPreparedSource(oriented.canvas, label, oriented);
  };
  rawImg.onerror = () => {
    showToast('Gagal memuat gambar dari kamera.');
  };
  rawImg.src = src;
}

function rotateCurrentPhoto(degCW) {
  if (!state.image) return;
  const rotCanvas = rotateSourceToCanvas(state.image, degCW);
  applyPreparedSource(rotCanvas, 'rotate', null);
}

els.btnRotLeft?.addEventListener('click', () => rotateCurrentPhoto(270));
els.btnRotRight?.addEventListener('click', () => rotateCurrentPhoto(90));

els.nativeCamInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  loadImageFromSrc(url, 'camera-native');
  e.target.value = '';
});

els.galleryInput?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  loadImageFromSrc(url, 'gallery');
  e.target.value = '';
});

const handleLoadSample = () => loadImageFromSrc('./assets/sample-lembar-jawaban.jpg', 'sample');
els.btnLoadSample.addEventListener('click', handleLoadSample);
els.btnLoadSampleInner.addEventListener('click', handleLoadSample);

// ==================== CANVAS RENDERING & INTERACTIVE HANDLES ====================
function drawCanvas() {
  if (!state.image) return;
  const canvas = els.sheetCanvas;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(state.image, 0, 0, w, h);

  const showGrid = els.chkShowGrid.checked && state.mode === 'offline';
  const showOverlay = els.chkShowOverlay.checked;

  // Draw Result Overlays on Cells
  if (showOverlay && state.results) {
    for (const q of state.results) {
      const quad = q.tableIndex === 1 ? state.quads.table1 : state.quads.table2;
      const keyOpt = state.answerKey[q.number - 1] || '';

      // Highlight cancelled cells ('=' / coret) in amber with strikethrough
      for (const c of q.cancelled || []) {
        const row = OPTIONS.indexOf(c.option);
        if (row >= 0) {
          drawCellHighlight(ctx, quad, q.col, row, w, h, 'rgba(245, 158, 11, 0.35)', '#d97706', '=');
        }
      }

      // Highlight final answer cell
      if (q.answer && q.answer.length === 1) {
        const row = OPTIONS.indexOf(q.answer);
        if (row >= 0) {
          const isCorrect = keyOpt && q.answer === keyOpt;
          const fill = isCorrect ? 'rgba(16, 185, 129, 0.32)' : 'rgba(239, 68, 68, 0.32)';
          const stroke = isCorrect ? '#059669' : '#dc2626';
          drawCellHighlight(ctx, quad, q.col, row, w, h, fill, stroke, isCorrect ? '✓' : '✗');
        }
      } else if (q.detectionStatus === 'MULTIPLE' && q.answer) {
        for (const opt of q.answer.split('/')) {
          const row = OPTIONS.indexOf(opt);
          if (row >= 0) {
            drawCellHighlight(ctx, quad, q.col, row, w, h, 'rgba(236, 72, 153, 0.32)', '#db2777', '?');
          }
        }
      }
    }
  }

  // Draw Interactive Calibration Grid & Corner Handles (Offline Mode)
  if (showGrid) {
    drawQuadGrid(ctx, state.quads.table1, w, h, '#2563eb', 'Tabel 1 (No 1–20)');
    drawQuadGrid(ctx, state.quads.table2, w, h, '#7c3aed', 'Tabel 2 (No 21–40)');
  }
}

function drawCellHighlight(ctx, quad, col, row, w, h, fill, stroke, symbol) {
  const p0 = quadPoint(quad, col / 20, row / 5);
  const p1 = quadPoint(quad, (col + 1) / 20, row / 5);
  const p2 = quadPoint(quad, (col + 1) / 20, (row + 1) / 5);
  const p3 = quadPoint(quad, col / 20, (row + 1) / 5);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(p0.x * w, p0.y * h);
  ctx.lineTo(p1.x * w, p1.y * h);
  ctx.lineTo(p2.x * w, p2.y * h);
  ctx.lineTo(p3.x * w, p3.y * h);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Draw small badge symbol in center
  const cx = ((p0.x + p1.x + p2.x + p3.x) / 4) * w;
  const cy = ((p0.y + p1.y + p2.y + p3.y) / 4) * h;
  ctx.fillStyle = stroke;
  ctx.font = 'bold 11px Plus Jakarta Sans, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol, cx, cy);
  ctx.restore();
}

function drawQuadGrid(ctx, quad, w, h, color, label) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;

  // Outer curved border (top, right, bottom, left) matching exact quadPoint mesh!
  ctx.beginPath();
  for (let s = 0; s <= 12; s++) {
    const pt = quadPoint(quad, s / 12, 0);
    if (s === 0) ctx.moveTo(pt.x * w, pt.y * h);
    else ctx.lineTo(pt.x * w, pt.y * h);
  }
  for (let s = 1; s <= 5; s++) {
    const pt = quadPoint(quad, 1, s / 5);
    ctx.lineTo(pt.x * w, pt.y * h);
  }
  for (let s = 11; s >= 0; s--) {
    const pt = quadPoint(quad, s / 12, 1);
    ctx.lineTo(pt.x * w, pt.y * h);
  }
  for (let s = 4; s >= 0; s--) {
    const pt = quadPoint(quad, 0, s / 5);
    ctx.lineTo(pt.x * w, pt.y * h);
  }
  ctx.closePath();
  ctx.stroke();

  // Internal grid lines (20 cols, 5 rows) following snapped columns & paper bow
  ctx.lineWidth = 0.75;
  ctx.globalAlpha = 0.58;
  for (let c = 1; c < 20; c++) {
    const top = quadPoint(quad, c / 20, 0);
    const mid = quadPoint(quad, c / 20, 0.5);
    const bot = quadPoint(quad, c / 20, 1);
    ctx.beginPath();
    ctx.moveTo(top.x * w, top.y * h);
    ctx.lineTo(mid.x * w, mid.y * h);
    ctx.lineTo(bot.x * w, bot.y * h);
    ctx.stroke();
  }
  for (let r = 1; r < 5; r++) {
    ctx.beginPath();
    for (let s = 0; s <= 12; s++) {
      const pt = quadPoint(quad, s / 12, r / 5);
      if (s === 0) ctx.moveTo(pt.x * w, pt.y * h);
      else ctx.lineTo(pt.x * w, pt.y * h);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Label pill
  const lx = quad[0].x * w;
  const ly = quad[0].y * h - 8;
  ctx.fillStyle = color;
  ctx.font = 'bold 11px Plus Jakarta Sans, sans-serif';
  ctx.fillText(label, lx + 4, ly);

  // Corner handles
  const cornerNames = ['TL', 'TR', 'BR', 'BL'];
  quad.forEach((pt, idx) => {
    const px = pt.x * w;
    const py = pt.y * h;
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = color;
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cornerNames[idx], px, py);
  });

  ctx.restore();
}

// ==================== CORNER DRAGGING + LOUPE MAGNIFIER ====================
function getCanvasCoords(evt) {
  const rect = els.sheetCanvas.getBoundingClientRect();
  const scaleX = els.sheetCanvas.width / rect.width;
  const scaleY = els.sheetCanvas.height / rect.height;
  const clientX = evt.touches ? evt.touches[0].clientX : evt.clientX;
  const clientY = evt.touches ? evt.touches[0].clientY : evt.clientY;
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top) * scaleY,
  };
}

function drawLoupe(normX, normY) {
  if (!state.image) return;
  const loupe = els.loupeCanvas;
  loupe.hidden = false;
  const ctx = loupe.getContext('2d');
  const size = loupe.width;
  const zoom = 2.6;
  const srcW = size / zoom;
  const srcH = size / zoom;
  const sx = normX * state.image.naturalWidth - srcW / 2;
  const sy = normY * state.image.naturalHeight - srcH / 2;

  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(state.image, sx, sy, srcW, srcH, 0, 0, size, size);

  // Crosshair
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.moveTo(0, size / 2);
  ctx.lineTo(size, size / 2);
  ctx.stroke();
}

function onPointerDown(evt) {
  if (!state.image || state.mode !== 'offline' || !els.chkShowGrid.checked) return;
  const pos = getCanvasCoords(evt);
  const w = els.sheetCanvas.width;
  const h = els.sheetCanvas.height;
  const hitRadius = evt.touches ? 28 : 18;

  for (const tblName of ['table1', 'table2']) {
    const quad = state.quads[tblName];
    for (let i = 0; i < 4; i++) {
      const dx = quad[i].x * w - pos.x;
      const dy = quad[i].y * h - pos.y;
      if (Math.hypot(dx, dy) <= hitRadius) {
        state.dragging = { table: tblName, idx: i };
        evt.preventDefault();
        drawLoupe(quad[i].x, quad[i].y);
        return;
      }
    }
  }
}

function onPointerMove(evt) {
  if (!state.dragging || !state.image) return;
  evt.preventDefault();
  const pos = getCanvasCoords(evt);
  const nx = Math.max(0, Math.min(1, pos.x / els.sheetCanvas.width));
  const ny = Math.max(0, Math.min(1, pos.y / els.sheetCanvas.height));
  const q = state.quads[state.dragging.table];
  q[state.dragging.idx] = { x: nx, y: ny };
  delete q._colU;
  delete q._bowTop;
  delete q._bowBot;
  drawCanvas();
  drawLoupe(nx, ny);
}

function onPointerUp() {
  if (!state.dragging) return;
  state.dragging = null;
  els.loupeCanvas.hidden = true;
  // Re-run offline scan automatically if results already exist
  if (state.results && state.mode === 'offline') {
    runOfflineScan(false);
  }
}

els.sheetCanvas.addEventListener('mousedown', onPointerDown);
window.addEventListener('mousemove', onPointerMove);
window.addEventListener('mouseup', onPointerUp);
els.sheetCanvas.addEventListener('touchstart', onPointerDown, { passive: false });
window.addEventListener('touchmove', onPointerMove, { passive: false });
window.addEventListener('touchend', onPointerUp);

// Calibration buttons & sliders
els.btnAutoDetect.addEventListener('click', () => {
  if (!state.image) return;
  state.quads = autoDetectTableQuads(state.image);
  drawCanvas();
  if (state.quads._detected) {
    showToast('✓ Tabel 1 & Tabel 2 berhasil dikunci otomatis!');
  } else {
    showToast('⚠ Garis tabel kurang jelas — silakan sesuaikan 4 sudut secara manual.');
  }
  if (state.results) runOfflineScan(false);
});

els.btnResetCorners.addEventListener('click', () => {
  state.quads = getDefaultQuads();
  drawCanvas();
  if (state.results) runOfflineScan(false);
});

els.chkShowOverlay.addEventListener('change', drawCanvas);
els.chkShowGrid.addEventListener('change', drawCanvas);

els.sliderInk.addEventListener('input', () => {
  els.valInk.textContent = els.sliderInk.value;
  if (state.results && state.mode === 'offline') runOfflineScan(false);
});
els.sliderCancel.addEventListener('input', () => {
  els.valCancel.textContent = els.sliderCancel.value;
  if (state.results && state.mode === 'offline') runOfflineScan(false);
});

// ==================== SCAN EXECUTION ====================
function runOfflineScan(notify = true) {
  if (!state.image) return;
  const inkSensitivity = Number(els.sliderInk.value);
  const cancelSensitivity = Number(els.sliderCancel.value);
  state.results = scanSheetOffline(state.image, state.quads, {
    inkSensitivity,
    cancelSensitivity,
  });
  els.btnSaveToRekap.disabled = false;
  drawCanvas();
  renderResults();
  if (notify) {
    const ralatCount = state.results.filter((q) => q.cancelled.length > 0).length;
    showToast(`Pemindaian selesai! Ditemukan ${ralatCount} soal dengan coretan (=) / ralat.`);
  }
}

async function runAIScan() {
  if (!state.image || state.isScanning) return;
  if (!state.settings.apiKey) {
    openSettingsModal();
    showToast('Masukkan Gemini API Key terlebih dahulu untuk Mode AI Vision.');
    return;
  }

  state.isScanning = true;
  els.btnScanNow.disabled = true;
  els.btnScanNow.textContent = '⏳ Memindai dengan Gemini AI...';

  try {
    const aiRes = await scanSheetWithAI(state.image, {
      apiKey: state.settings.apiKey,
      model: state.settings.model,
      readEssay: state.settings.readEssay,
    });

    if (aiRes.student.nama) els.inpNama.value = aiRes.student.nama;
    if (aiRes.student.kelas) els.inpKelas.value = aiRes.student.kelas;
    if (aiRes.student.mapel) els.inpMapel.value = aiRes.student.mapel;
    if (aiRes.student.no_peserta) els.inpNoPeserta.value = aiRes.student.no_peserta;
    if (aiRes.essaySummary) els.txtEssayNotes.value = aiRes.essaySummary;

    state.results = aiRes.questions;
    els.btnSaveToRekap.disabled = false;
    drawCanvas();
    renderResults();

    const ralatCount = state.results.filter((q) => q.cancelled.length > 0).length;
    showToast(`AI Vision selesai! ${ralatCount} soal dengan coretan (=) / ganti jawaban terdeteksi.`);
  } catch (err) {
    console.error(err);
    showToast(`Gagal scan AI: ${err.message}`);
  } finally {
    state.isScanning = false;
    els.btnScanNow.disabled = false;
    els.btnScanNow.textContent = '🔍 Pindai & Koreksi';
  }
}

els.btnScanNow.addEventListener('click', () => {
  if (state.mode === 'offline') {
    runOfflineScan(true);
  } else {
    runAIScan();
  }
});

// ==================== SCORING & RESULTS RENDERING ====================
function computeScoreSummary() {
  if (!state.results) {
    return { benar: 0, salah: 0, kosong: 0, ralat: 0, pgScore: 0, essayScore: 0, finalScore: 0 };
  }
  let benar = 0;
  let salah = 0;
  let kosong = 0;
  let ralat = 0;

  for (const q of state.results) {
    const keyOpt = state.answerKey[q.number - 1] || '';
    if (q.cancelled && q.cancelled.length > 0) ralat++;
    if (!q.answer) {
      kosong++;
    } else if (keyOpt && q.answer === keyOpt) {
      benar++;
    } else {
      salah++;
    }
  }

  const pgScore = (benar / 40) * 100;
  const includeEssay = els.chkIncludeEssay.checked;
  const essayScore = Math.max(0, Math.min(100, Number(els.inpScoreEssay.value) || 0));
  const wPG = Number(els.inpWeightPG.value) || 70;
  const wEssay = Number(els.inpWeightEssay.value) || 30;
  const totalW = wPG + wEssay || 100;

  const finalScore = includeEssay
    ? (pgScore * wPG + essayScore * wEssay) / totalW
    : pgScore;

  return {
    benar,
    salah,
    kosong,
    ralat,
    pgScore: Math.round(pgScore * 10) / 10,
    essayScore: Math.round(essayScore * 10) / 10,
    finalScore: Math.round(finalScore * 10) / 10,
  };
}

function renderResults() {
  const s = computeScoreSummary();

  if (!state.results) {
    els.statNilai.textContent = '—';
    els.statBenar.textContent = '0';
    els.statSalah.textContent = '0';
    els.statKosong.textContent = 'Kosong: 0';
    els.statRalat.textContent = '0';
    els.badgeRalatCount.textContent = '0';
    els.answersTableBody.innerHTML = `<tr><td colspan="5" class="empty-cell">Upload foto lalu klik <strong>Pindai &amp; Koreksi</strong> untuk melihat hasil.</td></tr>`;
    els.ralatList.innerHTML = `<div class="empty-state-sm">Belum ada ralat/coretan terdeteksi.</div>`;
    return;
  }

  els.statNilai.textContent = s.finalScore.toFixed(1).replace(/\.0$/, '');
  els.statNilaiSub.textContent = els.chkIncludeEssay.checked
    ? `PG ${els.inpWeightPG.value}% + Essay ${els.inpWeightEssay.value}%`
    : 'PG 100%';
  els.statBenar.textContent = String(s.benar);
  els.statSalah.textContent = String(s.salah);
  els.statKosong.textContent = `Kosong: ${s.kosong}`;
  els.statRalat.textContent = String(s.ralat);
  els.badgeRalatCount.textContent = String(s.ralat);

  // Render All 40 Table
  const filter = els.filterStatus.value;
  const rowsHtml = [];

  for (const q of state.results) {
    const keyOpt = state.answerKey[q.number - 1] || '-';
    const isCorrect = Boolean(q.answer && keyOpt && q.answer === keyOpt);
    const hasCancel = q.cancelled && q.cancelled.length > 0;
    const isReview = !q.answer || q.detectionStatus === 'MULTIPLE';

    if (filter === 'wrong' && (isCorrect || !q.answer)) continue;
    if (filter === 'changed' && !hasCancel) continue;
    if (filter === 'review' && !isReview) continue;

    let statusPill = '';
    if (!q.answer) {
      statusPill = `<span class="status-pill st-empty">Kosong</span>`;
    } else if (q.detectionStatus === 'MULTIPLE') {
      statusPill = `<span class="status-pill st-multi">Ganda</span>`;
    } else if (isCorrect) {
      statusPill = `<span class="status-pill st-correct">✓ Benar</span>`;
    } else {
      statusPill = `<span class="status-pill st-wrong">✗ Salah</span>`;
    }

    const cancelHtml = hasCancel
      ? q.cancelled
          .map(
            (c) =>
              `<span class="cancel-badge" title="Dicoret dengan ${c.type}"><span class="strike-opt">${c.option}</span> (${c.type})</span>`
          )
          .join(' ')
      : '<span class="muted">—</span>';

    const optsHtml = ['', ...OPTIONS]
      .map(
        (opt) =>
          `<option value="${opt}" ${q.answer === opt ? 'selected' : ''}>${opt || '—'}</option>`
      )
      .join('');

    const extraMulti =
      q.answer && !OPTIONS.includes(q.answer)
        ? `<option value="${q.answer}" selected>${q.answer}</option>`
        : '';

    rowsHtml.push(`
      <tr>
        <td><strong>${q.number}</strong></td>
        <td>
          <select class="ans-select" data-qnum="${q.number}">
            ${extraMulti}
            ${optsHtml}
          </select>
        </td>
        <td>${cancelHtml}</td>
        <td><code>${keyOpt}</code></td>
        <td>${statusPill}</td>
      </tr>
    `);
  }

  els.answersTableBody.innerHTML =
    rowsHtml.length > 0
      ? rowsHtml.join('')
      : `<tr><td colspan="5" class="empty-cell">Tidak ada soal yang cocok dengan filter ini.</td></tr>`;

  // Bind manual override dropdowns
  els.answersTableBody.querySelectorAll('.ans-select').forEach((sel) => {
    sel.addEventListener('change', () => {
      const qNum = Number(sel.dataset.qnum);
      const item = state.results.find((r) => r.number === qNum);
      if (!item) return;
      item.answer = sel.value;
      item.manualOverride = true;
      item.detectionStatus = sel.value
        ? item.cancelled.length > 0
          ? 'CHANGED'
          : 'OK'
        : 'EMPTY';
      drawCanvas();
      renderResults();
    });
  });

  // Render Ralat / Coretan (=) Inspector Tab
  const ralatItems = state.results.filter(
    (q) => (q.cancelled && q.cancelled.length > 0) || q.detectionStatus === 'MULTIPLE'
  );

  if (ralatItems.length === 0) {
    els.ralatList.innerHTML = `<div class="empty-state-sm">Tidak ada coretan (<code>=</code>) atau jawaban ganda yang terdeteksi pada lembar ini.</div>`;
  } else {
    els.ralatList.innerHTML = ralatItems
      .map((q) => {
        const keyOpt = state.answerKey[q.number - 1] || '-';
        const isCorrect = q.answer && q.answer === keyOpt;
        const cancelText = q.cancelled.map((c) => `${c.option} (${c.type})`).join(', ');
        return `
          <div class="ralat-card">
            ${q.thumb ? `<img src="${q.thumb}" alt="Potongan soal ${q.number}" class="ralat-thumb" />` : ''}
            <div class="ralat-info">
              <strong>Soal Nomor ${q.number}</strong>
              <div class="ralat-flow">
                ${
                  cancelText
                    ? `<span class="cancel-badge"><span class="strike-opt">${cancelText}</span></span> <span>→</span>`
                    : ''
                }
                <span>Jawaban Akhir: <code>${q.answer || 'Kosong'}</code></span>
              </div>
              <div class="muted small">
                Kunci: <strong>${keyOpt}</strong> ·
                ${
                  q.answer
                    ? isCorrect
                      ? '<span style="color:#059669;font-weight:700">✓ Benar</span>'
                      : '<span style="color:#dc2626;font-weight:700">✗ Salah</span>'
                    : 'Kosong'
                }
                ${q.note ? `<br/>${q.note}` : ''}
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }
}

els.filterStatus.addEventListener('change', renderResults);
els.chkIncludeEssay.addEventListener('change', renderResults);
els.inpWeightPG.addEventListener('input', renderResults);
els.inpWeightEssay.addEventListener('input', renderResults);
els.inpScoreEssay.addEventListener('input', renderResults);

// ==================== ANSWER KEY MANAGER ====================
function renderKeyGrids() {
  const buildGrid = (container, start, end) => {
    container.innerHTML = '';
    for (let n = start; n <= end; n++) {
      const cur = state.answerKey[n - 1] || '';
      const row = document.createElement('div');
      row.className = 'key-item';
      row.innerHTML = `
        <span class="key-num">${n}.</span>
        <div class="key-opts">
          ${OPTIONS.map(
            (opt) =>
              `<button type="button" class="key-opt-btn ${cur === opt ? 'selected' : ''}" data-n="${n}" data-opt="${opt}">${opt}</button>`
          ).join('')}
        </div>
      `;
      container.appendChild(row);
    }

    container.querySelectorAll('.key-opt-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const n = Number(btn.dataset.n);
        const opt = btn.dataset.opt;
        state.answerKey[n - 1] = opt;
        saveJSON(STORAGE_KEYS.ANSWER_KEY, state.answerKey);
        renderKeyGrids();
        if (state.results) {
          drawCanvas();
          renderResults();
        }
      });
    });
  };

  buildGrid(els.keyGrid1, 1, 20);
  buildGrid(els.keyGrid2, 21, 40);

  const filled = state.answerKey.filter((k) => OPTIONS.includes(k)).length;
  els.navKeyCount.textContent = `${filled}`;
  if (els.mNavKeyCount) els.mNavKeyCount.textContent = `${filled}`;
  els.inpQuickKey.value = state.answerKey.join('');
}

function renderKeyPresetsDropdown() {
  const names = Object.keys(state.keyPresets);
  els.selKeyPresets.innerHTML =
    `<option value="">— Muat Paket Tersimpan (${names.length}) —</option>` +
    names.map((n) => `<option value="${n}">${n}</option>`).join('');
}

els.btnApplyQuickKey.addEventListener('click', () => {
  const letters = els.inpQuickKey.value
    .toUpperCase()
    .replace(/[^A-E]/g, '')
    .split('');
  if (letters.length === 0) {
    showToast('Masukkan huruf A–E untuk kunci jawaban.');
    return;
  }
  for (let i = 0; i < 40; i++) {
    if (letters[i]) state.answerKey[i] = letters[i];
  }
  saveJSON(STORAGE_KEYS.ANSWER_KEY, state.answerKey);
  renderKeyGrids();
  if (state.results) {
    drawCanvas();
    renderResults();
  }
  showToast(`Berhasil menerapkan ${Math.min(40, letters.length)} kunci jawaban.`);
});

els.btnUseSampleKey.addEventListener('click', () => {
  state.answerKey = [...SAMPLE_KEY];
  saveJSON(STORAGE_KEYS.ANSWER_KEY, state.answerKey);
  renderKeyGrids();
  if (state.results) {
    drawCanvas();
    renderResults();
  }
  showToast('Contoh kunci jawaban (40 soal) diterapkan.');
});

els.btnSaveKeyPreset.addEventListener('click', () => {
  const name = els.inpKeyPresetName.value.trim();
  if (!name) {
    showToast('Ketik nama paket kunci terlebih dahulu.');
    return;
  }
  state.keyPresets[name] = [...state.answerKey];
  saveJSON(STORAGE_KEYS.KEY_PRESETS, state.keyPresets);
  renderKeyPresetsDropdown();
  els.inpKeyPresetName.value = '';
  showToast(`Paket kunci "${name}" disimpan!`);
});

els.selKeyPresets.addEventListener('change', () => {
  const name = els.selKeyPresets.value;
  if (!name || !state.keyPresets[name]) return;
  state.answerKey = [...state.keyPresets[name]];
  saveJSON(STORAGE_KEYS.ANSWER_KEY, state.answerKey);
  renderKeyGrids();
  if (state.results) {
    drawCanvas();
    renderResults();
  }
  showToast(`Paket kunci "${name}" dimuat.`);
});

// ==================== CLASS GRADEBOOK (REKAP) & CSV EXPORT ====================
function renderRekap() {
  els.navRekapCount.textContent = String(state.rekap.length);
  if (els.mNavRekapCount) els.mNavRekapCount.textContent = String(state.rekap.length);
  els.rekapTotal.textContent = String(state.rekap.length);

  if (state.rekap.length === 0) {
    els.rekapAvg.textContent = '—';
    els.rekapMax.textContent = '—';
    els.rekapMin.textContent = '—';
    els.rekapTableBody.innerHTML = `<tr><td colspan="12" class="empty-cell">Belum ada data siswa yang disimpan.</td></tr>`;
    return;
  }

  const scores = state.rekap.map((r) => r.finalScore);
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  els.rekapAvg.textContent = avg.toFixed(1);
  els.rekapMax.textContent = Math.max(...scores).toFixed(1);
  els.rekapMin.textContent = Math.min(...scores).toFixed(1);

  els.rekapTableBody.innerHTML = state.rekap
    .map(
      (r, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(r.nama || 'Tanpa Nama')}</strong></td>
        <td>${escapeHtml(r.kelas || '-')}</td>
        <td><code>${escapeHtml(r.noPeserta || '-')}</code></td>
        <td>${escapeHtml(r.mapel || '-')}</td>
        <td style="color:#059669;font-weight:700">${r.benar}</td>
        <td style="color:#dc2626;font-weight:700">${r.salah}</td>
        <td><span class="cancel-badge">${r.ralat}</span></td>
        <td>${r.pgScore}</td>
        <td>${r.includeEssay ? r.essayScore : '—'}</td>
        <td><strong>${r.finalScore}</strong></td>
        <td><button class="btn btn-sm btn-danger-ghost" data-del="${idx}">Hapus</button></td>
      </tr>
    `
    )
    .join('');

  els.rekapTableBody.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.del);
      state.rekap.splice(idx, 1);
      saveJSON(STORAGE_KEYS.REKAP, state.rekap);
      renderRekap();
    });
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

els.btnSaveToRekap.addEventListener('click', () => {
  if (!state.results) return;
  const s = computeScoreSummary();
  const entry = {
    savedAt: new Date().toISOString(),
    nama: els.inpNama.value.trim() || 'Siswa Tanpa Nama',
    kelas: els.inpKelas.value.trim(),
    mapel: els.inpMapel.value.trim(),
    noPeserta: els.inpNoPeserta.value.trim(),
    benar: s.benar,
    salah: s.salah,
    kosong: s.kosong,
    ralat: s.ralat,
    pgScore: s.pgScore,
    includeEssay: els.chkIncludeEssay.checked,
    essayScore: s.essayScore,
    finalScore: s.finalScore,
    answers: state.results.map((q) => q.answer || '-'),
    cancelledList: state.results
      .filter((q) => q.cancelled.length > 0)
      .map((q) => `No.${q.number}:${q.cancelled.map((c) => c.option).join('/')}->${q.answer || '-'}`),
  };
  state.rekap.push(entry);
  saveJSON(STORAGE_KEYS.REKAP, state.rekap);
  renderRekap();
  showToast(`Nilai ${entry.nama} (${entry.finalScore}) disimpan ke Rekap Kelas!`);
});

els.btnExportCSV.addEventListener('click', () => {
  if (state.rekap.length === 0) {
    showToast('Belum ada data di Rekap Kelas untuk diekspor.');
    return;
  }
  const qHeaders = Array.from({ length: 40 }, (_, i) => `No_${i + 1}`);
  const headers = [
    'No',
    'Nama Siswa',
    'Kelas',
    'No Peserta',
    'Mata Pelajaran',
    'Benar',
    'Salah',
    'Kosong',
    'Jumlah Ralat (=)',
    'Detail Ralat',
    'Nilai PG',
    'Nilai Essay',
    'Nilai Akhir',
    ...qHeaders,
  ];

  const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.map(csvEscape).join(',')];

  state.rekap.forEach((r, idx) => {
    const row = [
      idx + 1,
      r.nama,
      r.kelas,
      r.noPeserta,
      r.mapel,
      r.benar,
      r.salah,
      r.kosong,
      r.ralat,
      (r.cancelledList || []).join('; '),
      r.pgScore,
      r.includeEssay ? r.essayScore : '',
      r.finalScore,
      ...(r.answers || []),
    ];
    lines.push(row.map(csvEscape).join(','));
  });

  // Add UTF-8 BOM so Microsoft Excel opens Indonesian characters cleanly
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `rekap-nilai-koreksicepat-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  showToast('File CSV berhasil diunduh (siap dibuka di Excel).');
});

els.btnClearRekap.addEventListener('click', () => {
  if (state.rekap.length === 0) return;
  if (!confirm('Hapus seluruh data rekap nilai kelas?')) return;
  state.rekap = [];
  saveJSON(STORAGE_KEYS.REKAP, state.rekap);
  renderRekap();
  showToast('Rekap kelas dikosongkan.');
});

// ==================== SETTINGS MODAL ====================
function openSettingsModal() {
  els.inpGeminiKey.value = state.settings.apiKey || '';
  els.selGeminiModel.value = state.settings.model || 'gemini-4-hydrogen';
  els.chkAIReadEssay.checked = state.settings.readEssay !== false;
  els.settingsModal.hidden = false;
}

els.btnSettings.addEventListener('click', openSettingsModal);
els.btnCloseSettings.addEventListener('click', () => {
  els.settingsModal.hidden = true;
});
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) els.settingsModal.hidden = true;
});

els.btnSaveSettings.addEventListener('click', () => {
  state.settings = {
    apiKey: els.inpGeminiKey.value.trim(),
    model: els.selGeminiModel.value,
    readEssay: els.chkAIReadEssay.checked,
  };
  saveJSON(STORAGE_KEYS.SETTINGS, state.settings);
  els.settingsModal.hidden = true;
  showToast('Pengaturan AI Vision tersimpan.');
});

// ==================== INIT ====================
renderKeyGrids();
renderKeyPresetsDropdown();
renderRekap();
setMode('offline');

// Collapse calibration panel by default on small mobile screens so camera takes priority
if (window.innerWidth <= 768 && els.offlineDetails) {
  els.offlineDetails.open = false;
}
