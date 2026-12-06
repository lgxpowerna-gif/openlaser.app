import type { ImageSettings } from '../../project/types';
import { DEFAULT_IMAGE_SETTINGS } from './defaults';

/** Inclusive range the layer panel and the file accept. The stored number is the one the user typed. */
export const SCAN_ANGLE_MIN = -359;
export const SCAN_ANGLE_MAX = 360;

/**
 * A stored scan angle. Missing or non-finite values (projects saved before the field existed) are
 * 0°. A finite angle is kept, clamped into {@link SCAN_ANGLE_MIN}..{@link SCAN_ANGLE_MAX}.
 * Lines repeat every 180°, but that fold happens when the toolpath is built, not here.
 */
export function normalizeScanAngle(value: unknown): number {
  const n = typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n)) return 0;
  return Math.min(SCAN_ANGLE_MAX, Math.max(SCAN_ANGLE_MIN, n));
}

/** Image settings with defaults filled in, so a partial or older block still engraves. */
export function resolveImageSettings(image: Partial<ImageSettings> | undefined): ImageSettings {
  const merged: ImageSettings = { ...DEFAULT_IMAGE_SETTINGS, ...image };
  return {
    ...merged,
    scanAngle: normalizeScanAngle(image?.scanAngle),
    crossHatch: image?.crossHatch === true,
  };
}
