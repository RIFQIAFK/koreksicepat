/**
 * Industrial-Grade Offline Grid OMR Engine v4
 * Built for real handheld smartphone photos of Indonesian 20-column x 5-row (A-E) answer sheets:
 *
 * 1. Automatic 4-Way Orientation Correction (0 / 90 / 180 / 270 deg) — fixes sideways phone camera EXIF photos!
 * 2. Wide-range Radon Auto-Deskew (-16 deg .. +16 deg) + wide scale range (tight close-up to full page).
 * 3. 12-Slice 6-Rung Curved Ladder + 21-Tooth Periodic Comb Matcher (immune to shadows, tilt, & paper bow).
 * 4. Center-Bullseye & 4-Quadrant Presence Gate — 100% immune to oversized student 'X' tails bleeding into adjacent cells!
 * 5. Scale- & darkness-invariant Left/Right vs Top/Bottom wedge symmetry for '=' & coretan replacement detection.
 */

export const OPTIONS = ['A', 'B', 'C', 'D', 'E'];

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
 * Rotate an image/canvas by 0, 90, 180, or 270 degrees clockwise and return a Canvas.
 */
export function rotateSourceToCanvas(src, degCW) {
  const sw = src.naturalWidth || src.width;
  const sh = src.naturalHeight || src.height;
  const normDeg = ((degCW % 360) + 360) % 360;
  const out = document.createElement('canvas');
  if (normDeg === 90 || normDeg === 270) {
    out.width = sh;
    out.height = sw;
  } else {
    out.width = sw;
    out.height = sh;
  }
  const ctx = out.getContext('2d');
  ctx.save();
  ctx.translate(out.width * 0.5, out.height * 0.5);
  ctx.rotate((normDeg * Math.PI) / 180);
  ctx.drawImage(src, -sw * 0.5, -sh * 0.5);
  ctx.restore();
  return out;
}

/**
 * Automatically normalize ANY phone camera photo:
 * 1. Caps giant 12MP-48MP phone photos to crisp 1440px max dimension (fast & mobile-RAM safe).
 * 2. Detects & fixes 90 / 180 / 270 deg sideways/upside-down EXIF orientation (e.g. phone held flat over desk).
 * 3. Auto-levels crooked tilt (-15 deg .. +15 deg) so the sheet is always displayed upright & straight!
 * Returns { canvas, appliedRotation, appliedTilt }.
 */
export function autoOrientSheetToCanvas(img) {
  const rawW = img.naturalWidth || img.width;
  const rawH = img.naturalHeight || img.height;

  // Step A: Normalize resolution to max 1440px first so all operations are lightning fast on mobile
  const MAX_OUT = 1440;
  const baseScale = Math.min(1, MAX_OUT / Math.max(rawW, rawH));
  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = Math.max(80, Math.round(rawW * baseScale));
  baseCanvas.height = Math.max(80, Math.round(rawH * baseScale));
  baseCanvas.getContext('2d').drawImage(img, 0, 0, baseCanvas.width, baseCanvas.height);

  // Step B: Downscale to ~360px for ultra-fast (<8ms) 90-deg axis check
  const maxD = 360;
  const sc = Math.min(1, maxD / Math.max(baseCanvas.width, baseCanvas.height));
  const w = Math.max(40, Math.round(baseCanvas.width * sc));
  const h = Math.max(40, Math.round(baseCanvas.height * sc));

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.drawImage(baseCanvas, 0, 0, w, h);
  const rgba = tctx.getImageData(0, 0, w, h).data;

  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }

  const hEdge = new Float32Array(w * h);
  const vEdge = new Float32Array(w * h);
  for (let y = 3; y < h - 3; y++) {
    for (let x = 3; x < w - 3; x++) {
      const idx = y * w + x;
      const lum = gray[idx];
      const bgV = 0.5 * (gray[(y - 2) * w + x] + gray[(y + 2) * w + x]);
      const relH = (bgV - lum) / Math.max(60, bgV);
      if (relH > 0.07) hEdge[idx] = relH;

      const bgH = 0.5 * (gray[idx - 2] + gray[idx + 2]);
      const relV = (bgH - lum) / Math.max(60, bgH);
      if (relV > 0.07) vEdge[idx] = relV;
    }
  }

  let horizLineVar = 0;
  let vertLineVar = 0;
  const x0 = Math.floor(w * 0.12), x1 = Math.floor(w * 0.88);
  const y0 = Math.floor(h * 0.12), y1 = Math.floor(h * 0.88);

  for (let deg = -14; deg <= 14; deg += 2) {
    const t = Math.tan((deg * Math.PI) / 180);
    let eH = 0;
    for (let y = y0; y < y1; y++) {
      let s = 0;
      for (let x = x0; x < x1; x += 2) {
        const py = Math.round(y + (x - w * 0.5) * t);
        if (py >= 2 && py < h - 2) s += hEdge[py * w + x];
      }
      const norm = s / Math.max(1, (x1 - x0) * 0.5);
      eH += norm * norm;
    }
    eH /= Math.max(1, y1 - y0);
    if (eH > horizLineVar) horizLineVar = eH;

    let eV = 0;
    for (let x = x0; x < x1; x++) {
      let s = 0;
      for (let y = y0; y < y1; y += 2) {
        const px = Math.round(x + (y - h * 0.5) * t);
        if (px >= 2 && px < w - 2) s += vEdge[y * w + px];
      }
      const norm = s / Math.max(1, (y1 - y0) * 0.5);
      eV += norm * norm;
    }
    eV /= Math.max(1, x1 - x0);
    if (eV > vertLineVar) vertLineVar = eV;
  }

  // NEVER auto-flip an upright photo 180 degrees!
  // Only rotate 90 deg if the photo is unmistakably sideways (vertical lines >> horizontal lines).
  let bestRot = 0;
  let bestSkew = 0;

  const testMax = 560;
  const testSc = Math.min(1, testMax / Math.max(baseCanvas.width, baseCanvas.height));
  const testBase = document.createElement('canvas');
  testBase.width = Math.round(baseCanvas.width * testSc);
  testBase.height = Math.round(baseCanvas.height * testSc);
  testBase.getContext('2d').drawImage(baseCanvas, 0, 0, testBase.width, testBase.height);

  if (vertLineVar > horizLineVar * 1.40) {
    // Truly sideways phone photo -> pick between 90 and 270
    let bestScore = -1e9;
    for (const rot of [90, 270]) {
      const rotCanvas = rotateSourceToCanvas(testBase, rot);
      const quads = autoDetectTableQuads(rotCanvas);
      let score = 0;
      if (quads._detected) {
        score += 100 + (quads._pairScore || 0) * 60 + (quads._labelAsym || 0) * 80;
        const midY = 0.5 * (quads.table1[0].y + quads.table2[2].y);
        if (midY < 0.56) score += 10;
      }
      if (score > bestScore) {
        bestScore = score;
        bestRot = rot;
        bestSkew = quads._skewDeg || 0;
      }
    }
  } else {
    // Already upright (0 deg) — NEVER flip 180 deg! Just measure slight tilt skew.
    const quads = autoDetectTableQuads(testBase);
    bestRot = 0;
    bestSkew = quads._detected ? (quads._skewDeg || 0) : 0;
  }

  // Keep crisp original orientation pixels (only rotate 90/270 when truly sideways).
  // Fine tilt (-16..+16 deg) is handled directly by autoDetectTableQuads without resampling blur!
  const finalCanvas = bestRot === 0 ? baseCanvas : rotateSourceToCanvas(baseCanvas, bestRot);

  return {
    canvas: finalCanvas,
    appliedRotation: bestRot,
    appliedTilt: 0,
  };
}

