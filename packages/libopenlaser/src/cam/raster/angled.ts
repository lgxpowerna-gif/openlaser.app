/**
 * Scanlines at an arbitrary bed angle through a burn grid.
 *
 * The grid is the image's own pixels (row 0 at the top). `GridFrame` maps that grid into bed
 * space, so a rotated or mirrored photo is sampled where it sits. Each pass is parallel lines
 * spaced one pixel apart, centred on the image, and the power along a line is the pixel the line
 * is inside. Overscan and bidirectional travel match the axis-aligned scanner.
 */
import type { Mat2D } from '../../geometry/types';
import type { ToolpathRun } from '../types';
import { fromScanFrame, unitVector } from '../vector/scanline';
import type { BurnGrid } from './scanlines';

/** Bed position of grid (0, 0) — the image's top-left — and the bed step of one column or row. */
export interface GridFrame {
  ox: number;
  oy: number;
  cxx: number;
  cxy: number;
  cyx: number;
  cyy: number;
}

export interface AngledScanOptions {
  /** Degrees, counter-clockwise from +X. */
  angle: number;
  bidirectional: boolean;
  overscan: number;
  powerByLevel: Float64Array;
}

interface Seg {
  t0: number;
  t1: number;
  power: number;
}

/** Chords shorter than this are a corner graze and only add a G-code point. */
const MIN_CHORD = 1e-6;

/** Grid (0, 0) is the image top-left; column 0 is the left edge, row 0 the top. */
export function gridFrame(transform: Mat2D, width: number, height: number, cols: number, rows: number): GridFrame {
  const [a, b, c, d, e, f] = transform;
  return {
    ox: e + c * height,
    oy: f + d * height,
    cxx: (a * width) / cols,
    cxy: (b * width) / cols,
    cyx: (-c * height) / rows,
    cyy: (-d * height) / rows,
  };
}

/**
 * One run per non-blank scanline at `angle`. Forward travel follows the scan direction
 * (increasing parameter along it). A line that only crosses blank pixels is dropped.
 */
export function angledScanlineRuns(grid: BurnGrid, frame: GridFrame, options: AngledScanOptions): ToolpathRun[] {
  const pixelW = Math.hypot(frame.cxx, frame.cxy);
  const pixelH = Math.hypot(frame.cyx, frame.cyy);
  // Altitude of the pixel parallelogram, so a sheared cell is not skipped between lines.
  // On a rectangle this is the shorter edge, the same spacing as before.
  const det = Math.abs(frame.cxx * frame.cyy - frame.cyx * frame.cxy);
  const interval = Math.min(pixelW > 0 ? det / pixelW : 0, pixelH > 0 ? det / pixelH : 0);
  const inv = invertFrame(frame);
  if (!inv || !(interval > 0)) return [];

  const { cos, sin } = unitVector(options.angle);
  const dgx = inv.a * cos + inv.b * sin;
  const dgy = inv.c * cos + inv.d * sin;
  if (dgx === 0 && dgy === 0) return [];

  const vAt = (gx: number, gy: number) => {
    const x = frame.ox + gx * frame.cxx + gy * frame.cyx;
    const y = frame.oy + gx * frame.cxy + gy * frame.cyy;
    return -x * sin + y * cos;
  };
  const corners: Array<[number, number]> = [
    [0, 0],
    [grid.cols, 0],
    [grid.cols, grid.rows],
    [0, grid.rows],
  ];
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const [gx, gy] of corners) {
    const v = vAt(gx, gy);
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  // A line through the image centre keeps the phase inside the pixels instead of on a global grid
  // that can clip every pixel at a corner.
  const vCenter = vAt(grid.cols / 2, grid.rows / 2);
  const runs: ToolpathRun[] = [];
  const k0 = Math.ceil((vMin - vCenter) / interval - 1e-9);
  const k1 = Math.floor((vMax - vCenter) / interval + 1e-9);
  for (let k = k0; k <= k1; k++) {
    const v = vCenter + k * interval;
    const segs = segmentsOnLine(grid, frame, inv, dgx, dgy, cos, sin, v, options.powerByLevel);
    if (segs.length === 0) continue;
    const forward = !options.bidirectional || runs.length % 2 === 0;
    const run = emitRun(segs, forward, options.overscan, cos, sin, v);
    if (run) runs.push(run);
  }
  return runs;
}

interface Inverse {
  /** gx = a·(x−ox) + b·(y−oy), gy = c·(x−ox) + d·(y−oy). */
  a: number;
  b: number;
  c: number;
  d: number;
}

