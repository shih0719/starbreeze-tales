import { expect, it } from 'vitest';
import { Camera, Color, Scene, type WebGLRenderer } from 'three';
import { renderExploration } from './exploration';

it('clears only depth between scenery and combat and restores render settings', () => {
  const camera = new Camera(), scene = new Scene();
  const sky = scene.background = new Color();
  const calls: unknown[] = [];
  const renderer = {
    autoClear:true, shadowMap:{autoUpdate:true},
    clearDepth() { calls.push('depth'); },
    render() { calls.push([camera.layers.mask, scene.background, this.autoClear, this.shadowMap.autoUpdate]); },
  };
  renderExploration(renderer as unknown as WebGLRenderer, scene, camera);
  expect(calls).toEqual([[2,sky,true,true],'depth',[1,null,false,false]]);
  expect([camera.layers.mask,scene.background,renderer.autoClear,renderer.shadowMap.autoUpdate]).toEqual([1,sky,true,true]);
});
