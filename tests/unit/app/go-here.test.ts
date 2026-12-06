import { describe, expect, it } from 'vitest';
import { bedToScreen, type BedFrame } from '$app/canvas/viewport';
import {
  aimFrameFrom,
  bedToMachine,
  canGoToPoint,
  clickTarget,
  fieldTarget,
  rapidMoveLines,
  reportedToBed,
} from '$app/lib/go-here';
import { ADAPTERS } from '$app/machines/registry';
import { defaultJobSettings, defaultMachineProfile } from 'libopenlaser/project';

const view = { zoom: 2, offsetX: 10, offsetY: 20 };
const bounds = { minX: 10, minY: 20, maxX: 30, maxY: 60 };
const none = { offset: { x: 0, y: 0 }, yAxis: null };

const bed = (originCorner: BedFrame['originCorner'], width = 400, height = 300): BedFrame => ({
  width,
  height,
  originCorner,
});

describe('go here mapping', () => {
  it('turns the top-left of the screen into opposite bed Y when Y is flipped', () => {
    // The bed's top-left pixel. Bottom-left machines grow Y up, so that pixel is the far Y.
    const screen = { x: view.offsetX, y: view.offsetY };
    const up = clickTarget(screen, view, bed('bl'), none);
    const down = clickTarget(screen, view, bed('tl'), none);
    expect(up.ok && down.ok).toBe(true);
    if (!up.ok || !down.ok) return;
    expect(down.bed).toEqual({ x: 0, y: 0 });
    expect(down.machine).toEqual({ x: 0, y: 0, axis: 'Y' });
    expect(up.bed.x).toBeCloseTo(0);
    expect(up.bed.y).toBeCloseTo(300);
    expect(up.machine.y).toBeCloseTo(300);
  });

  it('maps a click through a user origin on a top-left bed', () => {
    const profile = defaultMachineProfile({ originCorner: 'tl', bedWidth: 400, bedHeight: 300 });
    const settings = {
      ...defaultJobSettings(),
      origin: 'user-origin' as const,
      anchor: 'bl' as const,
      userOrigin: { x: 100, y: 80 },
    };
    const placement = aimFrameFrom({
      settings,
      profile,
      designBounds: bounds,
      reported: null,
      compiled: null,
    });
    // Anchor "bottom" on a top-left bed is max Y (60). Offset is user origin minus that anchor.
    expect(placement.offset.x).toBeCloseTo(90);
    expect(placement.offset.y).toBeCloseTo(20);

    const frame = bed('tl');
    const screen = bedToScreen(view, frame, { x: 10, y: 20 });
    const move = clickTarget(screen, view, frame, placement);
    expect(move.ok).toBe(true);
    if (!move.ok) return;
    expect(move.bed.x).toBeCloseTo(10);
    expect(move.bed.y).toBeCloseTo(20);
    expect(move.machine.x).toBeCloseTo(100);
    expect(move.machine.y).toBeCloseTo(40);
    expect(move.machine.axis).toBe('Y');
  });

  it('uses a fresh compile offset and scales a rotary Y, or sends A', () => {
    const profile = defaultMachineProfile();
    const settings = defaultJobSettings();
    const fromCompile = aimFrameFrom({
      settings,
      profile,
      designBounds: null,
      reported: { x: 0, y: 0 },
      compiled: { offset: { x: 5, y: 6 }, yAxis: { letter: 'Y', scale: 2 } },
    });
    expect(bedToMachine({ x: 10, y: 20 }, fromCompile)).toEqual({ x: 15, y: 52, axis: 'Y' });

    const around = aimFrameFrom({
      settings,
      profile,
      designBounds: null,
      reported: null,
      compiled: { offset: { x: 0, y: 0 }, yAxis: { letter: 'A', scale: 3 } },
    });
    expect(bedToMachine({ x: 10, y: 20 }, around)).toEqual({ x: 10, y: 60, axis: 'A' });
  });

  it('puts a current-position origin on the head, in surface mm', () => {
    const profile = defaultMachineProfile({ originCorner: 'bl' });
    const settings = { ...defaultJobSettings(), origin: 'current-position' as const, anchor: 'c' as const };
    const placement = aimFrameFrom({
      settings,
      profile,
      designBounds: bounds,
      reported: { x: 100, y: 40 },
      compiled: null,
    });
    // Centre of the bounds is (20, 40). The head at (100, 40) shifts X by 80.
    expect(placement.offset).toEqual({ x: 80, y: 0 });
    expect(bedToMachine({ x: 10, y: 20 }, placement)).toEqual({ x: 90, y: 20, axis: 'Y' });
  });

  it('unscales a reported Y back to surface mm for the crosshair', () => {
    expect(reportedToBed({ x: 15, y: 52 }, { letter: 'Y', scale: 2 })).toEqual({ x: 15, y: 26 });
    expect(reportedToBed({ x: 4, y: 5 }, null)).toEqual({ x: 4, y: 5 });
    // An A-axis report has no angle in Y, so the crosshair keeps the reported Y.
    expect(reportedToBed({ x: 4, y: 5 }, { letter: 'A', scale: 3 })).toEqual({ x: 4, y: 5 });
  });

  it('refuses a click off the bed and clamps a typed point', () => {
    const frame = bed('bl');
    const above = clickTarget({ x: view.offsetX, y: 0 }, view, frame, none);
    expect(above).toEqual({ ok: false, reason: 'outside' });

    const huge = fieldTarget({ x: 1000, y: -5 }, frame, { offset: { x: 10, y: 0 }, yAxis: null });
    expect(huge.ok).toBe(true);
    if (!huge.ok) return;
    expect(huge.bed).toEqual({ x: 400, y: 0 });
    expect(huge.machine).toEqual({ x: 410, y: 0, axis: 'Y' });
  });

  it('keeps a click on the far corner', () => {
    const frame = bed('bl');
    const screen = bedToScreen(view, frame, { x: 400, y: 300 });
    const move = clickTarget(screen, view, frame, none);
    expect(move.ok).toBe(true);
    if (!move.ok) return;
    expect(move.bed.x).toBeCloseTo(400);
    expect(move.bed.y).toBeCloseTo(300);
  });
});

describe('go here motion', () => {
  it('forces the laser off, then jogs in absolute millimetres', () => {
    expect(rapidMoveLines({ x: 10, y: 20.5, axis: 'Y' }, 3000)).toEqual([
      'M5 S0',
      '$J=G90 G21 X10.000 Y20.500 F3000',
    ]);
    expect(rapidMoveLines({ x: 1.2, y: 3, axis: 'A' }, 1500)).toEqual([
      'M5 S0',
      'G90',
      'G21',
      'G0 X1.200 A3.000',
    ]);
  });
});

describe('go here availability', () => {
  it('stays off while disconnected, while a job runs, or when the machine cannot jog', () => {
    expect(canGoToPoint({ connected: false, jobActive: false, canJog: true })).toBe(false);
    expect(canGoToPoint({ connected: true, jobActive: true, canJog: true })).toBe(false);
    expect(canGoToPoint({ connected: true, jobActive: false, canJog: false })).toBe(false);
    expect(canGoToPoint({ connected: true, jobActive: false, canJog: true })).toBe(true);
  });

  it('only GRBL adapters can jog', () => {
    const jog = Object.fromEntries(ADAPTERS.map((a) => [a.id, a.capabilities.jog]));
    expect(jog).toEqual({ grbl: true, ruida: false, laserpecker: false });
  });
});
