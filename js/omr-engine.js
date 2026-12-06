/**
 * Offline Grid OMR Engine for Indonesian Cross-Mark (X) Answer Sheets
 * Supports:
 * - Perspective / bilinear quad mapping for Table 1 (1-20) and Table 2 (21-40)
 * - Adaptive local thresholding (robust to uneven lighting & shadows)
 * - Distinction between valid 'X', cancelled '=' over 'X', and heavy scribble/coretan
 * - Column-level replacement answer resolution + cropped column preview generation
 */

export const OPTIONS = ['A', 'B', 'C', 'D', 'E'];

/**
 * Default normalized quad corners (0..1) tuned for the standard SMA grid sheet layout:
 * Each quad is [TL, TR, BR, BL] covering the 20 columns x 5 rows (A-E) answer area.
 */
export function getDefaultQuads() {
  return {
    table1: [
      { x: 0.228, y: 0.243 }, // TL (col 1, row A top-left)
      { x: 0.916, y: 0.242 }, // TR (col 20, row A top-right)
      { x: 0.916, y: 0.298 }, // BR (col 20, row E bottom-right)
      { x: 0.226, y: 0.297 }, // BL (col 1, row E bottom-left)
    ],
    table2: [
      { x: 0.223, y: 0.322 }, // TL (col 21, row A top-left)
      { x: 0.913, y: 0.322 }, // TR (col 40, row A top-right)
      { x: 0.911, y: 0.380 }, // BR (col 40, row E bottom-right)
      { x: 0.220, y: 0.379 }, // BL (col 21, row E bottom-left)
    ],
  };
}

/**
 * Bilinear interpolation inside a quad [TL, TR, BR, BL] for u,v in [0, 1].
 */
export function quadPoint(quad, u, v) {
  const [tl, tr, br, bl] = quad;
  const topX = tl.x + (tr.x - tl.x) * u;
  const topY = tl.y + (tr.y - tl.y) * u;
  const botX = bl.x + (br.x - bl.x) * u;
  const botY = bl.y + (br.y - bl.y) * u;
  return {
    x: topX + (botX - topX) * v,
    y: topY + (botY - topY) * v,
  };
}

/**
 * Convert an HTMLImageElement to offscreen ImageData for fast pixel analysis.
 */
export function extractImageData(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  return {
    canvas,
    ctx,
    width: canvas.width,
    height: canvas.height,
    data: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
  };
}

/**
 * Sample grayscale luminance (0..255) at float pixel coordinates using bilinear sampling.
 */
function sampleGray(data, w, h, px, py) {
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(px)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(py)));
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = px - x0;
  const fy = py - y0;

  const l = (x, y) => {
    const idx = (y * w + x) * 4;
    return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  };

  const top = l(x0, y0) * (1 - fx) + l(x1, y0) * fx;
  const bot = l(x0, y1) * (1 - fx) + l(x1, y1) * fx;
  return top * (1 - fy) + bot * fy;
}

/**
 * Analyze a single cell (col 0..19, row 0..4) inside a quad.
 * Returns ink metrics + horizontal bar ('=') & scribble scores.
 */
