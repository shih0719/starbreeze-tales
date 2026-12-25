import { expect, it } from 'vitest';
import * as THREE from 'three';
import { AvatarColors, dyePart } from './appearance';

it('前後髮一起染色，只改虹膜並保留眼睛高光、皮膚與配件', () => {
  expect(dyePart('N00_000_Hair_00_HAIR (Instance)')).toBe('hair');
  expect(dyePart('N00_000_00_HairBack_00_HAIR (Instance)')).toBe('hair');
  expect(dyePart('N00_000_00_EyeIris_00_EYE (Instance)')).toBe('eyes');
  expect(dyePart('Accessory_CatEar_01_CLOTH (Instance)')).toBe('ears');
  for (const name of ['N00_000_00_EyeHighlight_00_EYE (Instance)', 'N00_000_00_Face_00_SKIN', 'Starfall']) {
    expect(dyePart(name)).toBeUndefined();
  }
});

it('預覽調色不覆寫原本的設定，還原時關閉著色', () => {
  const colors = new AvatarColors(new THREE.Group(), new THREE.AnimationClip(), []);
  const saved = { ...colors.saved };
  const tint = colors.tints.hair;
  colors.apply({ hair: '#ff0000', ears: null, eyes: '#00ff00' });
  expect(tint.toArray()).toEqual([1, 0, 0, 1]);
  expect(colors.tints.eyes.toArray()).toEqual([0, 1, 0, 1]);
  expect(colors.tints.ears.w).toBe(0);
  expect(colors.saved).toEqual(saved);
  colors.apply(colors.saved);
  expect(tint.w).toBe(0);
});
