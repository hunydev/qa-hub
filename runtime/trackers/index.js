import { builtinTracker } from './builtin.js';
import { githubTracker } from './github.js';

export function createTracker(inst, api) {
  const type = inst.config.tracker?.type ?? 'builtin';
  if (type === 'github') return githubTracker(inst, api);
  if (type === 'builtin') return builtinTracker(api);
  throw new Error(`unknown tracker.type "${type}" (github | builtin)`);
}