function analyzeCell(imgInfo, quad, col, row, inkSensitivity) {
  const PATCH = 26;
  const MARGIN_X = 0.22; // Exclude vertical grid lines cleanly
  const MARGIN_Y = 0.24; // Exclude horizontal grid lines cleanly
  const uStart = (col + MARGIN_X) / 20;
  const uEnd = (col + 1 - MARGIN_X) / 20;
  const vStart = (row + MARGIN_Y) / 5;
  const vEnd = (row + 1 - MARGIN_Y) / 5;

  const grays = new Float32Array(PATCH * PATCH);
  for (let py = 0; py < PATCH; py++) {
    const v = vStart + ((py + 0.5) / PATCH) * (vEnd - vStart);
    for (let px = 0; px < PATCH; px++) {
      const u = uStart + ((px + 0.5) / PATCH) * (uEnd - uStart);
      const pt = quadPoint(quad, u, v);
      grays[py * PATCH + px] = sampleGray(
        imgInfo.data,
        imgInfo.width,
        imgInfo.height,
        pt.x * imgInfo.width,
        pt.y * imgInfo.height
      );
    }
  }

  // Estimate local paper background luminance using 85th percentile
  const sorted = Float32Array.from(grays).sort();
  const bgLum = sorted[Math.floor(sorted.length * 0.85)];
  const inkThresh = Math.max(16, inkSensitivity + 6);

  // Build binary ink mask
  const mask = new Uint8Array(PATCH * PATCH);
  let inkCount = 0;
  let diagInk = 0;
  let totalDiagBand = 0;
  let rowsWithInk = 0;

  for (let y = 0; y < PATCH; y++) {
    let rowHasInk = false;
    for (let x = 0; x < PATCH; x++) {
      const diff = bgLum - grays[y * PATCH + x];
      const isInk = diff > inkThresh ? 1 : 0;
      mask[y * PATCH + x] = isInk;
      if (isInk) {
        inkCount++;
        rowHasInk = true;
      }

      // Check proximity to main diagonals (for X signature)
      const d1 = Math.abs(x - y);
      const d2 = Math.abs(x - (PATCH - 1 - y));
      if (d1 <= 3 || d2 <= 3) {
        totalDiagBand++;
        if (isInk) diagInk++;
      }
    }
    if (rowHasInk) rowsWithInk++;
  }

  const inkRatio = inkCount / (PATCH * PATCH);
  const vertSpan = rowsWithInk / PATCH;

  // Horizontal stroke detection strictly in the middle band (avoids any top/bottom border bleed)
  let maxHorizRun = 0;
  let strongHorizRows = 0;
  let horizBands = 0;
  let inBand = false;

  for (let y = 5; y < PATCH - 5; y++) {
    let rowInk = 0;
    let curRun = 0;
    let bestRun = 0;
    let gapAllowance = 1;

    for (let x = 0; x < PATCH; x++) {
      if (mask[y * PATCH + x]) {
        rowInk++;
        curRun++;
        gapAllowance = 1;
        if (curRun > bestRun) bestRun = curRun;
      } else if (curRun > 0 && gapAllowance > 0 && x + 1 < PATCH && mask[y * PATCH + x + 1]) {
        gapAllowance--;
        curRun++;
      } else {
        curRun = 0;
      }
    }

    const runFrac = bestRun / PATCH;
    const fillFrac = rowInk / PATCH;
    if (runFrac > maxHorizRun) maxHorizRun = runFrac;

    // A horizontal bar ('=' stroke) spans >= 56% of inner cell width
    if (runFrac >= 0.56 || fillFrac >= 0.60) {
      strongHorizRows++;
      if (!inBand) {
        horizBands++;
        inBand = true;
      }
    } else {
      inBand = false;
    }
  }

  // Horizontal score (0..100): boosted if >= 2 distinct horizontal bands ('=')
  let horizScore = maxHorizRun * 60 + Math.min(strongHorizRows / PATCH, 0.5) * 70;
  if (horizBands >= 2) horizScore += 25;
  horizScore = Math.min(100, horizScore);

  const diagRatio = totalDiagBand > 0 ? diagInk / totalDiagBand : 0;

  // Combined cancellation score (0..100)
  const scribbleScore = Math.min(100, (inkRatio / 0.36) * 100);
  const cancelScore = Math.max(
    horizScore * 0.8 + scribbleScore * 0.3,
    scribbleScore
  );

  return {
    option: OPTIONS[row],
    row,
    inkRatio,
    vertSpan,
    horizScore,
    horizBands,
    maxHorizRun,
    strongHorizRows,
    scribbleScore,
    cancelScore,
    diagRatio,
    bgLum,
  };
}

/**
 * Generate a cropped vertical strip preview (A..E) for a specific column so teachers
 * can visually inspect cancelled ('=') and replaced answers.
 */
function cropColumnStrip(imgInfo, quad, col) {
  const outW = 60;
  const outH = 140;
  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d');

  // Compute bounding box of the column in source pixels
  const pTL = quadPoint(quad, Math.max(0, (col - 0.15) / 20), 0);
  const pTR = quadPoint(quad, Math.min(1, (col + 1.15) / 20), 0);
  const pBL = quadPoint(quad, Math.max(0, (col - 0.15) / 20), 1);
  const pBR = quadPoint(quad, Math.min(1, (col + 1.15) / 20), 1);

  const minX = Math.max(0, Math.min(pTL.x, pBL.x) * imgInfo.width);
  const maxX = Math.min(imgInfo.width, Math.max(pTR.x, pBR.x) * imgInfo.width);
  const minY = Math.max(0, Math.min(pTL.y, pTR.y) * imgInfo.height);
  const maxY = Math.min(imgInfo.height, Math.max(pBL.y, pBR.y) * imgInfo.height);

  const sw = Math.max(4, maxX - minX);
  const sh = Math.max(4, maxY - minY);
  ctx.drawImage(imgInfo.canvas, minX, minY, sw, sh, 0, 0, outW, outH);
  return c.toDataURL('image/jpeg', 0.85);
}

/**
 * Scan all 40 questions across Table 1 (1-20) and Table 2 (21-40).
 * @param {HTMLImageElement} img
 * @param {{ table1: Array<{x:number,y:number}>, table2: Array<{x:number,y:number}> }} quads
 * @param {{ inkSensitivity?: number, cancelSensitivity?: number }} opts
 */
