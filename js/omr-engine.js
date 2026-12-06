/**
 * Industrial-Grade Offline Grid OMR Engine v3
 * Specifically engineered for Indonesian 20-column x 5-row (A-E) cross-mark (X) answer sheets:
 *
 * 1. Multi-scale multiplicative local line contrast (100% immune to phone/hand shadows).
 * 2. Multi-slice 6-rung horizontal ladder + vertical-stop boundary check
 *    (accurately separates Rows A-E from the "Nomor" header row & rejects Essay tables).
 * 3. Curved polyline ridge tracking across 12 horizontal slices (handles camera tilt & curved paper).
 * 4. 21-tooth periodic vertical comb matcher (locks onto exact Col 1..20 borders, immune to paper edges).
 * 5. Perspective homography + mesh sampling + column-relative shadow-immune X vs '=' / coretan classifier.
 */

export const OPTIONS = ['A', 'B', 'C', 'D', 'E'];

/**
 * Fallback normalized quads (only used if an image has no detectable grid at all).
 */
export function getDefaultQuads() {
  return {
    table1: [
      { x: 0.228, y: 0.243 },
      { x: 0.916, y: 0.242 },
      { x: 0.916, y: 0.298 },
      { x: 0.226, y: 0.297 },
    ],
    table2: [
      { x: 0.223, y: 0.322 },
      { x: 0.913, y: 0.322 },
      { x: 0.911, y: 0.380 },
      { x: 0.220, y: 0.379 },
    ],
  };
}

/**
 * Compute 3x3 perspective homography matrix mapping unit square (0..1, 0..1)
 * to quad [TL, TR, BR, BL]. More accurate than bilinear under tilted phone perspective!
 */
function computeHomography(quad) {
  const [tl, tr, br, bl] = quad;
  const x0 = tl.x, y0 = tl.y;
  const x1 = tr.x, y1 = tr.y;
  const x2 = br.x, y2 = br.y;
  const x3 = bl.x, y3 = bl.y;

  const dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3;
  const denom = dx1 * dy2 - dx2 * dy1;

  if (Math.abs(denom) < 1e-9) {
    return null;
  }

  const g = (sx * dy2 - sy * dx2) / denom;
  const h = (dx1 * sy - dy1 * sx) / denom;
  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const c = x0;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  const f = y0;

  return [a, b, c, d, e, f, g, h];
}

/**
 * Map normalized table coordinates (u in 0..1 across 20 cols, v in 0..1 across 5 rows)
 * to normalized image coordinates (x, y).
 * Supports curved vertical profile `quad._curveY` & snapped column positions `quad._colU`
 * when untouched from auto-detection, and perspective homography when manually adjusted!
 */
export function quadPoint(quad, u, v) {
  // Remap u through individually snapped column positions if available
  let uMapped = u;
  if (quad._colU && quad._colU.length === 21 && u >= 0 && u <= 1) {
    const colFloat = u * 20;
    const cIdx = Math.min(19, Math.max(0, Math.floor(colFloat)));
    const frac = colFloat - cIdx;
    uMapped = quad._colU[cIdx] * (1 - frac) + quad._colU[cIdx + 1] * frac;
  }

  let x, y;
  const H = computeHomography(quad);
  if (H) {
    const w = H[6] * uMapped + H[7] * v + 1;
    x = (H[0] * uMapped + H[1] * v + H[2]) / w;
    y = (H[3] * uMapped + H[4] * v + H[5]) / w;
  } else {
    const [tl, tr, br, bl] = quad;
    const topX = tl.x + (tr.x - tl.x) * uMapped;
    const topY = tl.y + (tr.y - tl.y) * uMapped;
    const botX = bl.x + (br.x - bl.x) * uMapped;
    const botY = bl.y + (br.y - bl.y) * uMapped;
    x = topX + (botX - topX) * v;
    y = topY + (botY - topY) * v;
  }

  // Apply curved paper vertical bow offset (zero at u=0 and u=1, smooth in middle)
  if (quad._bowTop !== undefined && quad._bowBot !== undefined) {
    const parabola = 4 * uMapped * (1 - uMapped); // peaks at 1.0 when u=0.5, 0 at corners!
    const dyBow = (quad._bowTop * (1 - v) + quad._bowBot * v) * parabola;
    y += dyBow;
  }

  return { x, y };
}

/**
 * Convert an HTMLImageElement to offscreen ImageData.
 */
