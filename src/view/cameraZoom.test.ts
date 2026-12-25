import { expect, it } from 'vitest';
import { CameraZoom, ZOOM_MAX, ZOOM_MIN } from './cameraZoom';

function storage(saved?: string): Storage {
  let data = saved ?? null;
  return { getItem: () => data, setItem: (_: string, v: string) => void (data = v) } as unknown as Storage;
}
const settle = (z: CameraZoom) => {
  for (let i = 0; i < 180; i++) z.update(1 / 60);
  return z.value;
};

it('scrolls closer and farther within limits', () => {
  const z = new CameraZoom(storage);
  expect(settle(z)).toBe(1);
  z.scroll(-100);
  expect(settle(z)).toBeCloseTo(Math.exp(-0.1));
  z.scroll(-9999);
  expect(settle(z)).toBeCloseTo(ZOOM_MIN);
  z.scroll(9999);
  expect(settle(z)).toBeCloseTo(ZOOM_MAX);
});

it('remembers the distance and tolerates bad or blocked storage', () => {
  const s = storage();
  new CameraZoom(() => s).scroll(200);
  expect(new CameraZoom(() => s).value).toBeCloseTo(Math.exp(0.2));
  expect(new CameraZoom(() => storage('abc')).value).toBe(1);
  expect(new CameraZoom(() => storage('50')).value).toBe(ZOOM_MAX);
  const blocked = new CameraZoom(() => { throw new Error('blocked'); });
  blocked.scroll(-100);
  expect(settle(blocked)).toBeCloseTo(Math.exp(-0.1));
});
