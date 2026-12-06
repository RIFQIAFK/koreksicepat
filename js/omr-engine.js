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
 * Shadow-immune automatic table boundary detector.
 * Uses local vertical/horizontal contrast (immune to phone shadows & uneven lighting)
 * to locate Table 1 (1-20, A-E) and Table 2 (21-40, A-E) anywhere on the photo,
 * including automatic tilt compensation!
 */
export function autoDetectTableQuads(img) {
  // Work at a normalized resolution (~640px wide) for fast (<40ms) mobile execution
  const workW = Math.min(640, img.naturalWidth);
  const scale = workW / img.naturalWidth;
  const workH = Math.round(img.naturalHeight * scale);

  const c = document.createElement('canvas');
  c.width = workW;
  c.height = workH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, workW, workH);
  const rgba = ctx.getImageData(0, 0, workW, workH).data;

  // Build grayscale buffer
  const gray = new Uint8Array(workW * workH);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) | 0;
  }

  // 1. Compute shadow-immune horizontal line score for each row y
  const xScanStart = Math.floor(workW * 0.08);
  const xScanEnd = Math.floor(workW * 0.94);
  const yScanStart = Math.floor(workH * 0.05);
  const yScanEnd = Math.floor(workH * 0.88);
  const spanX = Math.max(1, xScanEnd - xScanStart);

  const hScore = new Float32Array(workH);
  let maxH = 0;
  const dyOff = Math.max(4, Math.round(workH * 0.005));

  for (let y = Math.max(dyOff, yScanStart); y < Math.min(workH - dyOff, yScanEnd); y++) {
    let hits = 0;
    const rowOff = y * workW;
    const upOff = (y - dyOff) * workW;
    const dnOff = (y + dyOff) * workW;

    for (let x = xScanStart; x < xScanEnd; x++) {
      const bg = (gray[upOff + x] + gray[dnOff + x]) * 0.5;
      if (bg - gray[rowOff + x] > 14) hits++;
    }
    const s = hits / spanX;
    hScore[y] = s;
    if (s > maxH) maxH = s;
  }

  if (maxH < 0.16) {
    return getDefaultQuads();
  }

  // 2. Extract horizontal line peaks
  const hThresh = Math.max(0.16, maxH * 0.40);
  const minLineSep = Math.max(5, Math.round(workH * 0.006));
  const peaks = [];

  for (let y = yScanStart + 2; y < yScanEnd - 2; y++) {
    const v = hScore[y];
    if (v >= hThresh && v >= hScore[y - 1] && v >= hScore[y + 1] && v >= hScore[y - 2] && v >= hScore[y + 2]) {
      if (peaks.length === 0 || y - peaks[peaks.length - 1] >= minLineSep) {
        peaks.push(y);
      } else if (v > hScore[peaks[peaks.length - 1]]) {
        peaks[peaks.length - 1] = y;
      }
    }
  }

  if (peaks.length < 6) {
    return getDefaultQuads();
  }

  // 3. Estimate typical single option-row height from consecutive peak gaps
  const smallGaps = [];
  for (let i = 1; i < peaks.length; i++) {
    const g = peaks[i] - peaks[i - 1];
    if (g >= minLineSep && g <= workH * 0.05) {
      smallGaps.push(g);
    }
  }
  if (smallGaps.length === 0) return getDefaultQuads();
  smallGaps.sort((a, b) => a - b);
  const rowH = smallGaps[Math.floor(smallGaps.length * 0.45)];

  // 4. Group peaks into table clusters (breaks when gap > 2.05 * rowH)
  const clusters = [];
  let cur = [peaks[0]];
  for (let i = 1; i < peaks.length; i++) {
    if (peaks[i] - peaks[i - 1] <= rowH * 2.15) {
      cur.push(peaks[i]);
    } else {
      clusters.push(cur);
      cur = [peaks[i]];
    }
  }
  clusters.push(cur);

  // Filter clusters that look like a 5-row Pilihan Ganda table (5..9 lines)
  const validTables = clusters.filter((cl) => cl.length >= 5 && cl.length <= 10);

  let t1Cluster, t2Cluster;
  if (validTables.length >= 2) {
    t1Cluster = validTables[0];
    t2Cluster = validTables[1];
  } else if (clusters.length >= 2) {
    // Fallback: pick top 2 largest clusters in upper 75% of image
    const upper = clusters.filter((cl) => cl[0] < workH * 0.72 && cl.length >= 4);
    if (upper.length >= 2) {
      t1Cluster = upper[0];
      t2Cluster = upper[1];
    } else {
      return getDefaultQuads();
    }
  } else {
    return getDefaultQuads();
  }

  // Helper: extract bottom 5 rows (A..E) from a table cluster + detect exact left/right X & tilt
  const buildTableQuad = (cluster) => {
    let yTop, yBot;
    if (cluster.length >= 6) {
      // Bottom 6 horizontal lines enclose the 5 rows A, B, C, D, E
      yTop = cluster[cluster.length - 6];
      yBot = cluster[cluster.length - 1];
    } else {
      // 5 lines -> extrapolate 1 row upward
      yBot = cluster[cluster.length - 1];
      yTop = Math.max(0, yBot - rowH * 5);
    }

    // Shadow-immune vertical line scan inside [yTop, yBot]
    const ya = Math.max(0, Math.floor(yTop));
    const yb = Math.min(workH - 1, Math.ceil(yBot));
    const spanY = Math.max(1, yb - ya);
    const dxOff = Math.max(3, Math.round(workW * 0.005));

    const vScore = new Float32Array(workW);
    let maxV = 0;
    for (let x = dxOff; x < workW - dxOff; x++) {
      let hits = 0;
      for (let y = ya; y <= yb; y++) {
        const idx = y * workW + x;
        const bg = (gray[idx - dxOff] + gray[idx + dxOff]) * 0.5;
        if (bg - gray[idx] > 14) hits++;
      }
      const s = hits / spanY;
      vScore[x] = s;
      if (s > maxV) maxV = s;
    }

    const vThresh = Math.max(0.22, maxV * 0.42);
    let xOuterLeft = Math.floor(workW * 0.08);
    let xOuterRight = Math.floor(workW * 0.92);

    for (let x = Math.floor(workW * 0.02); x < Math.floor(workW * 0.45); x++) {
      if (vScore[x] >= vThresh) {
        xOuterLeft = x;
        break;
      }
    }
    for (let x = Math.floor(workW * 0.98); x > Math.floor(workW * 0.55); x--) {
      if (vScore[x] >= vThresh) {
        xOuterRight = x;
        break;
      }
    }

    // Snap left edge of Column 1 (after the "Nomor/Jawaban" label column ~13.2% from outer left)
    const tableW = Math.max(40, xOuterRight - xOuterLeft);
    const estCol1Left = Math.round(xOuterLeft + tableW * 0.132);
    const searchRad = Math.round(tableW * 0.045);
    let bestCol1X = estCol1Left;
    let bestCol1Score = -1;
    for (let x = Math.max(xOuterLeft + 5, estCol1Left - searchRad); x <= Math.min(xOuterRight - 20, estCol1Left + searchRad); x++) {
      if (vScore[x] > bestCol1Score) {
        bestCol1Score = vScore[x];
        bestCol1X = x;
      }
    }

    // Estimate slight tilt by refining yTop/yBot on left third vs right third of the table
    const refineY = (yEst, xA, xB) => {
      const r = Math.max(4, Math.round(rowH * 0.45));
      let bestY = yEst;
      let bestS = -1;
      for (let y = Math.max(dyOff, Math.floor(yEst - r)); y <= Math.min(workH - dyOff - 1, Math.ceil(yEst + r)); y++) {
        let hits = 0;
        const rowOff = y * workW;
        const upOff = (y - dyOff) * workW;
        const dnOff = (y + dyOff) * workW;
        for (let x = xA; x < xB; x++) {
          const bg = (gray[upOff + x] + gray[dnOff + x]) * 0.5;
          if (bg - gray[rowOff + x] > 14) hits++;
        }
        if (hits > bestS) {
          bestS = hits;
          bestY = y;
        }
      }
      return bestY;
    };

    const thirdW = Math.floor((xOuterRight - bestCol1X) / 3);
    const yTL = refineY(yTop, bestCol1X, bestCol1X + thirdW);
    const yTR = refineY(yTop, xOuterRight - thirdW, xOuterRight);
    const yBL = refineY(yBot, bestCol1X, bestCol1X + thirdW);
    const yBR = refineY(yBot, xOuterRight - thirdW, xOuterRight);

    return [
      { x: bestCol1X / workW, y: yTL / workH },
      { x: xOuterRight / workW, y: yTR / workH },
      { x: xOuterRight / workW, y: yBR / workH },
      { x: bestCol1X / workW, y: yBL / workH },
    ];
  };

  return {
    table1: buildTableQuad(t1Cluster),
    table2: buildTableQuad(t2Cluster),
  };
}
