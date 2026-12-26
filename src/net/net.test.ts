import { describe, expect, it } from 'vitest';
import { T } from '../tuning';
import { defaultHands, EMPTY_LOADOUT } from '../progress/build';
import { NO_INPUT, SIM_DT, SimWorld } from '../sim/world';
import type { EventMap, EventName } from '../sim/events';
import { FakeNetwork } from './fakeLink';
import { EVENT_CHECKS, eventCheck, guestMaySend, type NetEvent } from './events';
import { newRoomCode, parseRoomCode } from './peerTransport';
import { cleanName, decodeGuest, decodeHost, encode, helloVersion, PROTOCOL, tuningHash, type GuestMsg } from './protocol';

const loadout = { ...EMPTY_LOADOUT, free: ['smash', null, null, null] as ['smash', null, null, null], points: { edge: 5, grit: 0, star: 0 } };
const hello = (p: object = {}) => encode({ t: 'hello', protocol: PROTOCOL, tuning: 'x', name: '小風', loadout, ...p } as GuestMsg);

function connect(quality = {}, seed = 1) {
  const net = new FakeNetwork(quality, seed);
  const guest = net.join('a');
  const got: string[] = [];
  const log: string[] = [];
  net.host.listen({ open: (p) => log.push(`open ${p}`), message: (_p, d) => got.push(d), close: (p) => log.push(`close ${p}`) });
  return { net, guest, got, log };
}

describe('fake link', () => {
  it('delivers after the configured latency', () => {
    const { net, guest, got } = connect({ latency: 0.15 });
    guest.send('host', 'fast', 'hi');
    net.advance(0.14);
    expect(got).toEqual([]);
    net.advance(0.02);
    expect(got).toEqual(['hi']);
  });

  it('fast channel loses about the configured share and may reorder', () => {
    const { net, guest, got } = connect({ latency: 0.05, jitter: 0.05, loss: 0.05 });
    for (let i = 0; i < 2000; i++) {
      guest.send('host', 'fast', String(i));
      net.advance(1 / 60);
    }
    net.advance(1);
    expect(got.length).toBeGreaterThan(1840);
    expect(got.length).toBeLessThan(1960);
    expect(got.map(Number)).not.toEqual([...got.map(Number)].sort((a, b) => a - b));
  });

  it('reliable channel delivers everything in order even with heavy loss', () => {
    const { net, guest, got } = connect({ latency: 0.05, jitter: 0.1, loss: 0.3 });
    const sent = Array.from({ length: 500 }, (_, i) => String(i));
    for (const s of sent) {
      guest.send('host', 'reliable', s);
      net.advance(1 / 60);
    }
    net.advance(5);
    expect(got).toEqual(sent);
  });

  it('is reproducible for the same seed', () => {
    const play = (seed: number) => {
      const { net, guest, got } = connect({ jitter: 0.1, loss: 0.2 }, seed);
      for (let i = 0; i < 100; i++) {
        guest.send('host', 'fast', String(i));
        net.advance(0.02);
      }
      return got.join();
    };
    expect(play(7)).toBe(play(7));
    expect(play(7)).not.toBe(play(8));
  });

  it('serves several guests, reports each close once and ignores late sends', () => {
    const { net, guest, got, log } = connect();
    const b = net.join('b');
    const closed: string[] = [];
    b.listen({ open: () => {}, message: () => {}, close: (p) => closed.push(p) });
    expect(net.host.peers).toEqual(['a', 'b']);
    guest.close();
    guest.close();
    guest.send('host', 'reliable', 'late');
    net.host.drop('b');
    net.advance(1);
    expect(log).toEqual(['open a', 'open b', 'close a', 'close b']);
    expect(closed).toEqual(['host']);
    expect(got).toEqual([]);
  });
});