export function scanSheetOffline(img, quads, opts = {}) {
  const inkSensitivity = opts.inkSensitivity ?? 18;
  // cancelSensitivity slider: 25..90 (higher = MORE sensitive to detecting '=' / coretan)
  const cancelSlider = opts.cancelSensitivity ?? 55;
  const cancelThreshold = 112 - cancelSlider; // slider 55 -> threshold ~57; slider 75 -> threshold ~37

  const imgInfo = extractImageData(img);
  const questions = [];

  const tables = [
    { quad: quads.table1, offset: 0, tableIndex: 1 },
    { quad: quads.table2, offset: 20, tableIndex: 2 },
  ];

  for (const tbl of tables) {
    for (let col = 0; col < 20; col++) {
      const qNum = tbl.offset + col + 1;
      const cells = [];

      for (let row = 0; row < 5; row++) {
        cells.push(analyzeCell(imgInfo, tbl.quad, col, row, inkSensitivity));
      }

      // Determine minimum ink ratio & vertical span to count as a real mark (not border bleed)
      const minMarkInk = 0.055;
      const nonEmpty = cells.filter((c) => c.inkRatio >= minMarkInk && c.vertSpan >= 0.35);

      const marked = [];
      const cancelled = [];

      if (nonEmpty.length === 1) {
        const c = nonEmpty[0];
        // When only 1 cell has ink in the column, treat normal/bold 'X' as MARKED.
        // Only classify a lone cell as cancelled if it is heavily blacked out (>= 72% filled).
        if (c.inkRatio >= 0.72) {
          c.state = 'CANCELLED_SCRIBBLE';
          cancelled.push(c);
        } else {
          c.state = 'MARKED';
          marked.push(c);
        }
      } else if (nonEmpty.length >= 2) {
        // Multiple cells have ink! Very likely one (or more) was cancelled with '=' or coret
        // and another cell has the clean replacement 'X'.
        const sortedByInk = [...nonEmpty].sort((a, b) => a.inkRatio - b.inkRatio);
        const lightest = sortedByInk[0];

        for (const c of nonEmpty) {
          const isMuchDenser = c !== lightest && c.inkRatio >= lightest.inkRatio * 1.28;
          const isMoreHorizontal =
            c !== lightest &&
            (c.horizBands >= 2 || c.horizScore >= lightest.horizScore + 12) &&
            c.inkRatio >= lightest.inkRatio * 1.10;
          const isHeavyScribble = c.inkRatio >= 0.58;
          const isStrongEq =
            c !== lightest &&
            c.cancelScore >= cancelThreshold &&
            c.inkRatio >= lightest.inkRatio * 1.15;

          if (isMuchDenser || isMoreHorizontal || isHeavyScribble || isStrongEq) {
            c.state =
              c.horizBands >= 2 || c.horizScore >= 52
                ? 'CANCELLED_EQ'
                : 'CANCELLED_SCRIBBLE';
            cancelled.push(c);
          } else {
            c.state = 'MARKED';
            marked.push(c);
          }
        }
      }

      // Mark remaining cells as EMPTY
      for (const c of cells) {
        if (!c.state) c.state = 'EMPTY';
      }

      let finalAnswer = '';
      let detectionStatus = 'OK';
      let note = '';

      if (marked.length === 1) {
        finalAnswer = marked[0].option;
        if (cancelled.length > 0) {
          detectionStatus = 'CHANGED';
          const reasons = cancelled.map((c) =>
            c.state === 'CANCELLED_EQ' ? `${c.option} (=)` : `${c.option} (coret)`
          );
          note = `Dicoret ${reasons.join(', ')} → Diganti ${finalAnswer}`;
        }
      } else if (marked.length > 1) {
        // Pick the one with cleanest X (lowest cancelScore, reasonable ink) as tentative, but flag MULTIPLE
        marked.sort((a, b) => a.cancelScore - b.cancelScore);
        finalAnswer = marked.map((m) => m.option).join('/');
        detectionStatus = 'MULTIPLE';
        note = `Terdeteksi ${marked.length} silang aktif (${finalAnswer}) — mohon verifikasi`;
      } else {
        finalAnswer = '';
        detectionStatus = 'EMPTY';
        if (cancelled.length > 0) {
          note = `Semua tanda dicoret (${cancelled.map((c) => c.option).join(', ')}), belum ada jawaban baru`;
        }
      }

      const needsThumb = cancelled.length > 0 || detectionStatus === 'MULTIPLE';
      questions.push({
        number: qNum,
        tableIndex: tbl.tableIndex,
        col,
        answer: finalAnswer,
        cancelled: cancelled.map((c) => ({
          option: c.option,
          type: c.state === 'CANCELLED_EQ' ? '=' : 'coret',
          cancelScore: Math.round(c.cancelScore),
        })),
        detectionStatus, // 'OK' | 'CHANGED' | 'MULTIPLE' | 'EMPTY'
        note,
        cells,
        thumb: needsThumb ? cropColumnStrip(imgInfo, tbl.quad, col) : null,
        manualOverride: false,
      });
    }
  }

  return questions;
}

