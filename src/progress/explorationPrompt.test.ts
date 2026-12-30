import { expect, it } from 'vitest';
import { newSave } from './profile';
import { explorationPrompt } from './explorationPrompt';
import { CHESTS } from '../sim/forest';
import { BELLS } from '../sim/frost';

it('prompts once at full exploration, including when the last item is a chest', () => {
  const data = newSave();
  data.forest = ['arch','shrine','mushroom','crystal'];
  data.forestWins = ['silverfang','mother','sentinel','parasol','golem','guardian','fenris'].map(id => 'normal/'+id);
  const due = explorationPrompt('forest',data);
  for (const c of CHESTS) {
    expect(due()).toBe(false);
    data.opened.push('normal/'+c.id);
  }
  expect(due()).toBe(true);
  expect(due()).toBe(false);
  const revisit = explorationPrompt('forest',data);
  data.forestWins.push('hard/guardian');
  expect(revisit()).toBe(false);
});

it('waits for the island shrine and ignores completed saves', () => {
  const data = newSave();
  const due = explorationPrompt('frost',data);
  data.frost.push(...BELLS);
  expect(due()).toBe(false);
  data.frost.push('shrine');
  expect(due()).toBe(true);
  expect(due()).toBe(false);
  expect(explorationPrompt('frost',data)()).toBe(false);
});