describe('protocol', () => {
  it('round-trips messages and rounds numbers to 0.001', () => {
    expect(decodeGuest(hello())).toEqual({ t: 'hello', protocol: PROTOCOL, tuning: 'x', name: '小風', loadout });
    const ev = encode({ t: 'ev', at: 1.23456789, ep: 0, list: [['dodge', { actor: 'p2' }]] });
    expect(decodeHost(ev)).toEqual({ t: 'ev', at: 1.235, ep: 0, list: [['dodge', { actor: 'p2' }]] });
    const welcome = encode({ t: 'welcome', you: 'p4', members: [{ id: 'p1', name: '房主', loadout }] });
    expect(decodeHost(welcome)).not.toBeNull();
    // 方向不對的訊息也不收
    expect(decodeGuest(welcome)).toBeNull();
    expect(decodeHost(hello())).toBeNull();
  });

  it('rejects malformed input without throwing', () => {
    const bad = ['', '{', 'null', '[]', '5', '{}', '{"t":"nope"}', '{"t":"toString"}', '{"t":"__proto__"}', '{"t":"ping"}', '{"t":"ping","id":1.5}', '{"t":"ping","id":"1"}'];
    for (const s of bad) {
      expect(decodeGuest(s), s).toBeNull();
      expect(decodeHost(s), s).toBeNull();
    }
    expect(decodeGuest(`{"t":"ping","id":1,"pad":"${'x'.repeat(70_000)}"}`)).toBeNull();
  });

  it('rejects impossible loadouts and names', () => {
    const points = { edge: 10, grit: 10, star: 10 };
    expect(decodeGuest(hello({ loadout: { ...loadout, points } }))).toBeNull();
    expect(decodeGuest(hello({ loadout: { ...loadout, free: ['whirl', null, null, null] } }))).toBeNull();
    expect(decodeGuest(hello({ loadout: { ...loadout, free: ['nope', null, null, null] } }))).toBeNull();
    expect(decodeGuest(hello({ loadout: { ...loadout, hands: [{ weapon: 4 }, { weapon: 1 }] } }))).toBeNull();
    expect(decodeGuest(hello({ name: '' }))).toBeNull();
    expect(decodeGuest(hello({ name: 'x'.repeat(13) }))).toBeNull();
  });

  it('can still read the version of an incompatible hello', () => {
    const old = '{"t":"hello","protocol":99,"something":"else"}';
    expect(decodeGuest(old)).toBeNull();
    expect(helloVersion(old)).toBe(99);
    expect(helloVersion('{"t":"ping"}')).toBeNull();
  });

  it('fingerprint follows gameplay numbers but not volume', () => {
    const before = tuningHash();
    const { volume } = T.audio;
    const { moveSpeed } = T;
    T.audio.volume = 0.123;
    expect(tuningHash()).toBe(before);
    T.moveSpeed += 1;
    expect(tuningHash()).not.toBe(before);
    T.moveSpeed = moveSpeed;
    T.audio.volume = volume;
    expect(tuningHash()).toBe(before);
  });

  it('cleans player names', () => {
    expect(cleanName('  小\u0000風\n ')).toBe('小風');
    expect(cleanName(' ')).toBe('旅人');
    expect(cleanName('一二三四五六七八九十甲乙丙丁')).toHaveLength(12);
    // 不會把一個表情符號切成兩半
    expect(cleanName('12345678901😀')).toBe('12345678901');
  });
});

describe('network events', () => {
  it('rejects unknown events, bad fields and out-of-range indexes', () => {
    expect(eventCheck(['dodge', { actor: 'p1' }])).toBe(true);
    for (const bad of [['nope', {}], ['constructor', {}], ['dodge', {}], ['dodge', null], ['dodge'], ['lumiForm', { owner: 'p1', form: 9, x: 0, y: 0, z: 0 }], ['warp', { x: null, z: 0 }]]) {
      expect(eventCheck(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('guests may only speak for themselves and never announce world events', () => {
    const ok: NetEvent = ['dodge', { actor: 'p2' }];
    expect(guestMaySend('p2', ok)).toBe(true);
    expect(guestMaySend('p3', ok)).toBe(false);
    expect(guestMaySend('p2', ['kill', { target: 1, kind: 'boss', x: 0, z: 0 }])).toBe(false);
    expect(guestMaySend('p2', ['trialBank', { dust: 999, gears: 9 }])).toBe(false);
  });

  it('every event a real fight emits passes its own check after encoding', () => {
    const world = new SimWorld(5);
    const seen = new Set<EventName>();
    for (const name of Object.keys(EVENT_CHECKS) as EventName[]) {
      world.bus.on(name, (e: EventMap[EventName]) => {
        seen.add(name);
        const back = decodeHost(encode({ t: 'ev', at: world.time, ep: 0, list: [[name, e] as NetEvent] }));
        expect(back, name).not.toBeNull();
      });
    }
    const p = world.addPlayer('p1');
    p.setLoadout({ hands: defaultHands(0), free: ['smash', null, null, null], enchant: 'fire', points: { edge: 10, grit: 5, star: 5 } });
    const play = (steps: number) => {
      for (let i = 0; i < steps; i++) {
        if (i % 300 === 0) p.hp = p.maxHp;
        world.step(SIM_DT, () => ({
          ...NO_INPUT, mx: Math.sin(i * 0.02), mz: Math.cos(i * 0.017), attack: i % 11 === 0, dodge: i % 97 === 0, heavy: i % 200 === 50,
          heavyDown: i % 200 >= 50 && i % 200 < 130, link: i % 60 === 0, skill1: i % 400 === 10, skill2: i % 400 === 210, lumiCycle: i % 700 === 0,
        }));
      }
    };
    world.waves.start();
    play(3600);
    world.startBoss();
    play(6000);
    world.trial.start();
    play(60);
    expect(seen.size).toBeGreaterThan(30);
  });
});

describe('room codes', () => {
  it('accepts sloppy typing and rejects look-alike characters', () => {
    const code = newRoomCode();
    expect(parseRoomCode(code)).toBe(code);
    expect(parseRoomCode(` ${code.slice(0, 3).toLowerCase()}-${code.slice(3)} `)).toBe(code);
    for (const bad of ['', 'ABC', 'ABCDE0', 'ABCDEFG', '房號房號房號']) expect(parseRoomCode(bad), bad).toBeNull();
  });
});