/**
 * Simple automatic table boundary detector using horizontal/vertical dark line projection
 * in the upper-middle region of the answer sheet (y: 16%..46%).
 */
export function autoDetectTableQuads(img) {
  const imgInfo = extractImageData(img);
  const { data, width: w, height: h } = imgInfo;

  // Scan horizontal dark-pixel density per row in y in [0.16*h, 0.48*h]
  const yStart = Math.floor(h * 0.16);
  const yEnd = Math.floor(h * 0.48);
  const xStart = Math.floor(w * 0.12);
  const xEnd = Math.floor(w * 0.94);

  const rowDark = new Float32Array(h);
  for (let y = yStart; y < yEnd; y++) {
    let dark = 0;
    for (let x = xStart; x < xEnd; x += 2) {
      const idx = (y * w + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (lum < 145) dark++;
    }
    rowDark[y] = dark / ((xEnd - xStart) / 2);
  }

  // Find horizontal grid line peaks (lines with > 38% dark pixels across table width)
  const lineYs = [];
  for (let y = yStart + 2; y < yEnd - 2; y++) {
    if (
      rowDark[y] > 0.34 &&
      rowDark[y] >= rowDark[y - 1] &&
      rowDark[y] >= rowDark[y + 1]
    ) {
      if (lineYs.length === 0 || y - lineYs[lineYs.length - 1] > h * 0.005) {
        lineYs.push(y);
      }
    }
  }

  // Group detected horizontal lines into 2 clusters (Table 1 and Table 2)
  if (lineYs.length < 6) {
    return getDefaultQuads();
  }

  // Find the largest vertical gap between consecutive horizontal lines -> separates Table 1 & Table 2
  let maxGap = 0;
  let splitIdx = -1;
  for (let i = 1; i < lineYs.length; i++) {
    const gap = lineYs[i] - lineYs[i - 1];
    if (gap > maxGap) {
      maxGap = gap;
      splitIdx = i;
    }
  }

  if (splitIdx < 2 || lineYs.length - splitIdx < 2 || maxGap < h * 0.012) {
    return getDefaultQuads();
  }

  const t1Lines = lineYs.slice(0, splitIdx);
  const t2Lines = lineYs.slice(splitIdx);

  // Each table has 1 header row + 5 option rows (A-E) -> top of row A is ~line[1], bottom of E is last line
  const t1Top = (t1Lines.length >= 6 ? t1Lines[t1Lines.length - 6] : t1Lines[0]) / h;
  const t1Bot = t1Lines[t1Lines.length - 1] / h;
  const t2Top = (t2Lines.length >= 6 ? t2Lines[t2Lines.length - 6] : t2Lines[0]) / h;
  const t2Bot = t2Lines[t2Lines.length - 1] / h;

  // Detect left & right edges of Table 1 using vertical dark projection
  const findXBounds = (yTopFrac, yBotFrac) => {
    const ya = Math.floor(yTopFrac * h);
    const yb = Math.floor(yBotFrac * h);
    const colDark = new Float32Array(w);
    for (let x = Math.floor(w * 0.06); x < Math.floor(w * 0.96); x++) {
      let d = 0;
      for (let y = ya; y <= yb; y += 2) {
        const idx = (y * w + x) * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        if (lum < 145) d++;
      }
      colDark[x] = d / Math.max(1, (yb - ya) / 2);
    }

    let leftOuter = 0.12;
    let rightOuter = 0.92;
    for (let x = Math.floor(w * 0.06); x < Math.floor(w * 0.40); x++) {
      if (colDark[x] > 0.45) {
        leftOuter = x / w;
        break;
      }
    }
    for (let x = Math.floor(w * 0.96); x > Math.floor(w * 0.65); x--) {
      if (colDark[x] > 0.45) {
        rightOuter = x / w;
        break;
      }
    }
    // The left label column ("Nomor / Jawaban") occupies ~13.2% of the total table width
    const totalW = rightOuter - leftOuter;
    const ansLeft = leftOuter + totalW * 0.132;
    return { ansLeft, rightOuter };
  };

  const b1 = findXBounds(t1Top, t1Bot);
  const b2 = findXBounds(t2Top, t2Bot);

  return {
    table1: [
      { x: b1.ansLeft, y: t1Top },
      { x: b1.rightOuter, y: t1Top },
      { x: b1.rightOuter, y: t1Bot },
      { x: b1.ansLeft, y: t1Bot },
    ],
    table2: [
      { x: b2.ansLeft, y: t2Top },
      { x: b2.rightOuter, y: t2Top },
      { x: b2.rightOuter, y: t2Bot },
      { x: b2.ansLeft, y: t2Bot },
    ],
  };
}
