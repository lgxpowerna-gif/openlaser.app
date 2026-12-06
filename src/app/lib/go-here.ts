/**
 * Go here: a bed point on screen becomes a laser-off rapid to where that point will burn.
 *
 * Screen → bed follows the origin corner (a top-left machine grows Y down the screen). Bed →
 * machine adds the job-origin offset framing already uses, then the rotary scale. Absolute jobs
 * send the bed point itself. Clicks off the bed are refused; a typed point is clamped into it.
 */
import { originOffset } from 'libopenlaser/cam';
import type { Rect, Vec2 } from 'libopenlaser/geometry';
import type { JobSettings, MachineProfile, YAxisMapping } from 'libopenlaser/project';
import { workProfile, yAxisMapping } from 'libopenlaser/project';
import { screenToBed, type BedFrame, type View } from '../canvas/viewport';

/** A click this close to the edge (mm) still counts as on the bed. */
const EDGE_MM = 0.001;

export interface Placement {
  /** Design point → machine point, before the rotary scale. Zero for an absolute job. */
  offset: Vec2;
  yAxis: YAxisMapping | null;
}

export interface MachineWords {
  x: number;
  y: number;
  /** `A` when a rotary sends Y on the A axis. Jog commands have no A word, so that move is a G0. */
  axis: 'Y' | 'A';
}

export type MovePlan = { ok: true; bed: Vec2; machine: MachineWords } | { ok: false; reason: 'outside' };

export function canGoToPoint(state: { connected: boolean; jobActive: boolean; canJog: boolean }): boolean {
  return state.connected && !state.jobActive && state.canJog;
}

export function bedContains(point: Vec2, bed: { width: number; height: number }): boolean {
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= -EDGE_MM &&
    point.y >= -EDGE_MM &&
    point.x <= bed.width + EDGE_MM &&
    point.y <= bed.height + EDGE_MM
  );
}

/** Pulls a typed point onto the bed. Non-finite values become the origin. */
export function clampBedPoint(point: Vec2, bed: { width: number; height: number }): Vec2 {
  const x = Number.isFinite(point.x) ? point.x : 0;
  const y = Number.isFinite(point.y) ? point.y : 0;
  return {
    x: Math.min(bed.width, Math.max(0, x)),
    y: Math.min(bed.height, Math.max(0, y)),
  };
}

/** Reported work position → surface mm on the bed. An A axis reports no angle here, so Y stays. */
export function reportedToBed(reported: Vec2, yAxis: YAxisMapping | null): Vec2 {
  if (!yAxis || yAxis.letter !== 'Y' || yAxis.scale === 0) return { x: reported.x, y: reported.y };
  return { x: reported.x, y: reported.y / yAxis.scale };
}

/**
 * Where the head is sent for a design point. `offset` is the job origin shift; Y is then scaled
 * the way framing writes it.
 */
export function bedToMachine(bedPoint: Vec2, placement: Placement): MachineWords {
  const scale = placement.yAxis?.scale ?? 1;
  return {
    x: bedPoint.x + placement.offset.x,
    y: (bedPoint.y + placement.offset.y) * scale,
    axis: placement.yAxis?.letter ?? 'Y',
  };
}

/** The placement a move should use: the fresh compile when it matches, else the same origin maths. */
export function aimFrameFrom(input: {
  settings: JobSettings | null;
  profile: MachineProfile;
  designBounds: Rect | null;
  reported: Vec2 | null;
  compiled: { offset: Vec2; yAxis: YAxisMapping | null } | null;
}): Placement {
  const profile = workProfile(input.profile, input.settings ?? undefined);
  const yAxis = input.compiled?.yAxis ?? (input.settings ? yAxisMapping(profile, input.settings) : null);
  if (input.compiled) return { offset: input.compiled.offset, yAxis };
  if (!input.settings) return { offset: { x: 0, y: 0 }, yAxis: null };
  return {
    offset: originOffset(input.designBounds, input.settings, profile, surfacePosition(input.reported, yAxis)),
    yAxis,
  };
}

/** A canvas click. Off the bed, nothing to send. */
export function clickTarget(screen: Vec2, view: View, bed: BedFrame, placement: Placement): MovePlan {
  const raw = screenToBed(view, bed, screen);
  if (!bedContains(raw, bed)) return { ok: false, reason: 'outside' };
  const point = clampBedPoint(raw, bed);
  return { ok: true, bed: point, machine: bedToMachine(point, placement) };
}

/** A typed X Y. Values past the bed are pulled back onto it, then mapped like a click. */
export function fieldTarget(
  point: Vec2,
  bed: { width: number; height: number },
  placement: Placement,
): MovePlan {
  const clamped = clampBedPoint(point, bed);
  return { ok: true, bed: clamped, machine: bedToMachine(clamped, placement) };
}

/**
 * Laser off, then a rapid. XY uses the jog command (it cannot leave the laser on). An A word
 * cannot ride in `$J=`, so that move is a G0 after M5 S0, the same shape framing uses.
 */
export function rapidMoveLines(target: MachineWords, feed: number): string[] {
  const x = target.x.toFixed(3);
  const y = target.y.toFixed(3);
  if (target.axis === 'A') return ['M5 S0', 'G90', 'G21', `G0 X${x} A${y}`];
  const f = Math.max(1, Math.round(feed));
  return ['M5 S0', `$J=G90 G21 X${x} Y${y} F${f}`];
}

/** Controller units → surface mm, matching the compile's current-position origin. */
function surfacePosition(reported: Vec2 | null, yAxis: YAxisMapping | null): Vec2 | undefined {
  if (!reported) return undefined;
  if (!yAxis) return reported;
  if (yAxis.letter === 'A') return { x: reported.x, y: 0 };
  const scale = yAxis.scale || 1;
  return { x: reported.x, y: reported.y / scale };
}
