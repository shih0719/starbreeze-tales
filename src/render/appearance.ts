import * as THREE from 'three';
import { loadAppearance, parts, type Appearance, type Part } from '../progress/appearance';

export function dyePart(name: string): Part | undefined {
  if (name.includes('_HAIR')) return 'hair';
  if (name.includes('_EyeIris_')) return 'eyes';
  if (name.includes('_CatEar_')) return 'ears';
}

// 在貼圖取樣後以亮度重建明暗，深色原髮也能染成淺色。只更新 uniform，不重建貼圖。
function bindDye(mat: THREE.MeshToonMaterial, part: Part, tint: THREE.Vector4) {
  mat.customProgramCacheKey = () => 'vroid-' + part;
  mat.onBeforeCompile = shader => {
    shader.uniforms.uDye = { value: tint };
    // 這份 VRoid 匯出檔的獸耳、鞋子和尾巴共用材質。以蒙皮前的高度分開。
    if (part === 'ears') {
      shader.vertexShader = 'varying float vEar;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nvEar = step(1.36, position.y);',
      );
      shader.fragmentShader = 'varying float vEar;\n' + shader.fragmentShader;
    }
    const shading = {
      hair: 'pow(luma / 0.072, 0.75)',
      eyes: 'luma / 0.085',
      ears: 'pow(luma / 0.024, 0.58)',
    }[part];
    const mask = part === 'ears' ? 'vEar * (1.0 - smoothstep(0.15, 0.63, luma))' : '1.0';
    shader.fragmentShader = 'uniform vec4 uDye;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
       float luma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
       float tone = ${shading};
       vec3 dyed = uDye.rgb * min(1.0, tone);
       dyed = mix(dyed, vec3(1.0), 1.0 - exp(-0.4 * max(0.0, tone - 1.0)));
       diffuseColor.rgb = mix(diffuseColor.rgb, dyed, uDye.a * ${mask});`,
    );
  };
}

export class AvatarColors {
  readonly tints = { hair: new THREE.Vector4(), eyes: new THREE.Vector4(), ears: new THREE.Vector4() };
  saved = loadAppearance();

  constructor(readonly root: THREE.Group, readonly idle: THREE.AnimationClip, mats: THREE.MeshToonMaterial[]) {
    for (const mat of mats) {
      const part = dyePart(mat.name);
      if (part) bindDye(mat, part, this.tints[part]);
    }
    this.apply(this.saved);
  }

  apply(colors: Appearance) {
    for (const part of parts) {
      const hex = colors[part];
      const color = new THREE.Color(hex ?? '#ffffff');
      this.tints[part].set(color.r, color.g, color.b, hex ? 1 : 0);
    }
  }
}
