// 戰鬥判定在 XZ 平面上進行（固定斜視角下等同 2D 判定）。
// 角度慣例：facing = 0 朝 +Z，方向向量為 (sin a, cos a)。

export interface Vec2 {
  x: number;
  z: number;
}

export const DEG = Math.PI / 180;

export function facingVec(angle: number): Vec2 {
  return { x: Math.sin(angle), z: Math.cos(angle) };
}

export function angleTo(from: Vec2, to: Vec2): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

/** 將 a - b 包裝到 (-π, π] */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function circleHit(c: Vec2, r: number, p: Vec2, pr: number): boolean {
  const dx = p.x - c.x;
  const dz = p.z - c.z;
  const rr = r + pr;
  return dx * dx + dz * dz <= rr * rr;
}

/** 扇形判定，會把目標半徑算進角度容差 */
export function sectorHit(origin: Vec2, facing: number, range: number, arcDeg: number, p: Vec2, pr: number): boolean {
  const dx = p.x - origin.x;
  const dz = p.z - origin.z;
  const d = Math.hypot(dx, dz);
  if (d > range + pr) return false;
  if (d <= pr) return true;
  if (arcDeg >= 360) return true;
  const target = Math.atan2(dx, dz);
  const half = (arcDeg * DEG) / 2;
  const pad = Math.asin(Math.min(1, pr / d));
  return Math.abs(angleDiff(target, facing)) <= half + pad;
}
