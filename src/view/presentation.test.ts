import { describe, expect, it } from 'vitest';
import { EventBus } from '../sim/events';
import type { EnchantId } from '../tuning';
import { ELEMENT } from '../render/fx';
import { attachPresentation, type PresentationDeps } from './presentation';
import { finishes } from './weaponFinish';

// 隊友的動作不能震動自己的鏡頭，音效也要比較小聲。

function setup(localId = 'p1', weaponTier?: PresentationDeps['weaponTier'], solo = false) {
  const bus = new EventBus();
  const shakes: number[] = [];
  const sounds: [string, number][] = [];
  let level = 1;
  const slow: number[] = [];
  const quiet = new Proxy({}, { get: () => () => {} });
  const visuals: unknown[][] = [];
  const fx = new Proxy({}, {
    get: (_t, name) => (_pos: unknown, ...args: unknown[]) => visuals.push([name, ...args]),
  });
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
    bus, sfx, fx, hud: quiet, time: { addSlowmo: (s: number) => slow.push(s) }, shake: (a: number) => shakes.push(a),
    localId: () => localId, weaponTier, singlePlayer: () => solo, cameraZoom: () => {},
  } as unknown as PresentationDeps);
  return { bus, shakes, sounds, slow, visuals };
}

/** 一位玩家打出各種攻擊 */
function attack(bus: EventBus, actor: string, enchant: EnchantId | null = null): void {
  const at = { x: 0, z: 0 };
  bus.emit('swing', { actor, ...at, facing: 0, swing: 'v', range: 2, arcDeg: 360, shape: 'circle', offset: 1, heavy: true, speed: 1, active: 0.1, enchant });
  bus.emit('hit', { source: 'player', attacker: actor, target: 1, ...at, dirX: 0, dirZ: 1, damage: 50, broke: false, wasBroken: false, heavy: true, crit: false, shake: 0.6, knockback: 1 });
}

function act(bus: EventBus, actor: string): void {
  const at = { x: 0, z: 0 };
  attack(bus, actor);
  bus.emit('linkHit', { actor, form: 0, enchant: null, ...at, radius: 3, final: true });
  bus.emit('crestHit', { actor, enchant: null, crest: 'smash', ...at, radius: 3, final: true });
  bus.emit('lightning', { actor, ...at, radius: 2 });
  bus.emit('blocked', { actor, ...at });
  bus.emit('crestGuard', { actor, ...at });
}

describe('crest visuals', () => {
  it('marks the actual impact radius once and reserves sparks for non-spinning skills', () => {
    for (const crest of ['smash', 'whirl', 'windmill', 'guard', 'starRush'] as const) {
      const { bus, visuals } = setup();
      bus.emit('crestHit', { actor: 'p1', enchant: null, crest, x: 1, z: 2, radius: 3, final: true });
      expect(visuals[0]).toEqual(['shockwave', 3, expect.any(Number), 0.26, 'skill']);
      if (crest === 'whirl' || crest === 'windmill') expect(visuals).toHaveLength(1);
      else expect(visuals.slice(1)).toEqual([['spark', visuals[0][2], 6, 4]]);
    }
  });
});

describe('enchantments', () => {
  it.each(['fire', 'ice', 'thunder'] as const)('adds %s visuals only to link hits', (enchant) => {
    const base = setup();
    const equipped = setup();
    attack(base.bus, 'p1');
    attack(equipped.bus, 'p1', enchant);
    expect(base.visuals.length).toBeGreaterThan(0);
    expect(equipped.visuals).toEqual(base.visuals);
    for (const final of [false, true]) {
      const { bus, visuals } = setup();
      bus.emit('linkHit', { actor: 'p1', form: 0, x: 0, z: 0, radius: 4, enchant, final });
      expect(visuals).toEqual([
        ['shockwave', 4, expect.any(Number), final ? 0.32 : 0.16, 'skill'],
        ['spark', ELEMENT[enchant], final ? 9 : 3, final ? 5 : 3],
      ]);
    }
  });

  it('does not spawn extra visuals when an enchantment triggers', () => {
    const { bus, visuals } = setup();
    const at = { actor: 'p1', x: 0, z: 0 };
    bus.emit('ignite', { ...at, radius: 2 });
    bus.emit('chilled', { ...at, target: 1 });
    bus.emit('thunderReady', at);
    bus.emit('lightning', { ...at, radius: 2 });
    expect(visuals).toEqual([]);
  });
});

describe('presentation in a party', () => {
  it('keeps forged charge and heavy hits specific to the attacker', () => {
    const { bus, visuals } = setup('p1', id => id === 'p2' ? 0 : undefined);
    attack(bus, 'p1');
    expect(visuals.some(row => row[0] === 'forgedImpact')).toBe(false);
    visuals.length = 0;
    attack(bus, 'p2', 'ice');
    bus.emit('chargeLevel', { actor: 'p2', x: 0, z: 0, level: 1 });
    expect(visuals).toContainEqual(['forgedImpact', 0, true, false]);
    expect(visuals).toContainEqual(['shockwave', 2, finishes[0].glow, 0.4]);
    expect(visuals).toContainEqual(['shockwave', 1.5, finishes[0].trail, 0.25]);
  });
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

  it('a perfect dodge keeps full speed in single player too', () => {
    const { bus, slow, sounds } = setup(undefined, undefined, true);
    bus.emit('perfectDodge', { actor: 'p1', x: 0, z: 0 });
    expect(sounds.map(([n]) => n)).toContain('perfect');
    expect(slow).toEqual([]);
  });
});
