import { Vec3, clamp } from './math';

/**
 * Compute the largest angle (radians) between the aircraft nose and the aim
 * direction whose projected aim circle still fits inside the viewport.
 *
 * The circle has a fixed CSS radius; we keep its centre at least
 * `marginPx + radiusPx` away from every screen edge, then invert the
 * perspective projection for the current vertical FOV and aspect ratio.
 */
export function computeScreenAimLimitRad(
  vfovDeg: number,
  aspect: number,
  width: number,
  height: number,
  marginPx = 6,
  radiusPx = 22,
): number {
  const halfV = (clamp(vfovDeg, 5, 140) * Math.PI) / 360;
  const padPx = marginPx + radiusPx;
  const usableV = clamp(1 - (2 * padPx) / Math.max(1, height), 0.08, 1);
  const usableH = clamp(1 - (2 * padPx) / Math.max(1, width), 0.08, 1);
  const tanHalf = Math.tan(halfV);
  const vertical = Math.atan(tanHalf * usableV);
  const horizontal = Math.atan(tanHalf * Math.max(0.1, aspect) * usableH);
  return Math.min(vertical, horizontal);
}

export interface AimFrame {
  aimDir: Vec3;
  aimUp: Vec3;
  rotateAimByDelta(yawDeltaRad: number, pitchDeltaRad: number): void;
}

/**
 * Pull the aim direction back inside a cone of `limitRad` around `nose`.
 * Returns the pre-correction off-nose angle (radians).
 *
 * `stiffness` controls the exponential pull rate: the normal relaxed return
 * uses 1.8 (same as the historical cockpit soft limit); an active touch drag
 * passes a larger value for a firm elastic stop.
 */
export function applyAimConeLimit(
  rig: AimFrame,
  nose: Vec3,
  limitRad: number,
  dt: number,
  stiffness = 1.8,
): number {
  const aDir = rig.aimDir;
  const dot = clamp(aDir.x * nose.x + aDir.y * nose.y + aDir.z * nose.z, -1, 1);
  const angleOff = Math.acos(dot);
  if (angleOff <= limitRad) return angleOff;

  // Leave a hair of margin so discrete frames settle strictly inside.
  const target = Math.max(0, limitRad - (1.5 * Math.PI) / 180);
  const excess = angleOff - target;
  if (excess <= 1e-6) return angleOff;
  const rate = excess * stiffness + excess * excess * 2.2;
  const step = Math.min(excess, rate * Math.max(0, dt));

  // Tangent-plane direction toward the nose expressed in the aim frame:
  // aimRight = aimDir x aimUp; positive yaw moves toward aimRight, positive
  // pitch toward aimUp.
  const rx = aDir.y * rig.aimUp.z - aDir.z * rig.aimUp.y;
  const ry = aDir.z * rig.aimUp.x - aDir.x * rig.aimUp.z;
  const rz = aDir.x * rig.aimUp.y - aDir.y * rig.aimUp.x;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  const rightX = rx / rLen;
  const rightY = ry / rLen;
  const rightZ = rz / rLen;
  const toYaw = nose.x * rightX + nose.y * rightY + nose.z * rightZ;
  const toPitch = nose.x * rig.aimUp.x + nose.y * rig.aimUp.y + nose.z * rig.aimUp.z;
  const tangentLen = Math.hypot(toYaw, toPitch);
  let yawStep: number;
  let pitchStep: number;
  if (tangentLen > 1e-5) {
    yawStep = (toYaw / tangentLen) * step;
    pitchStep = (toPitch / tangentLen) * step;
  } else {
    yawStep = 0;
    pitchStep = step;
  }
  rig.rotateAimByDelta(yawStep, pitchStep);
  return angleOff;
}
