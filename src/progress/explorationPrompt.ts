import { forestExploration, type Exploration } from '../sim/forest';
import type { SaveData } from './profile';

// Progress is append-only during a trip. Ignore milestones already saved on entry.
export function explorationPrompt(kind: Exploration, data: SaveData) {
  const count = () => kind === 'frost' ? data.frost.length
    : data.forest.length + data.forestWins.length + data.opened.length;
  const complete = () => kind === 'frost' ? data.frost.includes('shrine')
    : forestExploration(data.forest, data.forestWins, data.opened) >= 100;
  let previous = count();
  let done = complete();
  return () => {
    if (done || previous === count()) return false;
    previous = count();
    done = complete();
    return done;
  };
}
