import type { Camera, Scene, WebGLRenderer } from 'three';

// Keep scenery color and shadows, but give combat its own depth buffer.
export function renderExploration(renderer: WebGLRenderer, scene: Scene, camera: Camera) {
  const { background } = scene;
  const { autoClear, shadowMap } = renderer;
  const { autoUpdate } = shadowMap;
  const mask = camera.layers.mask;
  try {
    camera.layers.set(1);
    renderer.render(scene, camera);
    camera.layers.mask = mask;
    renderer.autoClear = false;
    scene.background = null;
    shadowMap.autoUpdate = false;
    renderer.clearDepth();
    renderer.render(scene, camera);
  } finally {
    camera.layers.mask = mask;
    scene.background = background;
    renderer.autoClear = autoClear;
    shadowMap.autoUpdate = autoUpdate;
  }
}
