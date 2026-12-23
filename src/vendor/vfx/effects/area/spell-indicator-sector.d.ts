// Generated TypeScript declarations for 00GameDevs effect:spell-indicator-sector
// Source: https://00gamedevs.com/downloads/effects/spell-indicator-sector.js
// License: MIT
import type * as THREE from 'three';

export interface AssetOptions {
  /** default: "#ff303e" */
  color?: string;
  /** default: 3 | range: 0.25..20 | radius */
  size?: number;
  /** default: 1 | range: 0.25..2 | decorative-flow-strength */
  detail?: number;
  /** default: 90 | range: 5..360 */
  angleDeg?: number;
  /** default: 2 | range: 0.1..30 */
  warningDuration?: number;
  /** default: "auto" */
  progressMode?: "auto" | "manual";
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
  reset(options?: Record<string, unknown>): void;
  dispose(): void;
  setOptions(options: Partial<AssetOptions>): void;
  setProgress(progress: number): void;
}
export default function createVFX(options?: AssetOptions): AssetInstance;
