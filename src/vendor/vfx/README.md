# 00GameDevs VFX Library（節錄）

來源：https://github.com/00vchannel/00GameDevs-VFX-Library
版本：`2063c0566506f07b13683a44d5ee2d035ed3058b`（MIT，見 `LICENSE` 與 `NOTICE.md`）

原封不動複製，請不要直接修改；調整寫在 `src/render/vfx.ts`。
要加新特效時，複製 `effects/<分類>/<名稱>.js` 與 `types/effects/<名稱>.d.ts`，以及它 import 的 `runtime/*.js`。
大多數特效共用 `runtime/legacy.js`，只會多幾 KB；其他 runtime 要先看大小（`rolling.js` 有 1.5 MB）。
`legacy.js` 系的特效還要在 `scripts/legacy-vfx.mjs` 登記；Boss 招式用的包裝在 `src/render/bossFx.ts`。
挑選時注意：疊加發光的特效在我們的淺色地板上幾乎看不見。

公開發布用的授權聲明在 `public/THIRD_PARTY_LICENSES.txt`，移除或更換這個特效庫時要一起更新。
