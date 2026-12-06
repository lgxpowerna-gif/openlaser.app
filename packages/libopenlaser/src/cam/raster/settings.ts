import type { ImageSettings } from '../../project/types';
import { DEFAULT_IMAGE_SETTINGS } from './defaults';

/**
 * Folds a scan angle into [0, 180]. Lines repeat every 180°, and 180° is the same family as 0°
 * with the opposite preferred direction; values above 180 fold back by 180 so 270° is 90°.
 * Anything that is not a finite number (a project saved before the field existed) is 0°.
 */
export function normalizeScanAngle(value: unknown): number {
  const n = typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n)) return 0;
  let angle = ((n % 360) + 360) % 360;
  if (angle > 180) angle -= 180;
  return angle;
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
