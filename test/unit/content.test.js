import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadContent, lintContent, renderSubsessionPrompt } from '../../runtime/lib/content.js';
import { loadInstance } from '../../runtime/lib/instance.js';
import { huddleCopy } from '../helpers.js';

test('the Huddle example loads and lints clean', async () => {
  const copy = huddleCopy();
  try {
    const inst = await loadInstance(copy.dir);
    const c = await loadContent(inst);
    assert.equal(c.language, 'ko');
    assert.equal(c.cases.length, 9);
    assert.ok(c.areas.length >= 2);
    const { errors } = lintContent(c);
    assert.deepEqual(errors, []);
  } finally {
    copy.cleanup();
  }
});

test('lint catches duplicate case IDs and unknown areas', async () => {
  const copy = huddleCopy();
  try {
    const c = await loadContent(await loadInstance(copy.dir));
    c.cases.push({ ...c.cases[0] }, { ...c.cases[1], id: 'TC-99', area: 'area:nope' });
    const { errors } = lintContent(c);
    assert.ok(errors.some((e) => e.includes(`duplicate case id ${c.cases[0].id}`)), errors.join('\n'));
    assert.ok(errors.some((e) => e.includes('unknown area area:nope')), errors.join('\n'));
  } finally {
    copy.cleanup();
  }
});

test('the sub-session prompt has no unfilled {{placeholders}} for either runner', async () => {
  const copy = huddleCopy();
  try {
    const inst = await loadInstance(copy.dir);
    const c = await loadContent(inst);
    for (const runner of ['claude', 'codex']) {
      const p = await renderSubsessionPrompt(inst, c, runner);
      assert.ok(!/\{\{[^}]+\}\}/.test(p), `unfilled placeholder for ${runner}: ${p.match(/\{\{[^}]+\}\}/)?.[0]}`);
      assert.match(p, /search_knowledge/);
      assert.match(p, /Huddle/);
    }
  } finally {
    copy.cleanup();
  }
});
