import { afterEach, describe, expect, it, vi } from 'vitest';
import { Input } from './input';
import { stickVector } from '../ui/touch';

function controls(canvas = new EventTarget()) {
  vi.stubGlobal('window', new EventTarget());
  return new Input(canvas as HTMLElement, () => {});
}

afterEach(() => vi.unstubAllGlobals());

it('右搖桿上推開啟森林選單，回中後才可再次開啟', () => {
  const input = controls();
  const axes = [0, 0, 0, -1];
  vi.stubGlobal('navigator', { getGamepads: () => [{ axes, buttons: [] }] });
  input.poll();
  expect(input.consumeForest()).toBe('forest');
  input.poll();
  expect(input.consumeForest()).toBeNull();
  axes[3] = 0;
  input.poll();
  axes[3] = -1;
  input.poll();
  expect(input.consumeForest()).toBe('forest');
  expect(input.sample()).toMatchObject({ swap: false, skill1: false, skill2: false });
});

it('森林互動只消費一次，與試煉及選單輸入分開', () => {
  const input = controls();
  const buttons = Array.from({ length:6 }, (_,i) => ({ pressed:i === 5 }));
  vi.stubGlobal('navigator', { getGamepads: () => [{ axes:[0,0,0,0], buttons }] });
  input.poll();
  expect(input.consumeInteraction()).toBe(true);
  expect(input.consumeTrial()).toBeNull();
  input.poll();
  expect(input.consumeInteraction()).toBe(false);
  input.touchButton('interact', true);
  input.touchButton('interact', false);
  expect(input.consumeInteraction()).toBe(true);
  expect(input.consumeInteraction()).toBe(false);
  input.touchButton('interact', true);
  input.sampleMenu();
  expect(input.consumeInteraction()).toBe(false);
  for (const key of ['HTMLInputElement','HTMLTextAreaElement','HTMLSelectElement']) vi.stubGlobal(key, class {});
  window.dispatchEvent(Object.assign(new Event('keydown'), {code:'KeyE'}));
  expect(input.consumeInteraction()).toBe(true);
  expect(input.consumeTrial()).toBeNull();
});

it('喝藥只消費一次，方向鍵下不開營地，選單期間丟棄按鍵', () => {
  const input = controls();
  const buttons = Array.from({length:14},(_,i)=>({pressed:i===13}));
  vi.stubGlobal('navigator',{getGamepads:()=>[{axes:[0,0,0,0],buttons}]});
  input.poll();
  expect(input.consumePotion()).toBe(true);
  expect(input.consumeCamp()).toBe(false);
  input.poll();
  expect(input.consumePotion()).toBe(false);
  for (const key of ['HTMLInputElement','HTMLTextAreaElement','HTMLSelectElement']) vi.stubGlobal(key,class {});
  window.dispatchEvent(Object.assign(new Event('keydown'),{code:'Digit1'}));
  expect(input.consumePotion()).toBe(true);
  expect(input.consumePotion()).toBe(false);
  input.touchButton('potion',true);
  input.touchButton('potion',false);
  expect(input.consumePotion()).toBe(true);
  input.touchButton('potion',true);
  input.sampleMenu();
  expect(input.consumePotion()).toBe(false);
  expect(input.sample()).toMatchObject({swap:false,skill1:false,skill2:false});
});

describe('手機多點操作', () => {
  it('搖桿有中心死區、漸進速度和圓形上限', () => {
    expect(stickVector(3, -4, 50)).toEqual({ x: 0, z: 0 });
    expect(stickVector(0, -28, 50)).toEqual({ x: 0, z: -0.5 });
    const { x, z } = stickVector(-90, 120, 50);
    expect(x).toBeCloseTo(-0.6);
    expect(z).toBeCloseTo(0.8);
  });

  it('移動時能獨立蓄力、出招和放開，短按不會漏掉或連發', () => {
    const input = controls();
    input.touchMove(0.6, -0.8);
    input.touchButton('heavy', true);
    expect(input.sample()).toMatchObject({ mx: 0.6, mz: -0.8, heavy: true, heavyDown: true });
    for (const action of ['attack', 'dodge', 'swap', 'skill1', 'skill2', 'link', 'lumi'] as const) {
      input.touchButton(action, true);
      input.touchButton(action, false);
      const key = action === 'lumi' ? 'lumiCycle' : action;
      expect(input.sample()).toMatchObject({ [key]: true, heavy: false, heavyDown: true });
      expect(input.sample()).toMatchObject({ [key]: false });
    }
    input.touchButton('heavy', false);
    expect(input.sample()).toMatchObject({ heavyDown: false, mx: 0.6, mz: -0.8 });
  });

  it('取消操作會清除救援、移動及待發攻擊，不影響鍵鼠', () => {
    const canvas = new EventTarget();
    const input = controls(canvas);
    input.touchButton('rescue', true);
    expect(input.sample().rescue).toBe(true);
    input.touchButton('attack', true);
    input.touchMove(1, 0);
    canvas.dispatchEvent(Object.assign(new Event('mousedown'), { button: 2 }));
    input.clearTouch();
    expect(input.sample()).toMatchObject({ attack: false, rescue: false, mx: 0, heavy: true, heavyDown: true });
  });

  it('各地圖與暫停經過原本的指令佇列，只讀取一次', () => {
    const input = controls();
    for (const cmd of ['wind', 'orbit', 'harbor', 'dungeon', 'pause'] as const) {
      input.touchCommand(cmd);
      expect(input.consumeTrial()).toBe(cmd);
      expect(input.consumeTrial()).toBeNull();
    }
    for (const cmd of ['forest', 'frost'] as const) {
      input.touchCommand(cmd);
      expect(input.consumeForest()).toBe(cmd);
      expect(input.consumeForest()).toBeNull();
    }
  });
});