function invertFrame(frame: GridFrame): Inverse | null {
  const det = frame.cxx * frame.cyy - frame.cyx * frame.cxy;
  if (Math.abs(det) < 1e-18) return null;
  return {
    a: frame.cyy / det,
    b: -frame.cyx / det,
    c: -frame.cxy / det,
    d: frame.cxx / det,
  };
}

function segmentsOnLine(
  grid: BurnGrid,
  frame: GridFrame,
  inv: Inverse,
  dgx: number,
  dgy: number,
  cos: number,
  sin: number,
  v: number,
  powerByLevel: Float64Array,
): Seg[] {
  const origin = fromScanFrame(0, v, cos, sin);
  const g0x = inv.a * (origin.x - frame.ox) + inv.b * (origin.y - frame.oy);
  const g0y = inv.c * (origin.x - frame.ox) + inv.d * (origin.y - frame.oy);
  const clipped = clipToRect(g0x, g0y, dgx, dgy, grid.cols, grid.rows);
  if (!clipped) return [];
  const times = [clipped.t0, clipped.t1];
  for (const t of crossings(g0x, dgx, clipped.t0, clipped.t1, grid.cols)) times.push(t);
  for (const t of crossings(g0y, dgy, clipped.t0, clipped.t1, grid.rows)) times.push(t);
  times.sort((p, q) => p - q);

  const segs: Seg[] = [];
  for (let i = 0; i + 1 < times.length; i++) {
    const t0 = times[i];
    const t1 = times[i + 1];
    if (t1 - t0 < MIN_CHORD) continue;
    const mid = (t0 + t1) / 2;
    const gx = g0x + mid * dgx;
    const gy = g0y + mid * dgy;
    const col = Math.min(grid.cols - 1, Math.max(0, Math.floor(gx)));
    const row = Math.min(grid.rows - 1, Math.max(0, Math.floor(gy)));
    const power = powerByLevel[grid.levels[row * grid.cols + col]] ?? 0;
    const last = segs[segs.length - 1];
    if (last && last.power === power && Math.abs(last.t1 - t0) < 1e-4) last.t1 = t1;
    else segs.push({ t0, t1, power });
  }
  return segs;
}

/** Parameter values where g(t) = g0 + t·dg crosses an interior grid line. */
function crossings(g0: number, dg: number, t0: number, t1: number, limit: number): number[] {
  if (Math.abs(dg) < 1e-15) return [];
  const lo = Math.min(g0 + t0 * dg, g0 + t1 * dg);
  const hi = Math.max(g0 + t0 * dg, g0 + t1 * dg);
  const out: number[] = [];
  for (let i = Math.ceil(lo - 1e-9); i <= Math.floor(hi + 1e-9); i++) {
    if (i <= 0 || i >= limit) continue;
    const t = (i - g0) / dg;
    if (t > t0 + 1e-9 && t < t1 - 1e-9) out.push(t);
  }
  return out;
}

/**
 * Liang–Barsky clip of g(t) = g0 + t·dg to [0, width] × [0, height]. A parallel line that misses
 * the rectangle, or a zero direction, returns null.
 */
function clipToRect(
  g0x: number,
  g0y: number,
  dgx: number,
  dgy: number,
  width: number,
  height: number,
): { t0: number; t1: number } | null {
  let t0 = -Infinity;
  let t1 = Infinity;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-15) return q >= -1e-9;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (!clip(-dgx, g0x)) return null;
  if (!clip(dgx, width - g0x)) return null;
  if (!clip(-dgy, g0y)) return null;
  if (!clip(dgy, height - g0y)) return null;
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || !(t1 > t0)) return null;
  return { t0, t1 };
}

function emitRun(segs: Seg[], forward: boolean, overscan: number, cos: number, sin: number, v: number): ToolpathRun | null {
  let lo = 0;
  let hi = segs.length;
  while (lo < hi && segs[lo].power <= 0) lo++;
  while (hi > lo && segs[hi - 1].power <= 0) hi--;
  if (lo === hi) return null;
  const core = segs.slice(lo, hi);
  const ordered = forward ? core : core.map((s) => ({ t0: s.t1, t1: s.t0, power: s.power })).reverse();
  const points: number[] = [];
  const power: number[] = [];
  const push = (t: number) => {
    const p = fromScanFrame(t, v, cos, sin);
    points.push(p.x, p.y);
  };
  const start = ordered[0].t0;
  const end = ordered[ordered.length - 1].t1;
  const dir = forward ? 1 : -1;
  if (overscan > 0) {
    push(start - dir * overscan);
    power.push(0);
  }
  push(start);
  for (const seg of ordered) {
    push(seg.t1);
    power.push(seg.power);
  }
  if (overscan > 0) {
    push(end + dir * overscan);
    power.push(0);
  }
  return { points, power };
}
