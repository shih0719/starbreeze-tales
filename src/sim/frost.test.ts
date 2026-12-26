import { expect, it } from 'vitest';
import { readSave } from '../progress/profile';
import { FROST_SITES, LANDING, confineFrost } from './frost';
import { NO_INPUT, SIM_DT, SimWorld } from './world';

it('霜鈴群島與蕨光之森分開保存進度，舊存檔從南島開始', () => {
  expect(readSave({ v: 1, forest: ['arch'] })?.frost).toEqual([]);
  const saved = readSave({ v: 1, forest: ['arch', 'dusk'], frost: ['snow', 'snow', 'arch', 'shrine'] })!;
  expect(saved.forest).toEqual(['arch']);
  expect(saved.frost).toEqual(['snow']);

  const world = new SimWorld();
  const p = world.addPlayer('p');
  world.startTraining();
  world.forest.start(saved.frost, 'frost');
  expect(p.pos).toMatchObject({ x: LANDING.x, z: LANDING.z });
  const visits: string[] = [];
  world.bus.on('forestDiscovery', ({ site }) => visits.push(site.name));
  function visit(id: keyof typeof FROST_SITES) {
    const { x, z } = FROST_SITES[id];
    world.placePlayers(x, z);
    world.step(SIM_DT, () => NO_INPUT);
  }
  visit('shrine');
  visit('snow');
  expect(visits).toEqual([]);
  visit('dusk');
  visit('dawn');
  visit('shrine');
  expect(visits).toEqual(['暮色風鈴', '晨曦風鈴', '霜鈴祭壇']);
  const reloaded = readSave({ ...saved, frost: [...world.forest.found] })!;
  world.startTraining();
  world.forest.start(reloaded.frost, 'frost');
  visit('shrine');
  expect(visits).toHaveLength(3);
});

it('南島與中央島之間不能直接走過冰湖，北橋可以通行', () => {
  const lake = { x: 0, z: 14 };
  confineFrost(lake);
  expect(lake).toEqual({ x: 0, z: 16 });
  for (let z = -20; z <= 0; z += 0.25) {
    const p = { x: 1, z };
    confineFrost(p);
    expect(p).toEqual({ x: 1, z });
  }
});
