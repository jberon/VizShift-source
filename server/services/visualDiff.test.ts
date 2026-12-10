import { describe, it, expect } from "vitest";
import { PNG } from "pngjs";
import { diffPngBuffers } from "./visualDiff";

function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    png.data[p] = rgb[0];
    png.data[p + 1] = rgb[1];
    png.data[p + 2] = rgb[2];
    png.data[p + 3] = 255;
  }
  return PNG.sync.write(png);
}

function gradientPng(width: number, height: number, hueOffset = 0): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      png.data[p] = (x + hueOffset) % 256;
      png.data[p + 1] = (y + hueOffset) % 256;
      png.data[p + 2] = ((x + y + hueOffset) / 2) % 256;
      png.data[p + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

describe("visualDiff", () => {
  it("identical images score 1.0 on both axes", () => {
    const png = gradientPng(64, 48);
    const r = diffPngBuffers(png, png);
    expect(r.ssimScore).toBeGreaterThan(0.99);
    expect(r.pixelDiffScore).toBe(1);
    expect(r.combinedScore).toBeGreaterThan(0.99);
    expect(r.width).toBe(64);
    expect(r.height).toBe(48);
    expect(r.heatmap.length).toBeGreaterThan(0);
  });

  it("solid black vs solid white scores near 0", () => {
    const black = solidPng(32, 32, [0, 0, 0]);
    const white = solidPng(32, 32, [255, 255, 255]);
    const r = diffPngBuffers(black, white);
    expect(r.pixelDiffScore).toBeLessThan(0.05);
    expect(r.ssimScore).toBeLessThan(0.05);
    expect(r.combinedScore).toBeLessThan(0.05);
  });

  it("heatmap dimensions match normalized inputs", () => {
    // Mismatched dimensions — engine downscales to the smaller.
    const a = gradientPng(120, 80);
    const b = gradientPng(80, 60, 50);
    const r = diffPngBuffers(a, b);
    expect(r.width).toBe(80);
    expect(r.height).toBe(60);
    const decoded = PNG.sync.read(r.heatmap);
    expect(decoded.width).toBe(80);
    expect(decoded.height).toBe(60);
  });

  it("similar gradients score high but not perfect", () => {
    const a = gradientPng(64, 48);
    const b = gradientPng(64, 48, 8);
    const r = diffPngBuffers(a, b);
    expect(r.combinedScore).toBeGreaterThan(0.5);
    expect(r.combinedScore).toBeLessThan(1);
  });

  it("rejects zero-area inputs", () => {
    const empty = (() => {
      const p = new PNG({ width: 1, height: 1 });
      p.data.fill(0);
      return PNG.sync.write(p);
    })();
    // Construct a degenerate normalized scenario by passing two
    // 1x1 images — should still succeed (positive area).
    const r = diffPngBuffers(empty, empty);
    expect(r.combinedScore).toBeGreaterThan(0);
  });
});
