/**
 * Task #62 — pure visual-diff engine.
 *
 * Decodes two PNG buffers (baseline + rendered), normalizes them to a
 * common dimension via nearest-neighbor downscale, runs `pixelmatch`
 * for the pixel-block diff (returns the heatmap PNG and a normalized
 * mismatch ratio), and computes a coarse SSIM approximation over a
 * 16x16 luminance grid. The combined score is a weighted blend
 * (`0.6 * (1 - pixel_diff) + 0.4 * ssim`) — both inputs run on the
 * SAME normalized resolution so the score is invariant to the
 * upstream PNG dimensions.
 *
 * No I/O. No shared state. Safe to call from any context.
 */
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

export interface DiffResult {
  /** SSIM-style luminance similarity in [0,1]. */
  ssimScore: number;
  /** 1 - (mismatched_pixels / total_pixels), in [0,1]. */
  pixelDiffScore: number;
  /** Weighted blend in [0,1]. */
  combinedScore: number;
  /** Heatmap PNG bytes (same dimensions as the normalized inputs). */
  heatmap: Buffer;
  /** Width/height the diff actually ran at (post-normalization). */
  width: number;
  height: number;
}

/** Diff weighting: 60% pixel-block, 40% SSIM. Chosen empirically. */
const PIXEL_WEIGHT = 0.6;
const SSIM_WEIGHT = 0.4;

/** Cap normalization dimension. Keeps a misbehaving PNG from blowing up RAM. */
const MAX_DIMENSION = 2048;

export function decodePng(buffer: Buffer): PNG {
  return PNG.sync.read(buffer);
}

/** Nearest-neighbor downscale (cheap; SSIM doesn't need bilinear). */
function resizeNearest(src: PNG, w: number, h: number): PNG {
  if (src.width === w && src.height === h) return src;
  const out = new PNG({ width: w, height: h });
  const xRatio = src.width / w;
  const yRatio = src.height / h;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, Math.floor(y * yRatio));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, Math.floor(x * xRatio));
      const si = (sy * src.width + sx) * 4;
      const di = (y * w + x) * 4;
      out.data[di] = src.data[si]!;
      out.data[di + 1] = src.data[si + 1]!;
      out.data[di + 2] = src.data[si + 2]!;
      out.data[di + 3] = src.data[si + 3]!;
    }
  }
  return out;
}

/**
 * Coarse SSIM approximation over a 16x16 luminance grid. Computes
 * mean + variance + covariance per cell using the standard SSIM
 * constants, then averages cell scores. Not a research-grade SSIM
 * (which is per-pixel windowed) but stable across the page-rendered
 * resolutions we care about and avoids pulling in a heavy CV dep.
 */
function ssim(a: PNG, b: PNG): number {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error("ssim: inputs must share dimensions");
  }
  const W = a.width;
  const H = a.height;
  // Convert to luminance once.
  const lumA = new Float32Array(W * H);
  const lumB = new Float32Array(W * H);
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    lumA[i] = 0.299 * a.data[p]! + 0.587 * a.data[p + 1]! + 0.114 * a.data[p + 2]!;
    lumB[i] = 0.299 * b.data[p]! + 0.587 * b.data[p + 1]! + 0.114 * b.data[p + 2]!;
  }
  const GRID = 16;
  const cellW = Math.max(1, Math.floor(W / GRID));
  const cellH = Math.max(1, Math.floor(H / GRID));
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  let sum = 0;
  let cells = 0;
  for (let cy = 0; cy < GRID; cy++) {
    const y0 = cy * cellH;
    const y1 = cy === GRID - 1 ? H : Math.min(H, y0 + cellH);
    if (y1 <= y0) continue;
    for (let cx = 0; cx < GRID; cx++) {
      const x0 = cx * cellW;
      const x1 = cx === GRID - 1 ? W : Math.min(W, x0 + cellW);
      if (x1 <= x0) continue;
      let sumA = 0, sumB = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = y * W + x;
          sumA += lumA[idx]!;
          sumB += lumB[idx]!;
          n++;
        }
      }
      const muA = sumA / n;
      const muB = sumB / n;
      let varA = 0, varB = 0, cov = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = y * W + x;
          const da = lumA[idx]! - muA;
          const db = lumB[idx]! - muB;
          varA += da * da;
          varB += db * db;
          cov += da * db;
        }
      }
      varA /= n;
      varB /= n;
      cov /= n;
      const num = (2 * muA * muB + C1) * (2 * cov + C2);
      const den = (muA * muA + muB * muB + C1) * (varA + varB + C2);
      sum += den === 0 ? 1 : num / den;
      cells++;
    }
  }
  if (cells === 0) return 1;
  // Clamp to [0,1] — covariance can produce slightly negative SSIM
  // on inverted patches; treat that as zero similarity.
  return Math.max(0, Math.min(1, sum / cells));
}

/**
 * Run the full diff pipeline. Returns `null` heatmap-bytes only if
 * either decoded input has zero area; otherwise always succeeds.
 */
export function diffPngBuffers(
  baseline: Buffer,
  rendered: Buffer,
  opts?: { pixelThreshold?: number },
): DiffResult {
  const a = decodePng(baseline);
  const b = decodePng(rendered);
  // Normalize to shared dimensions (use the smaller of the two so we
  // don't upscale; cap at MAX_DIMENSION to bound memory).
  const targetW = Math.min(a.width, b.width, MAX_DIMENSION);
  const targetH = Math.min(a.height, b.height, MAX_DIMENSION);
  if (targetW <= 0 || targetH <= 0) {
    throw new Error("diffPngBuffers: inputs have zero area");
  }
  const an = resizeNearest(a, targetW, targetH);
  const bn = resizeNearest(b, targetW, targetH);
  const heatmap = new PNG({ width: targetW, height: targetH });
  const mismatched = pixelmatch(
    an.data,
    bn.data,
    heatmap.data,
    targetW,
    targetH,
    { threshold: opts?.pixelThreshold ?? 0.1, alpha: 0.3, includeAA: true },
  );
  const total = targetW * targetH;
  const pixelDiffScore = total === 0 ? 1 : 1 - mismatched / total;
  const ssimScore = ssim(an, bn);
  const combinedScore =
    PIXEL_WEIGHT * pixelDiffScore + SSIM_WEIGHT * ssimScore;
  return {
    ssimScore,
    pixelDiffScore,
    combinedScore: Math.max(0, Math.min(1, combinedScore)),
    heatmap: PNG.sync.write(heatmap),
    width: targetW,
    height: targetH,
  };
}
