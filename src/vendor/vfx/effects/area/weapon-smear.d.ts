// Generated TypeScript declarations for 00GameDevs effect:weapon-smear
// Source: https://00gamedevs.com/downloads/effects/weapon-smear.js
// License: MIT
import type * as THREE from 'three';

export interface AssetOptions {
  /** default: "#2878ff" */
  color?: string;
  /** default: 1 | range: 0.25..1 */
  size?: number;
  /** default: 1 | range: 0.25..2 */
  speed?: number;
  /** default: 1 | range: 0.25..2 */
  detail?: number;
  /** default: 0.5 | range: 0.125..1 */
  density?: number;
}

export const defaultOptions: AssetOptions;

export interface AssetInstance {
  readonly group: THREE.Group;
  readonly settings: AssetOptions;
  readonly elapsed: number;
  readonly phase: string;
  readonly finished: boolean;
  readonly lifecycle: { start?: number; end?: number; hitEnd?: number };
  update(deltaSeconds: number, camera?: THREE.Camera): void;
  stop(): void;
  hit(worldPoint?: THREE.Vector3 | [number, number, number], worldNormal?: THREE.Vector3 | [number, number, number]): void;
  reset(options?: Record<string, unknown>): void;
  dispose(): void;
  setOptions(options: Partial<AssetOptions>): void;
  attachWeapon(weapon: THREE.Object3D, points: { base: THREE.Vector3 | [number, number, number]; tip: THREE.Vector3 | [number, number, number] }): void;
  detachWeapon(): void;
}
export default function createVFX(options?: AssetOptions): AssetInstance;
