export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function v3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function v3Clone(a: Vec3): Vec3 {
  return { x: a.x, y: a.y, z: a.z };
}

export function v3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function v3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function v3Scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function v3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function v3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function v3LenSq(a: Vec3): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function v3DistSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export function v3Len(a: Vec3): number {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

export function v3Norm(a: Vec3): Vec3 {
  const l = v3Len(a);
  if (l < 1e-9) return { x: 0, y: 0, z: -1 };
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

export function qIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function qClone(q: Quat): Quat {
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}

export function qNorm(q: Quat): Quat {
  const l = Math.hypot(q.x, q.y, q.z, q.w);
  if (l < 1e-9) return qIdentity();
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}

export function qMul(a: Quat, b: Quat): Quat {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

export function qConj(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

/** Rotate local vector v into world space by unit quaternion q. */
export function qRotateVec(q: Quat, v: Vec3): Vec3 {
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;
  const ix = qw * v.x + qy * v.z - qz * v.y;
  const iy = qw * v.y + qz * v.x - qx * v.z;
  const iz = qw * v.z + qx * v.y - qy * v.x;
  const iw = -qx * v.x - qy * v.y - qz * v.z;
  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}

/** Rotate world vector v into body-local space by unit quaternion q. */
export function qInvRotateVec(q: Quat, v: Vec3): Vec3 {
  return qRotateVec(qConj(q), v);
}

export function qFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  const n = v3Norm(axis);
  return { x: n.x * s, y: n.y * s, z: n.z * s, w: Math.cos(half) };
}

/** Euler YXZ (yaw around Y, pitch around X, roll around Z). */
export function qFromYawPitchRoll(yawRad: number, pitchRad: number, rollRad: number): Quat {
  const qy = qFromAxisAngle({ x: 0, y: 1, z: 0 }, yawRad);
  const qx = qFromAxisAngle({ x: 1, y: 0, z: 0 }, pitchRad);
  const qz = qFromAxisAngle({ x: 0, y: 0, z: 1 }, -rollRad);
  return qNorm(qMul(qMul(qy, qx), qz));
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function airDensityAtAlt(altM: number): number {
  const h = Math.max(0, altM);
  return 1.225 * Math.exp(-h / 8500);
}
