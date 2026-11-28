import { claudeRunner } from './claude.js';
import { codexRunner } from './codex.js';

/** config.subsession: { runner: 'claude'|'codex', command?, model?, effort?, maxConcurrent? } */
export function createRunner(sub = {}) {
  const id = sub.runner ?? 'claude';
  if (id === 'claude') return claudeRunner(sub);
  if (id === 'codex') return codexRunner(sub);
  throw new Error(`unknown subsession.runner "${id}" (claude | codex)`);
}