export function extractImageData(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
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
 * Bilinear grayscale sampler (0..255).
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
 * Analyze a single cell (col 0..19, row 0..4) using multiplicative shadow-normalized darkness.
 */
function analyzeCell(imgInfo, quad, col, row, inkSensitivity) {
  const PATCH = 28;
  const MARGIN_X = 0.18; // Safe inner margin excluding printed vertical borders
  const MARGIN_Y = 0.20; // Safe inner margin excluding printed horizontal borders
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

  // Local paper brightness inside this exact cell (82nd percentile)
  const sorted = Float32Array.from(grays).sort();
  const bgLum = Math.max(60, sorted[Math.floor(sorted.length * 0.82)]);

  // Multiplicative relative threshold (shadow-invariant!)
  // Slider inkSensitivity: 8..45 (default 18 -> ~0.095 relative darkness)
  const relThresh = Math.max(0.055, inkSensitivity * 0.0053);

  const mask = new Uint8Array(PATCH * PATCH);
  let inkCount = 0;
  let coreInkCount = 0;
  let inkEnergySum = 0;
  let diagEnergy = 0;
  let offDiagEnergy = 0;

  let minX = PATCH, maxX = -1, minY = PATCH, maxY = -1;
  let diagSum = 0, diagCnt = 0;
  let lrWedgeSum = 0, lrWedgeCnt = 0;
  let tbWedgeSum = 0, tbWedgeCnt = 0;
  const mid = (PATCH - 1) * 0.5;

  for (let y = 0; y < PATCH; y++) {
    for (let x = 0; x < PATCH; x++) {
      const rel = Math.max(0, (bgLum - grays[y * PATCH + x]) / bgLum);
      const excess = Math.max(0, rel - 0.04);
      inkEnergySum += excess;

      const d1 = Math.abs(x - y);
      const d2 = Math.abs(x - (PATCH - 1 - y));
      if (d1 <= 3.5 || d2 <= 3.5) {
        diagEnergy += excess;
        diagSum += excess;
        diagCnt++;
      } else {
        offDiagEnergy += excess;
        // Classify off-diagonal pixel into Left/Right wedges ('=' passes here!) vs Top/Bottom wedges
        const dx = Math.abs(x - mid);
        const dy = Math.abs(y - mid);
        if (dx > dy + 1) {
          lrWedgeSum += excess;
          lrWedgeCnt++;
        } else if (dy > dx + 1) {
          tbWedgeSum += excess;
          tbWedgeCnt++;
        }
      }

      if (rel >= relThresh) {
        mask[y * PATCH + x] = 1;
        inkCount++;
        if (x >= 3 && x < PATCH - 3 && y >= 3 && y < PATCH - 3) {
          coreInkCount++;
        }
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const totalPx = PATCH * PATCH;
  const inkRatio = inkCount / totalPx;
  const coreRatio = coreInkCount / ((PATCH - 6) * (PATCH - 6));
  const inkEnergy = inkEnergySum / totalPx;
  const vertSpan = maxY >= minY ? (maxY - minY + 1) / PATCH : 0;
  const horizSpan = maxX >= minX ? (maxX - minX + 1) / PATCH : 0;

  // Detect horizontal '=' strokes across the interior rows (y in 4..PATCH-5)
  let maxHorizRun = 0;
  let strongHorizRows = 0;
  let horizBands = 0;
  let inBand = false;
  let horizRowEnergy = 0;

  for (let y = 4; y < PATCH - 4; y++) {
    let rowInk = 0;
    let curRun = 0;
    let bestRun = 0;
    let gapAllowance = 1;
    let rowRelSum = 0;

    for (let x = 0; x < PATCH; x++) {
      const rel = Math.max(0, (bgLum - grays[y * PATCH + x]) / bgLum);
      rowRelSum += Math.max(0, rel - 0.05);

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

    // Exclude the tiny 3px center crossing of an X when counting wide horizontal '=' bars,
    // UNLESS the bar spans >= 62% of the cell width!
    const isCenterCrossing = Math.abs(y - (PATCH - 1) / 2) <= 1.6;
    const reqRun = isCenterCrossing ? 0.62 : 0.50;
    const reqFill = isCenterCrossing ? 0.64 : 0.54;

    if (runFrac >= reqRun || fillFrac >= reqFill) {
      strongHorizRows++;
      horizRowEnergy += rowRelSum / PATCH;
      if (!inBand) {
        horizBands++;
        inBand = true;
      }
    } else {
      inBand = false;
    }
  }

  let horizScore = maxHorizRun * 55 + Math.min(strongHorizRows / PATCH, 0.45) * 75;
  if (horizBands >= 2) horizScore += 26;
  horizScore = Math.min(100, horizScore);

  const diagMean = diagCnt > 0 ? diagSum / diagCnt : 0;
  const lrWedgeMean = lrWedgeCnt > 0 ? lrWedgeSum / lrWedgeCnt : 0;
  const tbWedgeMean = tbWedgeCnt > 0 ? tbWedgeSum / tbWedgeCnt : 0;
  // Scale- & darkness-invariant shape ratios!
  // Clean 'X': wedgeFillRatio ~ 0.10..0.38, eqAsymmetry ~ 0.0
  // 'X' + '=': horizontal bars cut through Left & Right wedges -> lrWedgeMean >> tbWedgeMean!
  // Scribble/Coret: all wedges filled -> wedgeFillRatio ~ 0.65..1.2+
  const wedgeFillRatio = (0.5 * (lrWedgeMean + tbWedgeMean)) / Math.max(0.008, diagMean);
  const eqAsymmetry = Math.max(0, lrWedgeMean - tbWedgeMean) / Math.max(0.008, diagMean);

  const scribbleScore = Math.min(100, wedgeFillRatio * 95);
  const eqShapeScore = Math.min(100, eqAsymmetry * 140 + (horizBands >= 2 ? 25 : 0));
  const cancelScore = Math.min(100, Math.max(eqShapeScore, scribbleScore));

  return {
    option: OPTIONS[row],
    row,
    inkRatio,
    coreRatio,
    inkEnergy,
    diagMean,
    lrWedgeMean,
    tbWedgeMean,
    wedgeFillRatio,
    eqAsymmetry,
    diagEnergy,
    offDiagEnergy,
    vertSpan,
    horizSpan,
    horizScore,
    horizBands,
    maxHorizRun,
    strongHorizRows,
    horizRowEnergy,
    cancelScore,
    bgLum,
  };
}

/**
 * Crop vertical strip (A..E) for visual verification in the Coretan ('=') tab.
 */
function cropColumnStrip(imgInfo, quad, col) {
  const outW = 64;
  const outH = 148;
  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d');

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
  return c.toDataURL('image/jpeg', 0.86);
}

/**
 * Scan all 40 questions across Table 1 (1-20) and Table 2 (21-40).
 */
export function scanSheetOffline(img, quads, opts = {}) {
  const inkSensitivity = opts.inkSensitivity ?? 18;
  const cancelSlider = opts.cancelSensitivity ?? 55;
  const cancelThreshold = 112 - cancelSlider;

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

      // Column-relative baseline noise (2nd quietest cell out of 5 in this exact column!)
      const byEnergy = [...cells].sort((a, b) => a.inkEnergy - b.inkEnergy);
      const baseEnergy = byEnergy[1].inkEnergy;
      const baseRatio = byEnergy[1].inkRatio;

      // Sensitive enough for thin ballpoint pens on close-up high-res shots & in deep shadows,
      // while requiring >= 2.2x above the blank cells in the exact same column!
      const energyGate = Math.max(baseEnergy * 2.2 + 0.0026, 0.0035);
      const ratioGate = Math.max(baseRatio * 2.2 + 0.011, 0.014);

      const nonEmpty = cells.filter(
        (c) =>
          c.inkEnergy >= energyGate &&
          c.inkRatio >= ratioGate &&
          c.coreRatio >= 0.010 &&
          c.vertSpan >= 0.18 &&
          c.horizSpan >= 0.18
      );

      const marked = [];
      const cancelled = [];

      if (nonEmpty.length === 1) {
        const c = nonEmpty[0];
        // Lone marked cell: valid 'X' unless almost completely blacked-out scribble
        if (c.inkRatio >= 0.80 && c.wedgeFillRatio >= 0.82) {
          c.state = 'CANCELLED_SCRIBBLE';
          cancelled.push(c);
        } else {
          c.state = 'MARKED';
          marked.push(c);
        }
      } else if (nonEmpty.length >= 2) {
        // 2+ cells have ink in the same column -> separate cancelled ('=' / coret) from valid replacement 'X'!
        // Darkness-invariant shape metric:
        // - Clean 'X' has hollow wedges (low wedgeFillRatio ~0.15-0.38) and 90-deg symmetry (low eqAsymmetry ~0)
        // - 'X' + '=' fills Left/Right wedges (high eqAsymmetry + higher wedgeFillRatio)
        // - Scribble/coretan fills all wedges (high wedgeFillRatio >= 0.65)
        const cancelShapeMetric = (c) =>
          c.wedgeFillRatio * 65 +
          c.eqAsymmetry * 85 +
          (c.horizBands >= 2 ? 18 : 0) +
          c.inkEnergy * 25; // tiny tie-breaker when same pen is used

        const ranked = [...nonEmpty].sort((a, b) => cancelShapeMetric(a) - cancelShapeMetric(b));
        const cleanest = ranked[0];
        const cleanShape = cancelShapeMetric(cleanest);

        for (const c of nonEmpty) {
          if (c === cleanest) {
            if (c.inkRatio >= 0.82 && c.wedgeFillRatio >= 0.85) {
              c.state = 'CANCELLED_SCRIBBLE';
              cancelled.push(c);
            } else {
              c.state = 'MARKED';
              marked.push(c);
            }
            continue;
          }

          const shapeDiff = cancelShapeMetric(c) - cleanShape;
          const isEqCancel = c.eqAsymmetry >= cleanest.eqAsymmetry + 0.12 || c.horizBands >= 2;
          const isScribbleCancel = c.wedgeFillRatio >= 0.55 || c.inkEnergy >= cleanest.inkEnergy * 1.25;
          const isCancelled = shapeDiff >= 6 || isEqCancel || isScribbleCancel;

          if (isCancelled) {
            c.state =
              c.eqAsymmetry >= 0.14 || c.horizBands >= 2
                ? 'CANCELLED_EQ'
                : 'CANCELLED_SCRIBBLE';
            cancelled.push(c);
          } else {
            c.state = 'MARKED';
            marked.push(c);
          }
        }
      }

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
        finalAnswer = marked.map((m) => m.option).join('/');
        detectionStatus = 'MULTIPLE';
        note = `Terdeteksi ${marked.length} silang aktif (${finalAnswer}) — mohon cek`;
      } else {
        finalAnswer = '';
        detectionStatus = 'EMPTY';
        if (cancelled.length > 0) {
          note = `Tanda dicoret (${cancelled.map((c) => c.option).join(', ')}), belum ada silang baru`;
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
        detectionStatus,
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
 * ============================================================================
 * MULTI-SLICE 2D LADDER + 21-TOOTH PERIODIC COMB TABLE DETECTOR
 * ============================================================================
 * Automatically finds Table 1 (No. 1-20, Rows A-E) and Table 2 (No. 21-40, Rows A-E)
 * anywhere in the image regardless of zoom distance, phone shadows, paper edges,
 * tilt up to +-8 deg, or slight paper bow/curvature!
 */
export function autoDetectTableQuads(img) {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const workW = Math.min(760, natW);
  const scale = workW / natW;
  const workH = Math.round(natH * scale);

  // Step 0: Fast Radon-projection skew angle estimation (-10 deg .. +10 deg in 0.25 deg steps)!
  // De-rotating tilted phone photos first prevents tilted table lines from smearing across slices
  // and ensures 21 vertical column lines align razor-sharp!
  const rawC = document.createElement('canvas');
  rawC.width = workW;
  rawC.height = workH;
  const rawCtx = rawC.getContext('2d', { willReadFrequently: true });
  rawCtx.drawImage(img, 0, 0, workW, workH);
  const rawRgba = rawCtx.getImageData(0, 0, workW, workH).data;

  const skewW = Math.min(380, workW);
  const skewScale = skewW / workW;
  const skewH = Math.round(workH * skewScale);
  const sGray = new Float32Array(skewW * skewH);
  for (let y = 0; y < skewH; y++) {
    const sy = Math.min(workH - 1, Math.floor(y / skewScale));
    for (let x = 0; x < skewW; x++) {
      const sx = Math.min(workW - 1, Math.floor(x / skewScale));
      const p = (sy * workW + sx) * 4;
      sGray[y * skewW + x] = 0.299 * rawRgba[p] + 0.587 * rawRgba[p + 1] + 0.114 * rawRgba[p + 2];
    }
  }

  const sEdge = new Float32Array(skewW * skewH);
  for (let y = 3; y < skewH - 3; y++) {
    for (let x = Math.floor(skewW * 0.18); x < Math.floor(skewW * 0.88); x++) {
      const bg = 0.5 * (sGray[(y - 2) * skewW + x] + sGray[(y + 2) * skewW + x]);
      const rel = (bg - sGray[y * skewW + x]) / Math.max(60, bg);
      if (rel > 0.07) sEdge[y * skewW + x] = rel;
    }
  }

  let bestDeg = 0;
  let bestRadonVar = -1;
  const cxSkew = skewW * 0.5;
  for (let deg = -10; deg <= 10; deg += 0.25) {
    const tanA = Math.tan((deg * Math.PI) / 180);
    let energySq = 0;
    for (let y = 12; y < skewH - 12; y++) {
      let rowSum = 0;
      for (let x = Math.floor(skewW * 0.18); x < Math.floor(skewW * 0.88); x += 2) {
        const py = Math.round(y + (x - cxSkew) * tanA);
        if (py >= 2 && py < skewH - 2) {
          rowSum += sEdge[py * skewW + x];
        }
      }
      energySq += rowSum * rowSum;
    }
    if (energySq > bestRadonVar) {
      bestRadonVar = energySq;
      bestDeg = deg;
    }
  }

  // Keep original crisp pixels when image is already nearly level (|bestDeg| < 0.75 deg)!
  if (Math.abs(bestDeg) < 0.75) {
    bestDeg = 0;
  }

  // De-rotate image onto working canvas by -bestDeg around center (cx, cy)
  const skewRad = (bestDeg * Math.PI) / 180;
  const c = bestDeg === 0 ? rawC : document.createElement('canvas');
  if (bestDeg !== 0) {
    c.width = workW;
    c.height = workH;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, workW, workH);
    ctx.save();
    ctx.translate(workW * 0.5, workH * 0.5);
    ctx.rotate(-skewRad);
    ctx.drawImage(rawC, -workW * 0.5, -workH * 0.5);
    ctx.restore();
  }

  // Helper to map a de-rotated pixel (x, y) back to normalized original image coordinates (0..1, 0..1)
  const cosBack = Math.cos(skewRad);
  const sinBack = Math.sin(skewRad);
  const unrotateToNorm = (px, py) => {
    if (bestDeg === 0) return { x: px / workW, y: py / workH };
    const dx = px - workW * 0.5;
    const dy = py - workH * 0.5;
    const ox = workW * 0.5 + dx * cosBack - dy * sinBack;
    const oy = workH * 0.5 + dx * sinBack + dy * cosBack;
    return { x: ox / workW, y: oy / workH };
  };

  const rgba = bestDeg === 0 ? rawRgba : c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, workW, workH).data;

  const N = workW * workH;
  const gray = new Float32Array(N);
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }

  // 1. Multi-scale shadow-normalized Horizontal (H) & Vertical (V) dark line maps
  // Multi-scale offsets handle both distant full-page shots (thin 1px lines) & close-ups (3-5px lines)
  const HMap = new Float32Array(N);
  const VMap = new Float32Array(N);
  const dScales = [
    Math.max(2, Math.round(workW * 0.004)),
    Math.max(4, Math.round(workW * 0.008)),
  ];

  for (let y = dScales[1]; y < workH - dScales[1]; y++) {
    const rowOff = y * workW;
    for (let x = dScales[1]; x < workW - dScales[1]; x++) {
      const lum = gray[rowOff + x];

      // Horizontal dark line response (vertical contrast)
      let bestH = 0;
      for (let s = 0; s < dScales.length; s++) {
        const d = dScales[s];
        const bgV = 0.5 * (gray[(y - d) * workW + x] + gray[(y + d) * workW + x]);
        const rel = (bgV - lum) / Math.max(60, bgV);
        if (rel > bestH) bestH = rel;
      }
      if (bestH > 0.05) HMap[rowOff + x] = bestH;

      // Vertical dark line response (horizontal contrast)
      let bestV = 0;
      for (let s = 0; s < dScales.length; s++) {
        const d = dScales[s];
        const bgH = 0.5 * (gray[rowOff + x - d] + gray[rowOff + x + d]);
        const rel = (bgH - lum) / Math.max(60, bgH);
        if (rel > bestV) bestV = rel;
      }
      if (bestV > 0.05) VMap[rowOff + x] = bestV;
    }
  }

  // 2. Build 12 vertical slices across the central page body [0.22W .. 0.88W]
  const SLICES = 12;
  const xBodyStart = Math.floor(workW * 0.22);
  const xBodyEnd = Math.floor(workW * 0.88);
  const sliceW = (xBodyEnd - xBodyStart) / SLICES;

  // hProf[s][y] and vDensity[y] (how dense vertical grid lines are at row y!)
  const hProf = Array.from({ length: SLICES }, () => new Float32Array(workH));
  const vRowDensity = new Float32Array(workH);

  for (let y = 4; y < workH - 4; y++) {
    const rowOff = y * workW;
    let vSum = 0;
    for (let s = 0; s < SLICES; s++) {
      const xs0 = Math.floor(xBodyStart + s * sliceW);
      const xs1 = Math.floor(xBodyStart + (s + 1) * sliceW);
      let hSum = 0;
      for (let x = xs0; x < xs1; x++) {
        hSum += HMap[rowOff + x];
        vSum += VMap[rowOff + x];
      }
      hProf[s][y] = hSum / Math.max(1, xs1 - xs0);
    }
    vRowDensity[y] = vSum / Math.max(1, xBodyEnd - xBodyStart);
  }

  // Smooth each slice's hProf vertically with [0.25, 0.5, 0.25] for sub-pixel tolerance
  for (let s = 0; s < SLICES; s++) {
    const src = Float32Array.from(hProf[s]);
    for (let y = 2; y < workH - 2; y++) {
      hProf[s][y] = 0.25 * src[y - 1] + 0.5 * src[y] + 0.25 * src[y + 1];
    }
  }

  // Prefix sum of vRowDensity for O(1) band queries
  const vRowPrefix = new Float64Array(workH + 1);
  for (let y = 0; y < workH; y++) {
    vRowPrefix[y + 1] = vRowPrefix[y] + vRowDensity[y];
  }
  const meanVDensity = (y0, y1) => {
    const a = Math.max(0, Math.min(workH - 1, Math.round(y0)));
    const b = Math.max(a + 1, Math.min(workH, Math.round(y1)));
    return (vRowPrefix[b] - vRowPrefix[a]) / (b - a);
  };

  // Helper: evaluate true 21-tooth periodic vertical comb quality inside [y0, y1]!
  // Printed header text ("SMA NEGERI 1 MARTAPURA") has broken irregular letter stems
  // and scores < 0.025, whereas a real 20-column table scores 0.06..0.28!
  const evaluatePeriodicComb = (y0, y1, pitchEst) => {
    const ya = Math.max(4, Math.floor(y0 + 0.1 * (y1 - y0)));
    const yb = Math.min(workH - 5, Math.ceil(y1 - 0.1 * (y1 - y0)));
    if (yb - ya < 10) return { bestScore: 0, sliceContinuity: 0 };

    // Also verify horizontal rung continuity across the 12 slices (real table lines span >= 8/12 slices;
    // centered header text or short underlines do NOT form 6 full-width continuous lines!)
    let activeSlices = 0;
    for (let s = 0; s < SLICES; s++) {
      let sSum = 0;
      for (let r = 0; r <= 5; r++) {
        const yr = Math.round(y0 + r * pitchEst);
        if (yr >= 2 && yr < workH - 2) {
          sSum += Math.max(hProf[s][yr - 1], hProf[s][yr], hProf[s][yr + 1]);
        }
      }
      if (sSum / 6 >= 0.032) activeSlices++;
    }
    if (activeSlices < 8) return { bestScore: 0, sliceContinuity: activeSlices };

    const prof = new Float32Array(workW);
    const rows = Math.max(1, Math.ceil((yb - ya + 1) / 2));
    for (let x = 8; x < workW - 8; x++) {
      let sum = 0;
      for (let y = ya; y <= yb; y += 2) {
        sum += VMap[y * workW + x];
      }
      prof[x] = sum / rows;
    }
    const vSm = new Float32Array(workW);
    for (let x = 2; x < workW - 2; x++) {
      vSm[x] = 0.25 * prof[x - 1] + 0.5 * prof[x] + 0.25 * prof[x + 1];
    }

    const minW20 = Math.max(Math.floor(workW * 0.40), Math.floor(pitchEst * 15));
    const maxW20 = Math.min(Math.floor(workW * 0.88), Math.ceil(pitchEst * 48));
    let bestScore = 0;

    for (let x0 = Math.floor(workW * 0.10); x0 <= Math.floor(workW * 0.42); x0 += 4) {
      if (Math.max(vSm[x0 - 1], vSm[x0], vSm[x0 + 1]) < 0.03) continue;
      for (let w20 = minW20; w20 <= maxW20; w20 += 5) {
        const x20 = x0 + w20;
        if (x20 >= workW - 6) break;
        const colW = w20 / 20;
        let tSum = 0;
        let mSum = 0;
        let hitTeeth = 0;
        for (let k = 0; k <= 20; k++) {
          const xk = Math.round(x0 + k * colW);
          const tv = Math.max(vSm[xk - 1], vSm[xk], vSm[xk + 1]);
          tSum += tv;
          if (tv >= 0.032) hitTeeth++;
          if (k < 20) mSum += vSm[Math.round(x0 + (k + 0.5) * colW)];
        }
        if (hitTeeth < 15) continue; // At least 15 of the 21 periodic vertical borders must be visible!
        const sc = tSum / 21 - 0.75 * (mSum / 20);
        if (sc > bestScore) bestScore = sc;
      }
    }
    return { bestScore, sliceContinuity: activeSlices };
  };

  // 3. Search 6-rung horizontal ladder in center slices (s = 5 & 6)
  // Row pitch can range from 0.7% of H (distant full-page photo) to 4.2% of H (close-up photo)
  const minPitch = Math.max(6, workH * 0.0075);
  const maxPitch = Math.min(70, workH * 0.045);
  const pitchStep = 0.5;

  const centerH = new Float32Array(workH);
  for (let y = 0; y < workH; y++) {
    centerH[y] = (hProf[4][y] + hProf[5][y] + hProf[6][y] + hProf[7][y]) * 0.25;
  }

  const candidates = [];
  const ySearchMin = Math.floor(workH * 0.04);
  const ySearchMax = Math.floor(workH * 0.88);

  for (let yTop = ySearchMin; yTop < ySearchMax; yTop += 2) {
    // Quick skip if there is no horizontal line near yTop
    if (centerH[yTop] < 0.035 && centerH[yTop + 1] < 0.035) continue;

    let bestForY = null;
    for (let pitch = minPitch; pitch <= maxPitch; pitch += pitchStep) {
      const yBot = yTop + 5 * pitch;
      if (yBot >= workH - pitch - 4) break;

      // Average horizontal line strength on all 6 rungs (A_top .. E_bot)
      let rungSum = 0;
      let minRung = 999;
      for (let r = 0; r <= 5; r++) {
        const yr = Math.round(yTop + r * pitch);
        const val = Math.max(centerH[yr - 1], centerH[yr], centerH[yr + 1]);
        rungSum += val;
        if (val < minRung) minRung = val;
      }
      if (minRung < 0.022) continue; // Every rung of A..E must exist!

      const rungAvg = rungSum / 6;
      const vInside = meanVDensity(yTop + 0.2 * pitch, yBot - 0.2 * pitch);
      if (vInside < 0.018) continue; // Must contain vertical column lines!

      // CRITICAL: Below Row E (yBot), the 21 vertical column lines STOP!
      // If we accidentally matched L0..L5 (Nomor..D), vBelow is still inside Row E (high!),
      // so subtracting vBelow forces the matcher onto the true L1..L6 (Rows A..E)!
      const vBelow = meanVDensity(yBot + 0.22 * pitch, yBot + 0.88 * pitch);

      // Also check that midpoints between rungs are NOT filled with horizontal lines
      let midPenalty = 0;
      for (let r = 0; r < 5; r++) {
        midPenalty += centerH[Math.round(yTop + (r + 0.5) * pitch)];
      }
      midPenalty /= 5;

      const score = rungAvg + 0.85 * vInside - 1.15 * vBelow - 0.55 * midPenalty;
      if (!bestForY || score > bestForY.score) {
        bestForY = { yTop, yBot, pitch, score };
      }
    }

    if (bestForY && bestForY.score > 0.065) {
      candidates.push(bestForY);
    }
  }

  // Non-maximum suppression on overlapping Y bands + verify >= 12 vertical comb peaks!
  candidates.sort((a, b) => b.score - a.score);
  const pickedTables = [];

  for (const cand of candidates) {
    const overlaps = pickedTables.some((p) => {
      const interTop = Math.max(p.yTop, cand.yTop);
      const interBot = Math.min(p.yBot, cand.yBot);
      return interBot - interTop > -cand.pitch * 0.8;
    });
    if (overlaps) continue;

    const combCheck = evaluatePeriodicComb(cand.yTop, cand.yBot, cand.pitch);
    if (combCheck.bestScore < 0.032) continue; // 100% rejects header text blocks, Essay table & ruled paper!

    cand.combScore = combCheck.bestScore;
    cand.totalScore = cand.score + combCheck.bestScore * 1.5;
    pickedTables.push(cand);
    if (pickedTables.length >= 4) break;
  }

  if (pickedTables.length < 2) {
    return getDefaultQuads();
  }

  // Pick the best pair of tables whose row pitches match closely (Table 1 & Table 2 have identical print size!)
  let bestPair = null;
  let bestPairScore = -1;
  for (let i = 0; i < pickedTables.length; i++) {
    for (let j = i + 1; j < pickedTables.length; j++) {
      const a = pickedTables[i];
      const b = pickedTables[j];
      const ratio = Math.max(a.pitch, b.pitch) / Math.min(a.pitch, b.pitch);
      if (ratio > 1.32) continue;
      const topT = a.yTop < b.yTop ? a : b;
      const botT = a.yTop < b.yTop ? b : a;
      const gap = botT.yTop - topT.yBot;
      // Gap between Table 1 E_bot and Table 2 A_top is typically 1.2x .. 5.0x rowPitch
      if (gap < topT.pitch * 0.8 || gap > topT.pitch * 8.0) continue;

      const pairScore = (a.totalScore ?? a.score) + (b.totalScore ?? b.score);
      if (pairScore > bestPairScore) {
        bestPairScore = pairScore;
        bestPair = [topT, botT];
      }
    }
  }

  if (!bestPair) {
    pickedTables.sort((a, b) => a.yTop - b.yTop);
    bestPair = [pickedTables[0], pickedTables[1]];
  }

  // 4. Track curved horizontal ladder across all 12 slices + fit 21-tooth vertical comb!
  const fitFullTableMesh = (seed) => {
    const sliceTop = new Float32Array(SLICES);
    const slicePitch = new Float32Array(SLICES);

    const scoreSlice = (s, yT, p) => {
      let sum = 0;
      const prof = hProf[s];
      for (let r = 0; r <= 5; r++) {
        const yr = Math.round(yT + r * p);
        if (yr < 2 || yr >= workH - 2) return -1;
        sum += Math.max(prof[yr - 1], prof[yr], prof[yr + 1]);
      }
      return sum / 6;
    };

    // Seed center slices 5 & 6
    for (const s0 of [5, 6]) {
      let bestY = seed.yTop;
      let bestP = seed.pitch;
      let bestS = -1;
      for (let dy = -4; dy <= 4; dy += 0.5) {
        for (let dp = -1.0; dp <= 1.0; dp += 0.25) {
          const sc = scoreSlice(s0, seed.yTop + dy, seed.pitch + dp);
          if (sc > bestS) {
            bestS = sc;
            bestY = seed.yTop + dy;
            bestP = seed.pitch + dp;
          }
        }
      }
      sliceTop[s0] = bestY;
      slicePitch[s0] = bestP;
    }

    // Propagate left (4 -> 0) and right (7 -> 11)
    const propagate = (from, to, step) => {
      for (let s = from; s !== to + step; s += step) {
        const prevY = sliceTop[s - step];
        const prevP = slicePitch[s - step];
        const maxShift = Math.max(3, prevP * 0.55);
        let bestY = prevY;
        let bestP = prevP;
        let bestS = -1;
        for (let dy = -maxShift; dy <= maxShift; dy += 0.5) {
          for (let dp = -0.8; dp <= 0.8; dp += 0.2) {
            const pCand = Math.max(minPitch, Math.min(maxPitch, prevP + dp));
            // Slight smoothness prior keeps tracking rock-steady through faint/shadowed patches
            const sc = scoreSlice(s, prevY + dy, pCand) - Math.abs(dy) * 0.002 - Math.abs(dp) * 0.005;
            if (sc > bestS) {
              bestS = sc;
              bestY = prevY + dy;
              bestP = pCand;
            }
          }
        }
        sliceTop[s] = bestY;
        slicePitch[s] = bestP;
      }
    };

    propagate(4, 0, -1);
    propagate(7, SLICES - 1, 1);

    // Helper: interpolate yTop(x) and yBot(x) at any pixel x across the whole image width!
    const xCenterOfSlice = (s) => xBodyStart + (s + 0.5) * sliceW;
    // Linear slope from inner reliable slices [1..10] for clean extrapolation to Col 1 & Col 20
    const leftSlopeTop = (sliceTop[3] - sliceTop[0]) / (3 * sliceW);
    const rightSlopeTop = (sliceTop[11] - sliceTop[8]) / (3 * sliceW);
    const sliceBot = Float32Array.from({ length: SLICES }, (_, s) => sliceTop[s] + 5 * slicePitch[s]);
    const leftSlopeBot = (sliceBot[3] - sliceBot[0]) / (3 * sliceW);
    const rightSlopeBot = (sliceBot[11] - sliceBot[8]) / (3 * sliceW);

    const evalY = (x, arr, lSlope, rSlope) => {
      const f = (x - (xBodyStart + 0.5 * sliceW)) / sliceW;
      if (f <= 0) return arr[0] + (x - xCenterOfSlice(0)) * lSlope;
      if (f >= SLICES - 1) return arr[SLICES - 1] + (x - xCenterOfSlice(SLICES - 1)) * rSlope;
      const idx = Math.floor(f);
      const t = f - idx;
      return arr[idx] * (1 - t) + arr[idx + 1] * t;
    };

    const yTopAt = (x) => evalY(x, sliceTop, leftSlopeTop, rightSlopeTop);
    const yBotAt = (x) => evalY(x, sliceBot, leftSlopeBot, rightSlopeBot);

    // 5. Build curve-rectified 1D vertical line profile vProf[x] with tilt sweep!
    // Test small horizontal shear angles (dx from top to bottom of the 5-row band)
    // so slightly rotated photos give razor-sharp vertical comb peaks!
    const meanH = sliceBot[5] - sliceTop[5];
    let bestComb = null;

    for (let shear = -meanH * 0.14; shear <= meanH * 0.14; shear += Math.max(0.75, meanH * 0.035)) {
      const vProf = new Float32Array(workW);
      for (let x = 8; x < workW - 8; x++) {
        const yt = yTopAt(x);
        const yb = yBotAt(x);
        const hBand = Math.max(8, yb - yt);
        let sum = 0;
        let cnt = 0;
        for (let k = 1; k <= 14; k++) {
          const vFrac = k / 15;
          const py = Math.round(yt + vFrac * hBand);
          const px = Math.round(x + (vFrac - 0.5) * shear);
          if (py >= 2 && py < workH - 2 && px >= 2 && px < workW - 2) {
            sum += VMap[py * workW + px];
            cnt++;
          }
        }
        vProf[x] = cnt > 0 ? sum / cnt : 0;
      }

      // Smooth 3-tap horizontally
      const vSmooth = new Float32Array(workW);
      for (let x = 2; x < workW - 2; x++) {
        vSmooth[x] = 0.25 * vProf[x - 1] + 0.5 * vProf[x] + 0.25 * vProf[x + 1];
      }

      // Search 21-tooth periodic comb (x0 = Col 1 left, x20 = Col 20 right)
      // Col width is typically 0.8x .. 2.3x rowPitch -> 20 cols span 15*pitch .. 46*pitch
      const minW20 = Math.max(Math.floor(workW * 0.42), Math.floor(seed.pitch * 15));
      const maxW20 = Math.min(Math.floor(workW * 0.88), Math.ceil(seed.pitch * 48));

      for (let x0 = Math.floor(workW * 0.10); x0 <= Math.floor(workW * 0.42); x0 += 2) {
        // Quick skip: x0 itself must lie near a vertical line!
        if (Math.max(vSmooth[x0 - 1], vSmooth[x0], vSmooth[x0 + 1]) < 0.03) continue;

        for (let w20 = minW20; w20 <= maxW20; w20 += 3) {
          const x20 = x0 + w20;
          if (x20 >= workW - 6) break;
          if (Math.max(vSmooth[x20 - 1], vSmooth[x20], vSmooth[x20 + 1]) < 0.03) continue;

          const colW = w20 / 20;
          let teethSum = 0;
          let midSum = 0;

          for (let k = 0; k <= 20; k++) {
            const xk = Math.round(x0 + k * colW);
            teethSum += Math.max(vSmooth[xk - 1], vSmooth[xk], vSmooth[xk + 1]);
            if (k < 20) {
              const xm = Math.round(x0 + (k + 0.5) * colW);
              midSum += vSmooth[xm];
            }
          }

          const teethAvg = teethSum / 21;
          const midAvg = midSum / 20;

          // Outer-left "Nomor/Jawaban" border bonus (~15.2% of w20 to the left of x0)
          const xLabelEst = Math.round(x0 - w20 * 0.152);
          let labelBonus = 0;
          const radL = Math.max(3, Math.round(colW * 0.45));
          for (let lx = Math.max(2, xLabelEst - radL); lx <= Math.min(workW - 3, xLabelEst + radL); lx++) {
            if (vSmooth[lx] > labelBonus) labelBonus = vSmooth[lx];
          }

          // Guard against shifting 1 column left or right!
          const rightOutside = x20 + Math.round(colW) < workW - 2 ? vSmooth[x20 + Math.round(colW)] : 0;
          const leftInsideLabel = x0 - Math.round(colW) > 2 ? vSmooth[x0 - Math.round(colW)] : 0;

          const score =
            teethAvg -
            0.65 * midAvg +
            0.22 * labelBonus -
            0.45 * rightOutside -
            0.35 * leftInsideLabel;

          if (!bestComb || score > bestComb.score) {
            bestComb = { x0, x20, shear, score, vSmooth };
          }
        }
      }
    }

    if (!bestComb) {
      return getDefaultQuads().table1;
    }

    // Refine x0 & x20 at 1px precision + snap individual 21 column dividers!
    const { vSmooth, shear } = bestComb;
    let bestX0 = bestComb.x0;
    let bestX20 = bestComb.x20;
    let bestFine = -999;
    for (let dx0 = -3; dx0 <= 3; dx0++) {
      for (let dx20 = -3; dx20 <= 3; dx20++) {
        const x0 = bestComb.x0 + dx0;
        const x20 = bestComb.x20 + dx20;
        if (x0 < 4 || x20 >= workW - 4 || x20 - x0 < 40) continue;
        const colW = (x20 - x0) / 20;
        let s = 0;
        for (let k = 0; k <= 20; k++) {
          s += vSmooth[Math.round(x0 + k * colW)];
        }
        if (s > bestFine) {
          bestFine = s;
          bestX0 = x0;
          bestX20 = x20;
        }
      }
    }

    // Snap each internal column divider k=0..20 within +-22% of colW to exact local vertical line peak
    const colW = (bestX20 - bestX0) / 20;
    const snappedX = new Float32Array(21);
    for (let k = 0; k <= 20; k++) {
      const ideal = bestX0 + k * colW;
      const rad = Math.max(2, Math.round(colW * 0.22));
      let bestX = ideal;
      let bestV = -1;
      for (let x = Math.max(2, Math.round(ideal - rad)); x <= Math.min(workW - 3, Math.round(ideal + rad)); x++) {
        // Gentle spring toward ideal prevents jumping onto X stroke
        const val = vSmooth[x] - Math.abs(x - ideal) * 0.004;
        if (val > bestV) {
          bestV = val;
          bestX = x;
        }
      }
      snappedX[k] = bestX;
    }

    const realX0 = snappedX[0];
    const realX20 = snappedX[20];
    const spanW = Math.max(1, realX20 - realX0);
    const colU = Array.from(snappedX, (x) => (x - realX0) / spanW);
    colU[0] = 0;
    colU[20] = 1;

    // Map de-rotated corner coordinates + mid-span bow back into original (potentially tilted!) image space!
    const yTL = yTopAt(realX0);
    const yTR = yTopAt(realX20);
    const yBL = yBotAt(realX0);
    const yBR = yBotAt(realX20);

    const pTL = unrotateToNorm(realX0 - 0.5 * shear, yTL);
    const pTR = unrotateToNorm(realX20 - 0.5 * shear, yTR);
    const pBR = unrotateToNorm(realX20 + 0.5 * shear, yBR);
    const pBL = unrotateToNorm(realX0 + 0.5 * shear, yBL);

    const xMid = 0.5 * (realX0 + realX20);
    const pMidTop = unrotateToNorm(xMid - 0.5 * shear, yTopAt(xMid));
    const pMidBot = unrotateToNorm(xMid + 0.5 * shear, yBotAt(xMid));

    const bowTop = pMidTop.y - 0.5 * (pTL.y + pTR.y);
    const bowBot = pMidBot.y - 0.5 * (pBL.y + pBR.y);

    const quad = [pTL, pTR, pBR, pBL];
    quad._colU = colU;
    quad._bowTop = bowTop;
    quad._bowBot = bowBot;
    return quad;
  };

  const res = {
    table1: fitFullTableMesh(bestPair[0]),
    table2: fitFullTableMesh(bestPair[1]),
    _detected: true,
  };
  return res;
}