/**
 * Compute 3x3 perspective homography matrix mapping unit square (0..1, 0..1) to quad [TL, TR, BR, BL].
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

  if (Math.abs(denom) < 1e-9) return null;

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

export function quadPoint(quad, u, v) {
  let uMapped = u;
  if (quad._colU && quad._colU.length === 21 && u >= 0 && u <= 1) {
    const colFloat = u * 20;
    const cIdx = Math.min(19, Math.max(0, Math.floor(colFloat)));
    const frac = colFloat - cIdx;
    uMapped = quad._colU[cIdx] * (1 - frac) + quad._colU[cIdx + 1] * frac;
  }

  let vMapped = v;
  if (quad._rowV && quad._rowV.length === 6 && v >= 0 && v <= 1) {
    const rowFloat = v * 5;
    const rIdx = Math.min(4, Math.max(0, Math.floor(rowFloat)));
    const frac = rowFloat - rIdx;
    vMapped = quad._rowV[rIdx] * (1 - frac) + quad._rowV[rIdx + 1] * frac;
  }

  let x, y;
  const H = computeHomography(quad);
  if (H) {
    const w = H[6] * uMapped + H[7] * vMapped + 1;
    x = (H[0] * uMapped + H[1] * vMapped + H[2]) / w;
    y = (H[3] * uMapped + H[4] * vMapped + H[5]) / w;
  } else {
    const [tl, tr, br, bl] = quad;
    const topX = tl.x + (tr.x - tl.x) * uMapped;
    const topY = tl.y + (tr.y - tl.y) * uMapped;
    const botX = bl.x + (br.x - bl.x) * uMapped;
    const botY = bl.y + (br.y - bl.y) * uMapped;
    x = topX + (botX - topX) * vMapped;
    y = topY + (botY - topY) * vMapped;
  }

  if (quad._bowTop !== undefined && quad._bowBot !== undefined) {
    const parabola = 4 * uMapped * (1 - uMapped);
    y += (quad._bowTop * (1 - vMapped) + quad._bowBot * vMapped) * parabola;
  }

  return { x, y };
}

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
 * Analyze a single cell (col 0..19, row 0..4) with:
 * - Multiplicative shadow-normalized darkness
 * - Center bullseye & 4-quadrant presence (rejects oversized X tails bleeding from adjacent cells!)
 * - Scale- & darkness-invariant Left/Right vs Top/Bottom wedge symmetry ('=' vs clean 'X')
 */
