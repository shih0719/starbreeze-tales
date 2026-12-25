// 00GameDevs 的 legacy.js 是預先打包的 IIFE，打包器看不到哪些工廠沒有用到。
// 從原廠標記擷取需要的模組。保留原檔，開發、測試和正式版使用同一份裁剪結果。
const presets = new Map([
  ['radiant-beam', [1, 4]],
  ['electric-magic-arrow-strike', [0, 7]],
  ['weapon-smear', [2, 11]],
  ['shockwave', [3, 2]],
  ['ice-shatter', [3, 3]],
  ['thunder-strike', [3, 5]],
  ['tidal-surge', [3, 6]],
  ['astral-convergence', [3, 7]],
  ['magma-fissure', [3, 8]],
  ['wind-vortex', [4, 0]],
]);

function between(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error('VFX 原始碼已變更，請檢查裁剪位置 ' + start);
  return source.slice(a + start.length, b);
}

export function legacyVfx() {
  return {
    name: 'starbreeze-legacy-vfx',
    enforce: 'pre',
    transform(source, id) {
      if (!id.includes('/src/vendor/vfx/')) return;
      source = source.replace(/\r\n/g, '\n');
      if (source.includes("from '../../runtime/legacy.js'")) {
        const preset = JSON.parse(between(source, 'const preset = ', ';\nexport const defaultOptions'));
        const match = presets.get(preset.id);
        if (!match || match[0] !== preset.kind || match[1] !== preset.variant) {
          this.error('請先在 scripts/legacy-vfx.mjs 確認此特效所需的模組：' + preset.id);
        }
      }
      if (!id.endsWith('/runtime/legacy.js')) return;
      const region = name => between(source, '//#region src/effects/' + name + '-runtime.js', '//#endregion');
      const base = region('base');
      // 專用工廠只留地裂用的 utility；其餘特效走法術（variant >= 4）或基本粒子分支。
      const start = 'if (buildBillowingAirburstEffect({';
      const unused = between(base, start, 'else if (variant >= 4)');
      const factory = base
        .replace(start + unused, 'if (buildUtilityEffect({' + between(unused, 'buildUtilityEffect({', '})) {}') + '})) {} ')
        .replace('spec.id === "fireball" ? upgradeFireball(three, result) : result', 'result');
      if (factory.includes('upgradeFireball') || factory.includes('buildBillowingAirburstEffect')) {
        this.error('請檢查 VFX 基礎工廠的分支');
      }
      return `
        import * as three from 'three';
        ${region('utility')}
        ${factory}
        ${region('weapon-smear')}
        ${region('electric-arrow')}
        export function createEffect(spec, options = {}) {
          if (spec.id === 'electric-magic-arrow-strike') return createElectricArrowEffect(three, spec, options);
          return spec.id === 'weapon-smear' ? createWeaponSmearEffect(three, spec, options) : createBaseEffect(spec, options);
        }
      `;
    },
  };
}
