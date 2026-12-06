import { isRotated, isSkewed } from '../../geometry/mat2d';
import type { ImageObject, ImageSettings, Layer } from '../../project/types';
import type { CamWarning, RasterSource, ToolpathRun } from '../types';
import { angledScanlineRuns, gridFrame } from './angled';
import { gridSize, powerTable, processRaster } from './pipeline';
import { scanlineRuns } from './scanlines';
import { resolveImageSettings } from './settings';

export { DEFAULT_IMAGE_SETTINGS } from './defaults';
export { normalizeScanAngle, resolveImageSettings } from './settings';

const DEFAULT_PREVIEW_PIXELS = 1_500_000;

/**
 * Raster toolpath for one image object (SPEC §6.4). Image object space spans (0,0)–(width,height)
 * mm, Y-up; bitmap row 0 is the top edge (object y = height).
 *
 * Scan lines run at `scanAngle` in bed space (0° horizontal). A rotated or mirrored image is
 * sampled where the canvas draws it, so the burn matches the preview. Skew cannot be sampled that
 * way without shearing the pixels, so it is a blocking warning and produces no runs.
 */
export function imageObjectToolpath(
  object: ImageObject,
  layer: Layer,
  source: RasterSource,
): { runs: ToolpathRun[]; warnings: CamWarning[] } {
  if (isSkewed(object.transform)) {
    return {
      runs: [],
      warnings: [
        {
          code: 'skewed-image',
          message: `"${object.name}" is skewed and was left out. Remove the skew to engrave it.`,
          blocking: true,
          layerId: layer.id,
          objectId: object.id,
        },
      ],
    };
  }
  const settings = resolveImageSettings(layer.image);
  const [a, b, c, d] = object.transform;
  const edgeW = Math.hypot(a, b) * object.width;
  const edgeH = Math.hypot(c, d) * object.height;
  if (!(edgeW > 0 && edgeH > 0 && source.width > 0 && source.height > 0 && settings.dpi > 0)) {
    return { runs: [], warnings: [] };
  }
  const { cols, rows } = gridSize(edgeW, edgeH, settings.dpi);
  const grid = { levels: processRaster(source, cols, rows, settings), cols, rows };
  const powerByLevel = powerTable(settings.algorithm, layer);
  const overscan = Math.max(0, settings.overscan);
  const angles = [settings.scanAngle];
  if (settings.crossHatch) angles.push(settings.scanAngle + 90);
  const runs: ToolpathRun[] = [];
  for (const angle of angles) runs.push(...scanAt(object, grid, angle, settings.bidirectional, overscan, powerByLevel));
  return { runs, warnings: [] };
}

/** 0° and 180° are horizontal, 90° is vertical. Other directions return null. */
function cardinalAngle(angle: number): 0 | 90 | null {
  const a = ((angle % 180) + 180) % 180;
  if (a < 1e-6 || a > 180 - 1e-6) return 0;
  if (Math.abs(a - 90) < 1e-6) return 90;
  return null;
}

/**
 * Axis-aligned 0° and 90° keep the row/column scanner, which is exact for those cases (including
 * mirrors). Everything else, and any rotated photo, is sampled along the bed-space scan lines.
 */
function scanAt(
  object: ImageObject,
  grid: { levels: Uint8Array; cols: number; rows: number },
  angle: number,
  bidirectional: boolean,
  overscan: number,
  powerByLevel: Float64Array,
): ToolpathRun[] {
  // 180° is the same lines as 0°. Folding here keeps a rotated photo at 180° identical to 0°.
  const directed = ((angle % 180) + 180) % 180;
  const cardinal = cardinalAngle(directed);
  if (cardinal !== null && !isRotated(object.transform)) {
    const [a, , , d, e, f] = object.transform;
    return scanlineRuns(
      grid,
      {
        x0: e,
        dx: (a * object.width) / grid.cols,
        y0: d * object.height + f,
        dy: (-d * object.height) / grid.rows,
      },
      { scanAngle: cardinal, bidirectional, overscan, powerByLevel },
    );
  }
  return angledScanlineRuns(grid, gridFrame(object.transform, object.width, object.height, grid.cols, grid.rows), {
    angle: directed,
    bidirectional,
    overscan,
    powerByLevel,
  });
}

/**
 * The same pipeline at a capped resolution for the canvas. `burn` is 0..255 per pixel, relative
 * to the layer's max power (dithered pixels are 0 or 255), row 0 at the top.
 */
export function ditherPreview(
  source: RasterSource,
  settings: ImageSettings,
  layer: Pick<Layer, 'power' | 'minPower'>,
  widthMm: number,
  heightMm: number,
  maxPixels: number = DEFAULT_PREVIEW_PIXELS,
): { width: number; height: number; burn: Uint8ClampedArray } {
  let { cols, rows } = gridSize(Math.abs(widthMm), Math.abs(heightMm), settings.dpi);
  if (cols * rows > maxPixels) {
    const shrink = Math.sqrt(maxPixels / (cols * rows));
    cols = Math.max(1, Math.floor(cols * shrink));
    rows = Math.max(1, Math.floor(rows * shrink));
  }
  const levels = processRaster(source, cols, rows, settings);
  const table = powerTable(settings.algorithm, layer);
  const burnByLevel = new Uint8ClampedArray(256);
  for (let level = 0; level < 256; level++) {
    burnByLevel[level] = layer.power > 0 ? Math.round((255 * table[level]) / layer.power) : level;
  }
  const burn = new Uint8ClampedArray(levels.length);
  for (let i = 0; i < levels.length; i++) burn[i] = burnByLevel[levels[i]];
  return { width: cols, height: rows, burn };
}
