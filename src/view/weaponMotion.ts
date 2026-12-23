import type { SwingKind, WeaponId } from '../tuning';

/** 武器以握點為原點，+Z 指向尖端。x 為俯角，y 為水平角，單位是弧度。 */
export interface Pose { x: number; y: number }

export interface WeaponMove {
  clip: SwingKind | 'stab';
  wind: Pose;
  contact: Pose;
  end: Pose;
  color: number;
  width: number;
  accent: 'wind' | 'ground' | 'edge' | 'thrust' | 'stab';
}

const pose = (x: number, y: number): Pose => ({ x, y });
/** 從握點到短匕尖端的距離，供模型和刺擊光痕共用。 */
export const DAGGER_TIP = 0.56;

// hR、hL、v 對應三段普攻的邏輯招式。實際取用的骨架片段由各武器的 clip 決定。
export const weaponMoves: Record<WeaponId, Record<SwingKind | 'heavy', WeaponMove>> = {
  greatsword: {
    hR: { clip: 'hR', wind: pose(-0.12, -1.85), contact: pose(0.08, 0), end: pose(0.34, 1.8), color: 0x427cff, width: 0.5, accent: 'wind' },
    hL: { clip: 'hL', wind: pose(0.34, 1.8), contact: pose(-0.04, 0), end: pose(-0.42, -1.95), color: 0x1fbada, width: 0.58, accent: 'wind' },
    v: { clip: 'v', wind: pose(-1.65, -0.85), contact: pose(0.06, 0), end: pose(1.2, 0.48), color: 0x6964f4, width: 0.72, accent: 'wind' },
    heavy: { clip: 'hR', wind: pose(-0.72, -2.3), contact: pose(0.06, 0), end: pose(0.55, 2.4), color: 0x4e63ee, width: 0.76, accent: 'wind' },
  },
  hammer: {
    hR: { clip: 'v', wind: pose(-1.55, -0.56), contact: pose(0.32, 0), end: pose(0.85, 0.3), color: 0xe38932, width: 0.39, accent: 'ground' },
    hL: { clip: 'hL', wind: pose(0.28, 1.76), contact: pose(0.22, 0), end: pose(-0.74, -1.54), color: 0xffb631, width: 0.46, accent: 'edge' },
    v: { clip: 'v', wind: pose(-2.38, -0.18), contact: pose(0.43, 0), end: pose(1.2, -0.1), color: 0xe07025, width: 0.58, accent: 'ground' },
    heavy: { clip: 'v', wind: pose(-2.6, 0), contact: pose(0.48, 0), end: pose(1.2, 0), color: 0xff9221, width: 0.65, accent: 'ground' },
  },
  longsword: {
    hR: { clip: 'hR', wind: pose(-0.88, -1.2), contact: pose(0.04, 0), end: pose(0.65, 1.22), color: 0x1fa3d6, width: 0.26, accent: 'edge' },
    hL: { clip: 'hL', wind: pose(0.5, 1.24), contact: pose(-0.06, 0), end: pose(-1.08, -0.92), color: 0x24c6bf, width: 0.32, accent: 'edge' },
    v: { clip: 'v', wind: pose(-0.22, -0.38), contact: pose(-0.04, 0), end: pose(-0.05, 0.06), color: 0x188dce, width: 0.24, accent: 'thrust' },
    heavy: { clip: 'v', wind: pose(-0.3, -0.55), contact: pose(0, 0), end: pose(-0.14, 0.08), color: 0x00abc9, width: 0.36, accent: 'thrust' },
  },
  dagger: {
    hR: { clip: 'stab', wind: pose(-0.08, 0.08), contact: pose(-0.09, 0.06), end: pose(-0.08, 0.08), color: 0xc044be, width: 0, accent: 'stab' },
    hL: { clip: 'stab', wind: pose(-0.22, 0.06), contact: pose(-0.3, 0.04), end: pose(-0.22, 0.06), color: 0xf050af, width: 0, accent: 'stab' },
    v: { clip: 'stab', wind: pose(-0.1, 0.08), contact: pose(-0.2, 0.06), end: pose(-0.1, 0.08), color: 0x9a54ed, width: 0, accent: 'stab' },
    heavy: { clip: 'stab', wind: pose(-0.18, 0.08), contact: pose(-0.26, 0.05), end: pose(-0.18, 0.08), color: 0xd137bc, width: 0, accent: 'stab' },
  },
};
