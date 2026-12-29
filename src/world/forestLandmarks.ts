import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { toon } from '../render/toon';
import { CAPS, CAVE_GATES, CAVE_WALL_RADIUS, CAVE, GEMS, PILLARS, RUINS, SITES, STONE } from '../sim/forest';

interface Placement {
  x: number;
  z: number;
  yaw?: number;
  scale?: number;
  height?: number;
  depth?: number;
}

// Both tunnel surrounds sit within the wall. The magical seal is at its outer edge.
const recess = (CAVE_WALL_RADIUS - CAVE.r) / 2;
function gatesAt(offset: number, depth: number): Placement[] {
  return CAVE_GATES.map(({ x, z, yaw }) => ({
    x: x - Math.sin(yaw) * offset, z: z - Math.cos(yaw) * offset, yaw, depth,
  }));
}
const placements: Record<string, readonly Placement[]> = {
  stele: [STONE],
  altar: [{ ...SITES.shrine, scale: SITES.shrine.r / 2.4 }],
  arch: [{ x: SITES.arch.x, z: PILLARS[0].z }],
  cap: CAPS.map((p, i) => ({ ...p, height: i === 1 ? 1.25 : .88 })),
  crystal: GEMS.map((p, i) => ({ ...p, yaw: i, height: i === 1 ? 1.1 : .74 })),
  cave: gatesAt(recess, .72),
  seal: gatesAt(.3, 1),
  ruin: RUINS.map(p => ({ ...p, scale: p.r * .92 })),
};

export function placeLandmarks(scene: THREE.Object3D): THREE.Group {
  const group = new THREE.Group();
  const material = toon(0xffffff, { vertexColors: true });
  const seal = new THREE.MeshBasicMaterial({ vertexColors: true });
  for (const [name, positions] of Object.entries(placements)) {
    const source = scene.getObjectByName(name);
    if (!(source instanceof THREE.Mesh)) throw new Error('Missing forest landmark ' + name);
    const mesh = new THREE.InstancedMesh(source.geometry, name === 'seal' ? seal : material, positions.length);
    mesh.name = name;
    mesh.receiveShadow = mesh.castShadow = name !== 'seal';
    positions.forEach(({ x, z, yaw = 0, scale = 1, height = scale, depth = scale }, i) => {
      const transform = new THREE.Matrix4().makeRotationY(yaw);
      transform.scale(new THREE.Vector3(scale, height, depth)).setPosition(x, 0, z);
      mesh.setMatrixAt(i, transform);
    });
    group.add(mesh);
  }
  return group;
}

export async function loadLandmarks(): Promise<THREE.Group> {
  const file = await new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'models/forest/landmarks.glb');
  return placeLandmarks(file.scene);
}