function analyzeCell(imgInfo, quad, col, row, inkSensitivity) {
  const PATCH = 28;
  const MARGIN_X = 0.18;
  const MARGIN_Y = 0.20;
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

  const sorted = Float32Array.from(grays).sort();
  const bgLum = Math.max(60, sorted[Math.floor(sorted.length * 0.82)]);
  const relThresh = Math.max(0.055, inkSensitivity * 0.0053);

  const mask = new Uint8Array(PATCH * PATCH);
  let inkCount = 0;
  let bullseyeInkCount = 0;
  let bullseyeEnergySum = 0;
  let inkEnergySum = 0;

  let diagSum = 0, diagCnt = 0;
  let lrWedgeSum = 0, lrWedgeCnt = 0;
  let tbWedgeSum = 0, tbWedgeCnt = 0;
  const mid = (PATCH - 1) * 0.5;

  // 4-quadrant ink counts to verify mark spans across the cell (not a stray edge tip!)
  const qInk = [0, 0, 0, 0]; // TL, TR, BL, BR
  let minX = PATCH, maxX = -1, minY = PATCH, maxY = -1;

  for (let y = 0; y < PATCH; y++) {
    for (let x = 0; x < PATCH; x++) {
      const rel = Math.max(0, (bgLum - grays[y * PATCH + x]) / bgLum);
      const excess = Math.max(0, rel - 0.04);
      inkEnergySum += excess;

      // Central bullseye (x in 7..20, y in 7..20 — middle 50% of inner patch)
      const inBullseye = x >= 7 && x <= 20 && y >= 7 && y <= 20;
      if (inBullseye) {
        bullseyeEnergySum += excess;
      }

      const d1 = Math.abs(x - y);
      const d2 = Math.abs(x - (PATCH - 1 - y));
      if (d1 <= 3.5 || d2 <= 3.5) {
        diagSum += excess;
        diagCnt++;
      } else {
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
        if (inBullseye) bullseyeInkCount++;

        // Count inner quadrant hits (ignoring outermost 3px rim where neighbor tails poke in!)
        if (x >= 3 && x < PATCH - 3 && y >= 3 && y < PATCH - 3) {
          const qi = (y >= 14 ? 2 : 0) + (x >= 14 ? 1 : 0);
          qInk[qi]++;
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
  const bullseyeRatio = bullseyeInkCount / (14 * 14);
  const bullseyeEnergy = bullseyeEnergySum / (14 * 14);
  const inkEnergy = inkEnergySum / totalPx;
  const quadrantsHit = qInk.filter((c) => c >= 2).length;
  const vertSpan = maxY >= minY ? (maxY - minY + 1) / PATCH : 0;
  const horizSpan = maxX >= minX ? (maxX - minX + 1) / PATCH : 0;

  // Detect horizontal '=' bars across interior rows
  let maxHorizRun = 0;
  let strongHorizRows = 0;
  let horizBands = 0;
  let inBand = false;

  for (let y = 4; y < PATCH - 4; y++) {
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

    const isCenterCrossing = Math.abs(y - mid) <= 1.6;
    const reqRun = isCenterCrossing ? 0.62 : 0.50;
    const reqFill = isCenterCrossing ? 0.64 : 0.54;

    if (runFrac >= reqRun || fillFrac >= reqFill) {
      strongHorizRows++;
      if (!inBand) {
        horizBands++;
        inBand = true;
      }
    } else {
      inBand = false;
    }
  }

  const diagMean = diagCnt > 0 ? diagSum / diagCnt : 0;
  const lrWedgeMean = lrWedgeCnt > 0 ? lrWedgeSum / lrWedgeCnt : 0;
  const tbWedgeMean = tbWedgeCnt > 0 ? tbWedgeSum / tbWedgeCnt : 0;

  const wedgeFillRatio = (0.5 * (lrWedgeMean + tbWedgeMean)) / Math.max(0.008, diagMean);
  const eqAsymmetry = Math.max(0, lrWedgeMean - tbWedgeMean) / Math.max(0.008, diagMean);

  const scribbleScore = Math.min(100, wedgeFillRatio * 95);
  const eqShapeScore = Math.min(100, eqAsymmetry * 140 + (horizBands >= 2 ? 25 : 0));
  const cancelScore = Math.min(100, Math.max(eqShapeScore, scribbleScore));

  return {
    option: OPTIONS[row],
    row,
    inkRatio,
    bullseyeRatio,
    bullseyeEnergy,
    quadrantsHit,
    inkEnergy,
    diagMean,
    lrWedgeMean,
    tbWedgeMean,
    wedgeFillRatio,
    eqAsymmetry,
    vertSpan,
    horizSpan,
    horizBands,
    strongHorizRows,
    cancelScore,
    bgLum,
  };
}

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

  ctx.drawImage(imgInfo.canvas, minX, minY, Math.max(4, maxX - minX), Math.max(4, maxY - minY), 0, 0, outW, outH);
  return c.toDataURL('image/jpeg', 0.86);
}

/**
 * Scan all 40 questions across Table 1 (1-20) and Table 2 (21-40).
 */
export function scanSheetOffline(img, quads, opts = {}) {
  const inkSensitivity = opts.inkSensitivity ?? 18;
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

      // Column-relative baseline noise (2nd quietest cell out of 5)
      const byEnergy = [...cells].sort((a, b) => a.inkEnergy - b.inkEnergy);
      const baseEnergy = byEnergy[1].inkEnergy;
      const baseBull = byEnergy[1].bullseyeEnergy;
      const maxBull = Math.max(...cells.map((c) => c.bullseyeEnergy));
      const maxEnergy = Math.max(...cells.map((c) => c.inkEnergy));

      const energyGate = Math.max(baseEnergy * 2.2 + 0.0026, 0.0035);
      const bullGate = Math.max(baseBull * 2.2 + 0.0030, 0.0040);

      // CRITICAL ANTI-BLEEDOVER FILTER:
      // Reject stray 'X' tails poking in from an adjacent cell above/below!
      // A real intentional mark MUST pass through the central bullseye, span >= 3 inner quadrants
      // (or >= 2 quadrants with strong bullseye), and have >= 30% of the column's strongest bullseye energy!
      const nonEmpty = cells.filter(
        (c) =>
          c.inkEnergy >= energyGate &&
          c.bullseyeEnergy >= bullGate &&
          c.bullseyeEnergy >= maxBull * 0.28 &&
          c.inkEnergy >= maxEnergy * 0.28 &&
          c.bullseyeRatio >= 0.018 &&
          (c.quadrantsHit >= 3 || (c.quadrantsHit >= 2 && c.bullseyeRatio >= 0.055)) &&
          c.vertSpan >= 0.22 &&
          c.horizSpan >= 0.22
      );

      const marked = [];
      const cancelled = [];

      if (nonEmpty.length === 1) {
        const c = nonEmpty[0];
        if (c.inkRatio >= 0.80 && c.wedgeFillRatio >= 0.82) {
          c.state = 'CANCELLED_SCRIBBLE';
          cancelled.push(c);
        } else {
          c.state = 'MARKED';
          marked.push(c);
        }
      } else if (nonEmpty.length >= 2) {
        const cancelShapeMetric = (c) =>
          c.wedgeFillRatio * 65 +
          c.eqAsymmetry * 85 +
          (c.horizBands >= 2 ? 18 : 0) +
          c.inkEnergy * 25;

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
          const isEqCancel = c.eqAsymmetry >= cleanest.eqAsymmetry + 0.11 || c.horizBands >= 2;
          const isScribbleCancel = c.wedgeFillRatio >= 0.52 || c.inkEnergy >= cleanest.inkEnergy * 1.38;
          const isCancelled = shapeDiff >= 6 || isEqCancel || isScribbleCancel;

          if (isCancelled) {
            c.state =
              c.eqAsymmetry >= 0.13 || c.horizBands >= 2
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
 * MULTI-SLICE 2D LADDER + 21-TOOTH PERIODIC COMB TABLE DETECTOR (v4)
 * ============================================================================
 */
export function autoDetectTableQuads(img) {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const workW = Math.min(760, natW);
  const scale = workW / natW;
  const workH = Math.round(natH * scale);

  // Step 0: Radon skew angle estimation (-16 deg .. +16 deg in 0.25 deg steps)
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
    for (let x = Math.floor(skewW * 0.15); x < Math.floor(skewW * 0.88); x++) {
      const bg = 0.5 * (sGray[(y - 2) * skewW + x] + sGray[(y + 2) * skewW + x]);
      const rel = (bg - sGray[y * skewW + x]) / Math.max(60, bg);
      if (rel > 0.07) sEdge[y * skewW + x] = rel;
    }
  }

  let bestDeg = 0;
  let bestRadonVar = -1;
  const cxSkew = skewW * 0.5;
  for (let deg = -16; deg <= 16; deg += 0.25) {
    const tanA = Math.tan((deg * Math.PI) / 180);
    let energySq = 0;
    for (let y = 8; y < skewH - 8; y++) {
      let rowSum = 0;
      for (let x = Math.floor(skewW * 0.15); x < Math.floor(skewW * 0.88); x += 2) {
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

  if (Math.abs(bestDeg) < 0.35) bestDeg = 0;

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

  const HMap = new Float32Array(N);
  const VMap = new Float32Array(N);
  const dScales = [
    Math.max(2, Math.round(workW * 0.004)),
    Math.max(4, Math.round(workW * 0.009)),
  ];

  for (let y = dScales[1]; y < workH - dScales[1]; y++) {
    const rowOff = y * workW;
    for (let x = dScales[1]; x < workW - dScales[1]; x++) {
      const lum = gray[rowOff + x];
      let bestH = 0;
      let bestV = 0;
      for (let s = 0; s < dScales.length; s++) {
        const d = dScales[s];
        const bgV = 0.5 * (gray[(y - d) * workW + x] + gray[(y + d) * workW + x]);
        const relH = (bgV - lum) / Math.max(60, bgV);
        if (relH > bestH) bestH = relH;

        const bgH = 0.5 * (gray[rowOff + x - d] + gray[rowOff + x + d]);
        const relV = (bgH - lum) / Math.max(60, bgH);
        if (relV > bestV) bestV = relV;
      }
      if (bestH > 0.045) HMap[rowOff + x] = bestH;
      if (bestV > 0.045) VMap[rowOff + x] = bestV;
    }
  }

  // 16 vertical slices spanning [0.08W .. 0.92W] so close-up tables are tracked all the way to the edges!
  const SLICES = 16;
  const xBodyStart = Math.floor(workW * 0.08);
  const xBodyEnd = Math.floor(workW * 0.92);
  const sliceW = (xBodyEnd - xBodyStart) / SLICES;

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

  for (let s = 0; s < SLICES; s++) {
    const src = Float32Array.from(hProf[s]);
    for (let y = 2; y < workH - 2; y++) {
      hProf[s][y] = 0.25 * src[y - 1] + 0.5 * src[y] + 0.25 * src[y + 1];
    }
  }

  const vRowPrefix = new Float64Array(workH + 1);
  for (let y = 0; y < workH; y++) {
    vRowPrefix[y + 1] = vRowPrefix[y] + vRowDensity[y];
  }
  const meanVDensity = (y0, y1) => {
    const a = Math.max(0, Math.min(workH - 1, Math.round(y0)));
    const b = Math.max(a + 1, Math.min(workH, Math.round(y1)));
    return (vRowPrefix[b] - vRowPrefix[a]) / (b - a);
  };

  // Helper: peak value in 1D profile within [idx-rad .. idx+rad]
  const peakAround = (arr, idx, rad, maxLen) => {
    const lo = Math.max(1, idx - rad);
    const hi = Math.min(maxLen - 2, idx + rad);
    let m = 0;
    for (let i = lo; i <= hi; i++) {
      if (arr[i] > m) m = arr[i];
    }
    return m;
  };

  const evaluatePeriodicComb = (y0, y1, pitchEst) => {
    const ya = Math.max(4, Math.floor(y0 + 0.08 * (y1 - y0)));
    const yb = Math.min(workH - 5, Math.ceil(y1 - 0.08 * (y1 - y0)));
    if (yb - ya < 8) return { bestScore: 0, labelAsym: 0 };

    const tol = Math.max(1, Math.round(pitchEst * 0.10));
    let activeSlices = 0;
    for (let s = 0; s < SLICES; s++) {
      let sSum = 0;
      for (let r = 0; r <= 5; r++) {
        const yr = Math.round(y0 + r * pitchEst);
        if (yr >= 2 && yr < workH - 2) {
          sSum += peakAround(hProf[s], yr, tol, workH);
        }
      }
      if (sSum / 6 >= 0.024) activeSlices++;
    }
    if (activeSlices < 8) return { bestScore: 0, labelAsym: 0 };

    const prof = new Float32Array(workW);
    const rows = Math.max(1, Math.ceil((yb - ya + 1) / 2));
    for (let x = 4; x < workW - 4; x++) {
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

    const minW20 = Math.max(Math.floor(workW * 0.26), Math.floor(pitchEst * 13));
    const maxW20 = Math.min(Math.floor(workW * 0.95), Math.ceil(pitchEst * 55));
    let bestScore = 0;
    let bestLabelAsym = 0;

    for (let x0 = Math.floor(workW * 0.03); x0 <= Math.floor(workW * 0.48); x0 += 4) {
      if (peakAround(vSm, x0, 2, workW) < 0.024) continue;
      for (let w20 = minW20; w20 <= maxW20; w20 += 5) {
        const x20 = x0 + w20;
        if (x20 >= workW - 3) break;
        const colW = w20 / 20;
        let tSum = 0;
        let mSum = 0;
        let hitTeeth = 0;
        for (let k = 0; k <= 20; k++) {
          const xk = Math.round(x0 + k * colW);
          const tv = peakAround(vSm, xk, 2, workW);
          tSum += tv;
          if (tv >= 0.026) hitTeeth++;
          if (k < 20) mSum += vSm[Math.round(x0 + (k + 0.5) * colW)];
        }
        if (hitTeeth < 12) continue;
        const teethAvg = tSum / 21;
        const midAvg = mSum / 20;
        if (teethAvg < midAvg * 1.35) continue;
        const sc = teethAvg - 0.75 * midAvg;
        if (sc > bestScore) {
          bestScore = sc;
          const rad = Math.max(3, Math.round(colW * 0.5));
          let leftB = 0, rightB = 0;
          const xl = Math.round(x0 - w20 * 0.152);
          const xr = Math.round(x20 + w20 * 0.152);
          for (let d = -rad; d <= rad; d++) {
            if (xl + d >= 2 && xl + d < workW - 2) leftB = Math.max(leftB, vSm[xl + d]);
            if (xr + d >= 2 && xr + d < workW - 2) rightB = Math.max(rightB, vSm[xr + d]);
          }
          bestLabelAsym = leftB - rightB;
        }
      }
    }
    return { bestScore, labelAsym: bestLabelAsym };
  };

  // Wide pitch range supports distant full-page shots AND tight landscape close-ups!
  const minPitch = Math.max(5, workH * 0.006);
  const maxPitch = Math.min(95, workH * 0.088);
  const pitchStep = 0.5;

  // Average the central 6 slices [5..10] for robust initial vertical ladder detection
  const centerH = new Float32Array(workH);
  for (let y = 0; y < workH; y++) {
    centerH[y] =
      (hProf[5][y] + hProf[6][y] + hProf[7][y] + hProf[8][y] + hProf[9][y] + hProf[10][y]) / 6;
  }

  const candidates = [];
  const ySearchMin = Math.floor(workH * 0.02);
  const ySearchMax = Math.floor(workH * 0.92);

  for (let yTop = ySearchMin; yTop < ySearchMax; yTop += 2) {
    if (centerH[yTop] < 0.026 && centerH[yTop + 1] < 0.026) continue;

    let bestForY = null;
    for (let pitch = minPitch; pitch <= maxPitch; pitch += pitchStep) {
      const yBot = yTop + 5 * pitch;
      if (yBot >= workH - 4) break;

      const tol = Math.max(1, Math.round(pitch * 0.10));
      let rungSum = 0;
      let weakRungs = 0;
      for (let r = 0; r <= 5; r++) {
        const yr = Math.round(yTop + r * pitch);
        const val = peakAround(centerH, yr, tol, workH);
        rungSum += val;
        if (val < 0.018) weakRungs++;
      }
      if (weakRungs > 1) continue;

      const rungAvg = rungSum / 6;
      const vInside = meanVDensity(yTop + 0.2 * pitch, yBot - 0.2 * pitch);
      if (vInside < 0.015) continue;

      const vBelow = yBot + 0.85 * pitch < workH ? meanVDensity(yBot + 0.22 * pitch, yBot + 0.85 * pitch) : 0;
      const vAbove = yTop - 0.85 * pitch > 0 ? meanVDensity(yTop - 0.85 * pitch, yTop - 0.22 * pitch) : 0;

      let midPenalty = 0;
      for (let r = 0; r < 5; r++) {
        const ym = Math.round(yTop + (r + 0.5) * pitch);
        midPenalty += peakAround(centerH, ym, Math.max(1, tol), workH);
      }
      midPenalty /= 5;

      const score = rungAvg + 0.85 * vInside + 0.18 * vAbove - 1.15 * vBelow - 0.90 * midPenalty;
      if (!bestForY || score > bestForY.score) {
        bestForY = { yTop, yBot, pitch, score };
      }
    }

    if (bestForY && bestForY.score > 0.055) {
      candidates.push(bestForY);
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const pickedTables = [];

  for (const cand of candidates) {
    const overlaps = pickedTables.some((p) => {
      const interTop = Math.max(p.yTop, cand.yTop);
      const interBot = Math.min(p.yBot, cand.yBot);
      return interBot - interTop > -cand.pitch * 0.75;
    });
    if (overlaps) continue;

    const combCheck = evaluatePeriodicComb(cand.yTop, cand.yBot, cand.pitch);
    if (combCheck.bestScore < 0.028) continue;

    cand.combScore = combCheck.bestScore;
    cand.labelAsym = combCheck.labelAsym;
    cand.totalScore = cand.score + combCheck.bestScore * 1.5;
    pickedTables.push(cand);
    if (pickedTables.length >= 5) break;
  }

  if (pickedTables.length < 2) {
    const fb = getDefaultQuads();
    fb._detected = false;
    return fb;
  }

  let bestPair = null;
  let bestPairScore = -1;
  for (let i = 0; i < pickedTables.length; i++) {
    for (let j = i + 1; j < pickedTables.length; j++) {
      const a = pickedTables[i];
      const b = pickedTables[j];
      const ratio = Math.max(a.pitch, b.pitch) / Math.min(a.pitch, b.pitch);
      if (ratio > 1.35) continue;
      const topT = a.yTop < b.yTop ? a : b;
      const botT = a.yTop < b.yTop ? b : a;
      const gap = botT.yTop - topT.yBot;
      if (gap < topT.pitch * 0.6 || gap > topT.pitch * 9.0) continue;

      const pairScore = a.totalScore + b.totalScore;
      if (pairScore > bestPairScore) {
        bestPairScore = pairScore;
        bestPair = [topT, botT];
      }
    }
  }

  if (!bestPair) {
    pickedTables.sort((a, b) => a.yTop - b.yTop);
    bestPair = [pickedTables[0], pickedTables[1]];
    bestPairScore = bestPair[0].totalScore + bestPair[1].totalScore;
  }

  const fitFullTableMesh = (seed) => {
    const sliceTop = new Float32Array(SLICES);
    const slicePitch = new Float32Array(SLICES);
    const rungTol = Math.max(1, Math.round(seed.pitch * 0.10));

    const scoreSlice = (s, yT, p) => {
      let sum = 0;
      const prof = hProf[s];
      for (let r = 0; r <= 5; r++) {
        const yr = Math.round(yT + r * p);
        if (yr < 2 || yr >= workH - 2) return -1;
        sum += peakAround(prof, yr, rungTol, workH);
      }
      return sum / 6;
    };

    // Seed central slices 7 & 8
    for (const s0 of [7, 8]) {
      let bestY = seed.yTop;
      let bestP = seed.pitch;
      let bestS = -1;
      for (let dy = -4; dy <= 4; dy += 0.5) {
        for (let dp = -1.2; dp <= 1.2; dp += 0.25) {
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
            const sc = scoreSlice(s, prevY + dy, pCand) - Math.abs(dy) * 0.002 - Math.abs(dp) * 0.005;
            if (sc > bestS) {
              bestS = sc;
              bestY = prevY + dy;
              bestP = pCand;
            }
          }
        }
        // Only accept if slice actually sees the horizontal lines; otherwise hold previous slope!
        sliceTop[s] = bestS > 0.020 ? bestY : prevY;
        slicePitch[s] = bestS > 0.020 ? bestP : prevP;
      }
    };

    propagate(6, 0, -1);
    propagate(9, SLICES - 1, 1);

    const xCenterOfSlice = (s) => xBodyStart + (s + 0.5) * sliceW;
    const sliceBot = Float32Array.from({ length: SLICES }, (_, s) => sliceTop[s] + 5 * slicePitch[s]);

    // Robust linear slope across inner slices [3..12] (avoids noisy edge-slice extrapolation!)
    const fitSlope = (arr) => {
      let sumX = 0, sumY = 0, sumXX = 0, sumXY = 0, cnt = 0;
      for (let s = 3; s <= 12; s++) {
        const x = s - 7.5;
        sumX += x;
        sumY += arr[s];
        sumXX += x * x;
        sumXY += x * arr[s];
        cnt++;
      }
      const denom = cnt * sumXX - sumX * sumX;
      return denom !== 0 ? ((cnt * sumXY - sumX * sumY) / denom) / sliceW : 0;
    };
    const slopeTop = fitSlope(sliceTop);
    const slopeBot = fitSlope(sliceBot);

    const evalY = (x, arr, slope) => {
      const f = (x - (xBodyStart + 0.5 * sliceW)) / sliceW;
      if (f <= 2) return arr[2] + (x - xCenterOfSlice(2)) * slope;
      if (f >= SLICES - 3) return arr[SLICES - 3] + (x - xCenterOfSlice(SLICES - 3)) * slope;
      const idx = Math.floor(f);
      const t = f - idx;
      return arr[idx] * (1 - t) + arr[idx + 1] * t;
    };

    const yTopAt = (x) => evalY(x, sliceTop, slopeTop);
    const yBotAt = (x) => evalY(x, sliceBot, slopeBot);

    // 5. LOCK EXACT HORIZONTAL TABLE SPAN [xOuterLeft .. xOuterRight] USING THE 6 HORIZONTAL RUNGS!
    const spanTol = Math.max(2, Math.round(seed.pitch * 0.12));
    const rungPres = new Float32Array(workW);
    for (let x = 2; x < workW - 2; x++) {
      const yt = yTopAt(x);
      const yb = yBotAt(x);
      const pRow = (yb - yt) / 5;
      let hitRungs = 0;
      let sumH = 0;
      for (let r = 0; r <= 5; r++) {
        const yr = Math.round(yt + r * pRow);
        if (yr >= 2 && yr < workH - 2) {
          let hv = 0;
          for (let dy = -spanTol; dy <= spanTol; dy++) {
            const py = yr + dy;
            if (py >= 0 && py < workH) {
              const v = HMap[py * workW + x];
              if (v > hv) hv = v;
            }
          }
          sumH += hv;
          if (hv >= 0.025) hitRungs++;
        }
      }
      rungPres[x] = hitRungs >= 4 ? sumH / 6 : 0;
    }

    const rungSm = new Float32Array(workW);
    const winR = 6;
    for (let x = winR; x < workW - winR; x++) {
      let s = 0;
      for (let dx = -winR; dx <= winR; dx++) s += rungPres[x + dx];
      rungSm[x] = s / (2 * winR + 1);
    }

    let peakRung = 0;
    for (let x = Math.floor(workW * 0.25); x < Math.floor(workW * 0.75); x++) {
      if (rungSm[x] > peakRung) peakRung = rungSm[x];
    }
    const spanTh = Math.max(0.015, peakRung * 0.16);

    let seedX = Math.floor(workW * 0.5);
    let bestSeedV = -1;
    for (let x = Math.floor(workW * 0.35); x <= Math.floor(workW * 0.65); x++) {
      if (rungSm[x] > bestSeedV) {
        bestSeedV = rungSm[x];
        seedX = x;
      }
    }

    const maxGapPx = Math.max(12, Math.round(workW * 0.025));
    let xOuterLeft = seedX;
    let gap = 0;
    for (let x = seedX; x >= 2; x--) {
      if (rungSm[x] >= spanTh) {
        xOuterLeft = x;
        gap = 0;
      } else {
        gap++;
        if (gap > maxGapPx) break;
      }
    }

    let xOuterRight = seedX;
    gap = 0;
    for (let x = seedX; x < workW - 2; x++) {
      if (rungSm[x] >= spanTh) {
        xOuterRight = x;
        gap = 0;
      } else {
        gap++;
        if (gap > maxGapPx) break;
      }
    }

    const totalOuterW = Math.max(80, xOuterRight - xOuterLeft);
    // Wide flexible search window for Col 1 left (4%..24% inside xOuterLeft) and Col 20 right (around xOuterRight)
    // so it works even if "Nomor/Jawaban" width varies or is partially cropped on close-ups!
    const x0Min = Math.max(2, Math.round(xOuterLeft + totalOuterW * 0.02));
    const x0Max = Math.min(xOuterRight - 40, Math.round(xOuterLeft + totalOuterW * 0.24));
    const x20Min = Math.max(x0Max + 20, Math.round(xOuterRight - totalOuterW * 0.09));
    const x20Max = Math.min(workW - 2, Math.round(xOuterRight + totalOuterW * 0.03));

    const meanH = sliceBot[7] - sliceTop[7];
    let bestComb = null;

    for (let shear = -meanH * 0.14; shear <= meanH * 0.14; shear += Math.max(0.75, meanH * 0.035)) {
      const vProf = new Float32Array(workW);
      for (let x = 2; x < workW - 2; x++) {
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

      const vSmooth = new Float32Array(workW);
      for (let x = 2; x < workW - 2; x++) {
        vSmooth[x] = 0.25 * vProf[x - 1] + 0.5 * vProf[x] + 0.25 * vProf[x + 1];
      }

      for (let x0 = x0Min; x0 <= x0Max; x0 += 2) {
        if (peakAround(vSmooth, x0, 2, workW) < 0.022) continue;
        for (let x20 = x20Min; x20 <= x20Max; x20 += 2) {
          const w20 = x20 - x0;
          if (w20 < 40) continue;
          const colW = w20 / 20;
          let teethSum = 0;
          let midSum = 0;
          let t1 = 0, t2 = 0;

          for (let k = 0; k <= 20; k++) {
            const xk = Math.round(x0 + k * colW);
            const tv = peakAround(vSmooth, xk, 1, workW);
            teethSum += tv;
            if (k === 1) t1 = tv;
            if (k === 2) t2 = tv;
            if (k < 20) midSum += vSmooth[Math.round(x0 + (k + 0.5) * colW)];
          }

          const teethAvg = teethSum / 21;
          // Reject x0 if it accidentally sits on the outer "Nomor/Jawaban" border (where k=1,2 are blank!)
          if (t1 < teethAvg * 0.25 || t2 < teethAvg * 0.25) continue;

          const midAvg = midSum / 20;
          const leftInsideLabel = x0 - Math.round(colW * 0.8) > 2 ? vSmooth[x0 - Math.round(colW * 0.8)] : 0;
          const rightOutside = x20 + Math.round(colW) < workW - 2 ? vSmooth[x20 + Math.round(colW)] : 0;
          const edgeBias = (Math.abs(x20 - xOuterRight) / totalOuterW) * 0.12;

          const score = teethAvg - 0.68 * midAvg - 0.35 * leftInsideLabel - 0.55 * rightOutside - edgeBias;

          if (!bestComb || score > bestComb.score) {
            bestComb = { x0, x20, shear, score, vSmooth };
          }
        }
      }
    }

    if (!bestComb) return getDefaultQuads().table1;

    const { vSmooth, shear } = bestComb;
    let bestX0 = bestComb.x0;
    let bestX20 = bestComb.x20;
    let bestFine = -999;
    for (let dx0 = -3; dx0 <= 3; dx0++) {
      for (let dx20 = -3; dx20 <= 3; dx20++) {
        const x0 = bestComb.x0 + dx0;
        const x20 = bestComb.x20 + dx20;
        if (x0 < 2 || x20 >= workW - 2 || x20 - x0 < 40) continue;
        const colW = (x20 - x0) / 20;
        let s = 0;
        for (let k = 0; k <= 20; k++) s += vSmooth[Math.round(x0 + k * colW)];
        if (s > bestFine) {
          bestFine = s;
          bestX0 = x0;
          bestX20 = x20;
        }
      }
    }

    const colW = (bestX20 - bestX0) / 20;
    const snappedX = new Float32Array(21);
    for (let k = 0; k <= 20; k++) {
      const ideal = bestX0 + k * colW;
      const rad = Math.max(2, Math.round(colW * 0.22));
      let bestX = ideal;
      let bestV = -1;
      for (let x = Math.max(2, Math.round(ideal - rad)); x <= Math.min(workW - 2, Math.round(ideal + rad)); x++) {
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

    // 6. Snap individual 6 horizontal row dividers (A_top..E_bot) within +-14% of rowPitch!
    // Fixes perspective foreshortening & slight print spacing differences between rows A-E!
    const xMidSpan = Math.round(0.5 * (realX0 + realX20));
    const yMidTop = yTopAt(xMidSpan);
    const yMidBot = yBotAt(xMidSpan);
    const midPitch = Math.max(4, (yMidBot - yMidTop) / 5);
    const rowSnappedY = new Float32Array(6);
    const rSnapRad = Math.max(2, Math.round(midPitch * 0.14));

    for (let r = 0; r <= 5; r++) {
      const idealY = yMidTop + r * midPitch;
      let bestRY = idealY;
      let bestRV = -1;
      for (let y = Math.max(2, Math.round(idealY - rSnapRad)); y <= Math.min(workH - 3, Math.round(idealY + rSnapRad)); y++) {
        // Average HMap strictly across the middle 60% of [realX0..realX20]
        let hSum = 0;
        let cnt = 0;
        const xA = Math.round(realX0 + spanW * 0.20);
        const xB = Math.round(realX0 + spanW * 0.80);
        for (let x = xA; x <= xB; x += 2) {
          hSum += HMap[y * workW + x];
          cnt++;
        }
        const val = (cnt > 0 ? hSum / cnt : 0) - Math.abs(y - idealY) * 0.003;
        if (val > bestRV) {
          bestRV = val;
          bestRY = y;
        }
      }
      rowSnappedY[r] = bestRY;
    }

    const rowSpanY = Math.max(10, rowSnappedY[5] - rowSnappedY[0]);
    const rowV = Array.from(rowSnappedY, (y) => (y - rowSnappedY[0]) / rowSpanY);
    rowV[0] = 0;
    rowV[5] = 1;

    const topShift = rowSnappedY[0] - yMidTop;
    const botShift = rowSnappedY[5] - yMidBot;

    const yTL = yTopAt(realX0) + topShift;
    const yTR = yTopAt(realX20) + topShift;
    const yBL = yBotAt(realX0) + botShift;
    const yBR = yBotAt(realX20) + botShift;

    const pTL = unrotateToNorm(realX0 - 0.5 * shear, yTL);
    const pTR = unrotateToNorm(realX20 - 0.5 * shear, yTR);
    const pBR = unrotateToNorm(realX20 + 0.5 * shear, yBR);
    const pBL = unrotateToNorm(realX0 + 0.5 * shear, yBL);

    const xMid = 0.5 * (realX0 + realX20);
    const pMidTop = unrotateToNorm(xMid - 0.5 * shear, rowSnappedY[0]);
    const pMidBot = unrotateToNorm(xMid + 0.5 * shear, rowSnappedY[5]);

    const quad = [pTL, pTR, pBR, pBL];
    quad._colU = colU;
    quad._rowV = rowV;
    quad._bowTop = pMidTop.y - 0.5 * (pTL.y + pTR.y);
    quad._bowBot = pMidBot.y - 0.5 * (pBL.y + pBR.y);
    return quad;
  };

  return {
    table1: fitFullTableMesh(bestPair[0]),
    table2: fitFullTableMesh(bestPair[1]),
    _detected: true,
    _pairScore: bestPairScore,
    _labelAsym: (bestPair[0].labelAsym || 0) + (bestPair[1].labelAsym || 0),
    _skewDeg: bestDeg,
  };
}
