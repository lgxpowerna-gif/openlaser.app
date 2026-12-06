import { describe, expect, it } from 'vitest';
import { compileJob } from 'libopenlaser/cam';
import { DEFAULT_IMAGE_SETTINGS, imageObjectToolpath } from 'libopenlaser/cam/raster';
import type { ToolpathRun } from 'libopenlaser/cam/types';
import { apply, invert, multiply, rotation, rotationAbout, scaling } from 'libopenlaser/geometry/mat2d';
import type { Mat2D } from 'libopenlaser/geometry/types';
import type { ImageObject } from 'libopenlaser/project/types';
import { compileInput, imageObject, layer as makeLayer, profile, project } from '../fixtures';
import { graySource } from './helpers';

/**
 * 1 mm pixels. `dpi` 25.4 makes the burn grid one cell per source pixel for an object whose
 * edges are that many millimetres.
 */
const DPI = 25.4;
const SQRT2 = Math.SQRT2;

function runsOf(
  width: number,
  height: number,
  gray: (x: number, y: number) => number,
  options: {
    angle?: number;
    overscan?: number;
    bidirectional?: boolean;
    crossHatch?: boolean;
    transform?: ImageObject['transform'];
    power?: number;
    minPower?: number;
    algorithm?: 'threshold' | 'grayscale';
  } = {},
) {
  const object = imageObject('i', 'img', 'a', width, height, options.transform);
  const source = graySource(width, height, gray);
  const imageLayer = makeLayer({
    id: 'img',
    mode: 'image',
    power: options.power ?? 60,
    minPower: options.minPower ?? 0,
    image: {
      ...DEFAULT_IMAGE_SETTINGS,
      dpi: DPI,
      algorithm: options.algorithm ?? 'threshold',
      scanAngle: options.angle ?? 0,
      overscan: options.overscan ?? 0,
      bidirectional: options.bidirectional ?? false,
      crossHatch: options.crossHatch ?? false,
    },
  });
  return imageObjectToolpath(object, imageLayer, source);
}

function segmentPower(run: ToolpathRun, index: number): number {
  return typeof run.power === 'number' ? run.power : run.power[index];
}

/** Positive-power samples, including a point just inside each end of a segment. */
function burnPoints(runs: ToolpathRun[]): Array<{ x: number; y: number; power: number }> {
  const out: Array<{ x: number; y: number; power: number }> = [];
  for (const run of runs) {
    for (let i = 0; i + 3 < run.points.length; i += 2) {
      const power = segmentPower(run, i / 2);
      if (!(power > 0)) continue;
      const x0 = run.points[i];
      const y0 = run.points[i + 1];
      const x1 = run.points[i + 2];
      const y1 = run.points[i + 3];
      out.push({ x: x0 * 0.75 + x1 * 0.25, y: y0 * 0.75 + y1 * 0.25, power });
      out.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, power });
      out.push({ x: x0 * 0.25 + x1 * 0.75, y: y0 * 0.25 + y1 * 0.75, power });
    }
  }
  return out;
}

function direction(run: ToolpathRun): { x: number; y: number } {
  const dx = run.points[2] - run.points[0];
  const dy = run.points[3] - run.points[1];
  const len = Math.hypot(dx, dy);
  return { x: dx / len, y: dy / len };
}

