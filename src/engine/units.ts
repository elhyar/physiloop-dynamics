/**
 * Shared SI-style physics unit system and 1080x1920 vertical canvas conversion.
 *
 * World dimensions: 10.80 meters wide x 19.20 meters tall.
 * Scale: 1.00 meter = 100.0 pixels (exact 1080 x 1920 full-frame mapping).
 * Origin (0, 0) is top-left; +X is right, +Y is downward (standard 2D gravity +9.81 m/s^2).
 */
export const VIDEO_WIDTH_PX = 1080;
export const VIDEO_HEIGHT_PX = 1920;
export const PIXELS_PER_METER = 100;

export const WORLD_WIDTH = VIDEO_WIDTH_PX / PIXELS_PER_METER; // 10.8 m
export const WORLD_HEIGHT = VIDEO_HEIGHT_PX / PIXELS_PER_METER; // 19.2 m

export const ARENA_CENTER_X = WORLD_WIDTH * 0.5; // 5.40 m
export const ARENA_CENTER_Y = 10.25; // 10.25 m (cleanly centered below header title)

/** Fixed physics timestep: 120 Hz (8.3333 ms per step) */
export const FIXED_DT = 1 / 120;

/** Offline video export frame rate: 60 FPS (exactly 2 fixed physics steps per frame) */
export const EXPORT_FPS = 60;
export const FRAME_DT = 1 / EXPORT_FPS;

/** Standard downward Earth gravity in m/s^2 */
export const DEFAULT_GRAVITY_Y = 9.81;

/** Global hard safety ceiling on linear velocity (m/s) to prevent numerical instability */
export const MAX_SAFE_SPEED = 46.0;

export function metersToPx(meters: number): number {
  return meters * PIXELS_PER_METER;
}

export function pxToMeters(px: number): number {
  return px / PIXELS_PER_METER;
}

export function normalizeAngle(angle: number): number {
  const twoPi = Math.PI * 2;
  let a = angle % twoPi;
  if (a < 0) a += twoPi;
  return a;
}

/** Shortest signed angular difference a - b in [-PI, PI] */
export function shortestAngleDiff(a: number, b: number): number {
  let diff = (a - b) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/** Checks if angle `theta` lies inside circular arc `[startAngle, endAngle]` (where endAngle >= startAngle) */
export function isAngleInArc(theta: number, startAngle: number, endAngle: number): boolean {
  const span = endAngle - startAngle;
  if (span >= Math.PI * 2 - 1e-6) return true;
  if (span <= 0) return false;
  const rel = normalizeAngle(theta - startAngle);
  return rel <= span;
}
