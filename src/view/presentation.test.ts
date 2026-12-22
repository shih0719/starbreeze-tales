import { describe, expect, it } from 'vitest';
import { EventBus } from '../sim/events';
import { attachPresentation, type PresentationDeps } from './presentation';

// 隊友的動作不能震動自己的鏡頭，音效也要比較小聲。

function setup(localId = 'p1') {
  const bus = new EventBus();
  const shakes: number[] = [];
  const sounds: [string, number][] = [];
  let level = 1;
  const slow: number[] = [];
  const quiet = new Proxy({}, { get: () => () => {} });
  const sfx = new Proxy(
    {},
    {
      get: (_t, name: string) =>
        name === 'at'
          ? (l: number, play: () => void) => {
              level = l;
              play();
              level = 1;
            }
          : () => sounds.push([name, level]),
    },
  );
  attachPresentation({
    bus, sfx, fx: quiet, hud: quiet, time: { addSlowmo: (s: number) => slow.push(s) }, shake: (a: number) => shakes.push(a),
    localId: () => localId, singlePlayer: () => false, cameraZoom: () => {},
  } as unknown as PresentationDeps);
  return { bus, shakes, sounds, slow };
}

/** 一位玩家打出各種攻擊 */
function act(bus: EventBus, actor: string): void {
  const at = { x: 0, z: 0 };
  bus.emit('swing', { actor, ...at, facing: 0, swing: 'v', range: 2, arcDeg: 360, shape: 'circle', offset: 1, heavy: true, speed: 1, active: 0.1, enchant: null });
  bus.emit('hit', { source: 'player', attacker: actor, target: 1, ...at, dirX: 0, dirZ: 1, damage: 50, broke: false, wasBroken: false, heavy: true, crit: false, shake: 0.6, knockback: 1 });
  bus.emit('linkHit', { actor, form: 0, enchant: null, ...at, radius: 3, final: true });
  bus.emit('crestHit', { actor, crest: 'smash', ...at, radius: 3, final: true });
  bus.emit('lightning', { actor, ...at, radius: 2 });
  bus.emit('blocked', { actor, ...at });
  bus.emit('crestGuard', { actor, ...at });
}

describe('presentation in a party', () => {
  it('own actions shake the camera at full volume', () => {
    const { bus, shakes, sounds } = setup();
    act(bus, 'p1');
    expect(shakes).toEqual([0.25, 0.6, 0.8, 0.3, 0.3, 0.12, 0.25]);
    expect(sounds.every(([, l]) => l === 1)).toBe(true);
    expect(sounds.length).toBeGreaterThanOrEqual(7);
  });

  it('teammate actions never shake the camera and are quieter', () => {
    const { bus, shakes, sounds } = setup();
    act(bus, 'p2');
    bus.emit('dodge', { actor: 'p2' });
    bus.emit('chargeLevel', { actor: 'p2', x: 0, z: 0, level: 1 });
    expect(shakes).toEqual([]);
    expect(sounds.length).toBeGreaterThanOrEqual(7);
    expect(sounds.every(([, l]) => l < 1)).toBe(true);
    expect(sounds.map(([n]) => n)).not.toContain('dodge');
  });

  it('enemy attacks still shake for everyone, and co-op never slows time', () => {
    const { bus, shakes, slow } = setup();
    bus.emit('enemyStrike', { enemy: 1, x: 0, z: 0, radius: 2 });
    bus.emit('perfectDodge', { actor: 'p1', x: 0, z: 0 });
    expect(shakes).toEqual([0.15]);
    expect(slow).toEqual([]);
  });
});