describe('angled image scans', () => {
  it('scans a single black pixel at 45° along its diagonal, with overscan', () => {
    const { runs, warnings } = runsOf(1, 1, () => 0, { angle: 45, overscan: 2 });
    expect(warnings).toEqual([]);
    expect(runs).toHaveLength(1);
    const [run] = runs;
    const xy = run.points;
    // y = x through the unit square, laser off for 2 mm past each corner.
    expect(xy[0]).toBeCloseTo(-SQRT2, 5);
    expect(xy[1]).toBeCloseTo(-SQRT2, 5);
    expect(xy[2]).toBeCloseTo(0, 5);
    expect(xy[3]).toBeCloseTo(0, 5);
    expect(xy[4]).toBeCloseTo(1, 5);
    expect(xy[5]).toBeCloseTo(1, 5);
    expect(xy[6]).toBeCloseTo(1 + SQRT2, 5);
    expect(xy[7]).toBeCloseTo(1 + SQRT2, 5);
    expect(run.power).toEqual([0, 60, 0]);
    const over = Math.hypot(xy[2] - xy[0], xy[3] - xy[1]);
    expect(over).toBeCloseTo(2, 5);
  });

  it('scans at 135° from the bottom-right corner toward the top-left', () => {
    const { runs } = runsOf(1, 1, () => 0, { angle: 135, overscan: 2 });
    expect(runs).toHaveLength(1);
    const xy = runs[0].points;
    expect(xy[0]).toBeCloseTo(1 + SQRT2, 5);
    expect(xy[1]).toBeCloseTo(-SQRT2, 5);
    expect(xy[2]).toBeCloseTo(1, 5);
    expect(xy[3]).toBeCloseTo(0, 5);
    expect(xy[4]).toBeCloseTo(0, 5);
    expect(xy[5]).toBeCloseTo(1, 5);
    expect(xy[6]).toBeCloseTo(-SQRT2, 5);
    expect(xy[7]).toBeCloseTo(1 + SQRT2, 5);
    expect(runs[0].power).toEqual([0, 60, 0]);
  });

  it('keeps 0° and 90° on the axis-aligned scanner', () => {
    const horizontal = runsOf(3, 1, (x) => (x === 1 ? 0 : 255), { angle: 0, overscan: 2 });
    expect(horizontal.runs).toEqual([{ points: [-1, 0.5, 1, 0.5, 2, 0.5, 4, 0.5], power: [0, 60, 0] }]);
    // 180° is the same horizontal family.
    expect(runsOf(3, 1, (x) => (x === 1 ? 0 : 255), { angle: 180 }).runs).toEqual(
      runsOf(3, 1, (x) => (x === 1 ? 0 : 255), { angle: 0 }).runs,
    );
    const vertical = runsOf(1, 3, (_, y) => (y === 1 ? 0 : 255), { angle: 90, bidirectional: true });
    // One column, the middle source row is black. Row 0 is the top, so bed y is 3 − (row + 1).
    expect(vertical.runs).toEqual([{ points: [0.5, 1, 0.5, 2], power: [60] }]);
  });

  it('covers every burned pixel at 45° and 135° and leaves white pixels alone', () => {
    for (const angle of [45, 135]) {
      const { runs } = runsOf(4, 3, (x, y) => (x + y) % 2 === 0 ? 0 : 255, { angle });
      const samples = burnPoints(runs);
      expect(samples.length).toBeGreaterThan(0);
      const hit = new Set<string>();
      for (const p of samples) {
        expect(p.x).toBeGreaterThanOrEqual(-1e-6);
        expect(p.y).toBeGreaterThanOrEqual(-1e-6);
        expect(p.x).toBeLessThanOrEqual(4 + 1e-6);
        expect(p.y).toBeLessThanOrEqual(3 + 1e-6);
        expect(p.power).toBe(60);
        const col = Math.min(3, Math.max(0, Math.floor(p.x)));
        const rowFromTop = Math.min(2, Math.max(0, Math.floor(3 - p.y)));
        hit.add(`${col},${rowFromTop}`);
        expect((col + rowFromTop) % 2).toBe(0);
      }
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 4; x++) {
          if ((x + y) % 2 === 0) expect(hit.has(`${x},${y}`)).toBe(true);
        }
      }
    }
  });

  it('alternates direction and spaces lines by one pixel', () => {
    const { runs } = runsOf(3, 3, () => 0, { angle: 45, bidirectional: true });
    expect(runs.length).toBeGreaterThan(2);
    const u = { x: Math.cos(Math.PI / 4), y: Math.sin(Math.PI / 4) };
    runs.forEach((run, i) => {
      const d = direction(run);
      const sign = i % 2 === 0 ? 1 : -1;
      expect(d.x).toBeCloseTo(sign * u.x, 5);
      expect(d.y).toBeCloseTo(sign * u.y, 5);
    });
    const perp = { x: -u.y, y: u.x };
    const offsets = runs.map((run) => run.points[0] * perp.x + run.points[1] * perp.y);
    const gaps = offsets.slice(1).map((v, i) => v - offsets[i]);
    for (const gap of gaps) expect(Math.abs(gap)).toBeCloseTo(1, 5);
  });

  it('adds a cross-hatch pass perpendicular to the first', () => {
    const { runs } = runsOf(2, 2, () => 0, { angle: 20, crossHatch: true });
    const dirs = runs.map(direction);
    const first = dirs[0];
    const hasPerp = dirs.some((d) => Math.abs(d.x * first.x + d.y * first.y) < 1e-6);
    expect(hasPerp).toBe(true);
    expect(dirs.filter((d) => Math.abs(d.x * first.y - d.y * first.x) < 1e-6).length).toBeGreaterThan(0);
  });

  it('maps grayscale levels between min power and power at 45°', () => {
    const { runs } = runsOf(2, 1, (x) => (x === 0 ? 0 : 128), {
      angle: 45,
      algorithm: 'grayscale',
      power: 80,
      minPower: 20,
    });
    const powers = runs.flatMap((run) =>
      (typeof run.power === 'number' ? [run.power] : run.power).filter((p) => p > 0),
    );
    expect(powers.length).toBeGreaterThan(0);
    for (const p of powers) {
      expect(p).toBeGreaterThanOrEqual(20);
      expect(p).toBeLessThanOrEqual(80);
    }
    expect(Math.max(...powers)).toBe(80);
  });

  it('burns a rotated image where the preview puts the dark pixels', () => {
    // 2×1 mm, left pixel black. 90° about the centre stands it up with the black half on the bottom.
    const transform = rotationAbout(90, 1, 0.5);
    const { runs, warnings } = runsOf(2, 1, (x) => (x === 0 ? 0 : 255), { angle: 0, transform });
    expect(warnings).toEqual([]);
    const inv = invert(transform)!;
    for (const p of burnPoints(runs)) {
      const obj = apply(inv, p);
      expect(obj.x).toBeGreaterThanOrEqual(-1e-6);
      expect(obj.x).toBeLessThan(1 + 1e-6);
      expect(obj.y).toBeGreaterThanOrEqual(-1e-6);
      expect(obj.y).toBeLessThanOrEqual(1 + 1e-6);
    }
    const ys = burnPoints(runs).map((p) => p.y);
    expect(Math.max(...ys)).toBeLessThanOrEqual(0.5 + 1e-6);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-0.5 - 1e-6);
  });

  it('keeps G-code valid and the bed check aware of angled overscan', () => {
    const source = graySource(4, 4, () => 0);
    const image = imageObject('i', 'img', 'a', 4, 4, [1, 0, 0, 1, 20, 20]);
    const imageLayer = makeLayer({
      id: 'img',
      mode: 'image',
      speed: 3000,
      power: 40,
      image: {
        ...DEFAULT_IMAGE_SETTINGS,
        dpi: DPI,
        algorithm: 'threshold',
        scanAngle: 45,
        overscan: 1.5,
        bidirectional: true,
        crossHatch: false,
      },
    });
    const plan = compileJob(
      compileInput(project([imageLayer], [image]), {
        assets: new Map([['a', source]]),
        profile: profile({ bedWidth: 100, bedHeight: 100, maxS: 1000 }),
      }),
    );
    expect(plan.warnings).toEqual([]);
    expect(plan.gcode[0]).toBe('G90');
    expect(plan.gcode).toContain('G21');
    expect(plan.gcode).toContain('M4 S0');
    // Motion mode stays modal, so a burn line is often `X… Y… S400` with no G1 on that line.
    expect(plan.gcode.some((line) => line.includes('S400'))).toBe(true);
    expect(plan.stats.burnDistance).toBeGreaterThan(0);
    for (const line of plan.gcode) {
      expect(line).not.toMatch(/NaN|Infinity/);
      expect(line.length).toBeLessThan(80);
    }
    expect(plan.bounds).not.toBeNull();
    // Overscan past the origin is travel outside the bed, and it blocks the job.
    const low = imageObject('i', 'img', 'a', 4, 4);
    const lowPlan = compileJob(
      compileInput(project([imageLayer], [low]), {
        assets: new Map([['a', source]]),
        profile: profile({ bedWidth: 100, bedHeight: 100 }),
      }),
    );
    expect(lowPlan.warnings.map((w) => w.code)).toContain('out-of-bounds');
  });

  it('keeps angles outside 0–180° and matches lines 180° apart', () => {
    const row = (angle: number) => runsOf(3, 1, (x) => (x === 1 ? 0 : 255), { angle, overscan: 2 }).runs;
    expect(row(360)).toEqual(row(0));
    expect(row(180)).toEqual(row(0));
    expect(row(-180)).toEqual(row(0));
    const col = (angle: number) => runsOf(1, 3, (_, y) => (y === 1 ? 0 : 255), { angle }).runs;
    expect(col(270)).toEqual(col(90));
    expect(col(-90)).toEqual(col(90));
    const diag = (angle: number) => runsOf(1, 1, () => 0, { angle, overscan: 2 }).runs;
    expect(diag(-45)).toEqual(diag(135));
    expect(diag(315)).toEqual(diag(135));
  });

  function insideObject(runs: ReturnType<typeof runsOf>['runs'], transform: Mat2D, width: number, height: number) {
    const inv = invert(transform)!;
    const samples = burnPoints(runs);
    expect(samples.length).toBeGreaterThan(0);
    for (const p of samples) {
      const obj = apply(inv, p);
      expect(obj.x).toBeGreaterThanOrEqual(-1e-4);
      expect(obj.y).toBeGreaterThanOrEqual(-1e-4);
      expect(obj.x).toBeLessThanOrEqual(width + 1e-4);
      expect(obj.y).toBeLessThanOrEqual(height + 1e-4);
    }
  }

  it('engraves a rotated image that is also stretched', () => {
    const transform = multiply(rotation(25), scaling(2, 0.5));
    const { runs, warnings } = runsOf(2, 2, () => 0, { angle: 45, transform });
    expect(warnings).toEqual([]);
    insideObject(runs, transform, 2, 2);
  });

  it('engraves a skewed image through the sheared pixels', () => {
    const transform: Mat2D = [1, 0.2, 0.6, 1, 3, 4];
    const { runs, warnings } = runsOf(2, 2, (x, y) => (x === 0 && y === 0 ? 0 : 255), { angle: 30, transform });
    expect(warnings).toEqual([]);
    insideObject(runs, transform, 2, 2);
    // The black pixel is only the object-space origin cell, so every burn sample stays in that cell.
    const inv = invert(transform)!;
    for (const p of burnPoints(runs)) {
      const obj = apply(inv, p);
      // Source row 0 is the top of the image, object y from 1 to 2.
      expect(obj.x).toBeLessThanOrEqual(1 + 1e-4);
      expect(obj.y).toBeGreaterThanOrEqual(1 - 1e-4);
    }
  });
});
