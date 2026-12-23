// Red Rectangle Spell Indicator (area) — live preview: https://00gamedevs.com/en/effects/spell-indicator-rectangle/
// package import: import createVFX from '00gamedevs-vfx/effects/spell-indicator-rectangle';
// standalone copy: npx github:00vchannel/00GameDevs-VFX-Library add spell-indicator-rectangle --dir ./src/vfx
// note: imports shared runtime from ../../runtime/indicator.js (use the cli or website for a standalone single file)
/*!
00GameDevs exported assets — original code only
This license applies only to original code delivered by the VFX, Shader and Object copy/download functions. Website UI code, branding, avatars and promotional images are not licensed by this notice. Third-party code retains its own copyright and license.

The MIT License

Copyright (c) 2026 00GameDevs (@00vchannel)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

Third-party dependency: Three.js (including its addons).
Keep the notices supplied with each dependency when distributing your game.
The notice below does not replace any additional notices in imported modules.

The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
// 紅色長方形預警 / Red Rectangle Spell Indicator
// Three.js 0.187.0 / WebGL2 / SRGBColorSpace / NoToneMapping
// 固定範圍的地面預警；只提供外觀，不觸發傷害、碰撞或技能。
// A fixed ground warning; this module never triggers damage, collisions or abilities.
// 原點為矩形中心，XZ 平面、+Y 朝上；length 沿 X、width 沿 Z，皆為完整長度（0.25–20）。
// Origin: rectangle center; XZ plane, +Y up. length along X and width along Z are full dimensions (0.25–20).
// fillMode: forward 從 -X 填向 +X；center-out 橫跨全長，從 Z=0 向兩側填滿。
// fillMode: forward fills -X to +X; center-out spans the full length and fills from Z=0 toward both Z edges.
// 長寬與填色模式可即時修改，保留進度與中心，不會重播；size、angleDeg、speed、density 不生效。
// Live length/width/fillMode edits retain progress and center; size/angleDeg/speed/density are inert.
// 請掛在未縮放節點，以 group.position/quaternion 對齊平地或整片斜面；不自動貼合起伏地形。
// Use an unscaled parent and position/orient group for a flat or tilted plane. No terrain fitting.
// group 內有沿法線 0.01 單位的貼地偏移；父節點縮放會改變實際範圍。
// A 0.01-unit local-normal offset avoids coplanar overlap; parent scale changes the world footprint.
// 自動模式：progressMode:'auto'，warningDuration 為 update 累計秒數（0.1–30，預設 2）。
// Auto mode: warningDuration is elapsed update time in seconds; speed is fixed at 1.
// 手動模式：progressMode:'manual'，呼叫 setProgress(0–1)；update(dt) 只推進流光與退場。
// Manual mode: setProgress(0–1) owns fill progress; update(dt) still animates flow and the ending.
// 到達 1 時只亮邊一次：0.06 秒短亮加 0.09 秒淡出；stop() 取消並以 0.12 秒淡出，不閃亮。
// Completion flashes the edge for 0.06s then fades for 0.09s. stop() cancels with a 0.12s fade.
// 結束中／結束後的進度更新不會重播。reset() 清進度並保留位置、方向及設定。
// Progress updates cannot restart an ending/finished cast. reset() preserves transform and settings.
// 修改 warningDuration 或 progressMode 會重播；半徑、角度、顏色與流光強度可即時調整。
// Changing warningDuration or progressMode restarts; size, angle, color and detail update live.
// finished 只代表畫面已消失，不能當作傷害開始時間；遊戲應持有自己的攻擊時鐘。
// finished means fully invisible, not the attack trigger. Keep gameplay timing in the host game.
// 在既有遊戲迴圈呼叫 update(deltaSeconds)，直到 finished 再 dispose()；dispose 可重複呼叫。
// Call update(deltaSeconds) from the existing loop until finished, then dispose(); disposal is idempotent.
// detail 只控制流光；density 為不影響外觀的相容值。無粒子、貼圖、後製、展示排程或額外動畫迴圈。
// detail controls flow only; density is an unused compatibility value. No particles, textures, postprocessing or demo loop.

import * as THREE from 'three';
import { createSpellIndicatorEffect, normalizeSpellIndicatorOptions } from '../../runtime/indicator.js';

const preset = {
  "id": "spell-indicator-rectangle",
  "name": "紅色長方形預警",
  "english": "Red Rectangle Spell Indicator",
  "category": "area",
  "kind": 2,
  "variant": 19,
  "schools": [
    "arcane"
  ],
  "indicatorShape": "rectangle",
  "color": "#ff303e",
  "seed": 829660,
  "duration": 2.15,
  "burst": true,
  "maxParticles": 0,
  "defaultDensity": 0.5,
  "lifecycle": {
    "start": 0,
    "end": 0.15
  },
  "previewTime": 1,
  "thumbnailTime": 1,
  "description": "紅色長方形標出危險區，可從一端或中央向兩側填滿，提醒攻擊將到。",
  "tags": "紅色 長方形 矩形 預警 危險 攻擊 範圍 倒數 指示器 技能 長條 中央 red rectangle rectangular spell indicator telegraph warning aoe countdown danger center"
};
export const defaultOptions = {
  "color": "#ff303e",
  "length": 6,
  "width": 3,
  "fillMode": "forward",
  "detail": 1,
  "warningDuration": 2,
  "progressMode": "auto"
};
export default function createVFX(options = {}) {
  return createSpellIndicatorEffect(THREE,preset,{...defaultOptions,...options});
}
