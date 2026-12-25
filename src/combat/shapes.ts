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

/** 直線判定：從 origin 往 facing 延伸的長方形，width 為全寬 */
export function laneHit(origin: Vec2, facing: number, length: number, width: number, p: Vec2, pr: number): boolean {
  const f = facingVec(facing);
  const dx = p.x - origin.x;
  const dz = p.z - origin.z;
  const along = dx * f.x + dz * f.z;
  const side = Math.abs(dx * f.z - dz * f.x);
  return Math.hypot(Math.max(0, -along, along - length), Math.max(0, side - width / 2)) <= pr;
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

/** 敵人攻擊的範圍：圓形、扇形（arcDeg）、直線（width）或環形（inner 為安全內圈） */
export interface Area extends Vec2 {
  facing: number;
  range: number;
  arcDeg: number | null;
  width: number | null;
  inner: number;
}

export function areaHit(a: Area, p: Vec2, pr: number): boolean {
  // 環形：整個人都在內圈裡才算躲開
  if (a.inner > 0 && dist(a, p) + pr <= a.inner) return false;
  if (a.width !== null) return laneHit(a, a.facing, a.range, a.width, p, pr);
  return a.arcDeg === null ? circleHit(a, a.range, p, pr) : sectorHit(a, a.facing, a.range, a.arcDeg, p, pr);
}
