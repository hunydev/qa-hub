import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tokenize, chunkMarkdown, createKnowledge, knowledgeWarnings } from '../../runtime/lib/knowledge.js';
import { loadInstance } from '../../runtime/lib/instance.js';
import { huddleCopy, HARNESS } from '../helpers.js';

describe('tokenize', () => {
  test('ASCII words, camelCase and snake_case parts, stopwords dropped', () => {
    const t = tokenize('The formatTimeRange in booking_store');
    assert.ok(t.includes('formattimerange'));
    assert.ok(t.includes('format') && t.includes('time') && t.includes('range'));
    assert.ok(t.includes('booking_store') && t.includes('booking') && t.includes('store'));
    assert.ok(!t.includes('the'));
  });

  test('Korean is indexed as character bigrams, so particles still match', () => {
    assert.deepEqual(tokenize('예약이'), ['예약', '약이']);
    assert.ok(tokenize('예약을 했는데').includes('예약'));
    assert.deepEqual(tokenize('방'), ['방']);
  });

  test('full-width characters are normalized', () => {
    assert.ok(tokenize('ＡＰＩ').includes('api'));
  });
});

describe('chunkMarkdown', () => {
  test('titles follow the heading path', () => {
    const chunks = chunkMarkdown('# FAQ\n\nintro\n\n## Login\n\nno password\n\n### Detail\n\nmore\n\n## Rooms\n\nlist', 'faq');
    assert.deepEqual(chunks.map((c) => c.title), ['faq › FAQ', 'faq › FAQ › Login', 'faq › FAQ › Login › Detail', 'faq › FAQ › Rooms']);
    assert.match(chunks[1].text, /no password/);
  });

  test('a "#" line inside a code fence is not a heading', () => {
    const chunks = chunkMarkdown('## Run\n\n```bash\n# not a heading\nnpm run dev\n```\n', 'guide');
    assert.equal(chunks.length, 1);
    assert.match(chunks[0].text, /# not a heading/);
  });

  test('long sections are split at paragraph boundaries', () => {
    const para = 'x'.repeat(500);
    const chunks = chunkMarkdown(`## Long\n\n${[para, para, para, para].join('\n\n')}`, 'spec');
    assert.ok(chunks.length >= 2);
    for (const c of chunks) assert.ok(c.text.length <= 1300, `chunk of ${c.text.length} chars`);
  });
});

describe('knowledge base on the Huddle example', () => {
  let copy;
  let inst;
  let kb;
  before(async () => {
    copy = huddleCopy();
    inst = await loadInstance(copy.dir);
    kb = createKnowledge(inst);
  });
  after(() => copy.cleanup());

  test('indexes every source', async () => {
    const s = await kb.stats();
    for (const src of ['spec', 'guide', 'case', 'faq', 'known-issues', 'codemap', 'context', 'area']) {
      assert.ok(s.bySource[src] > 0, `no chunks from ${src}`);
    }
  });

  test('a tester question finds the FAQ entry first', async () => {
    const [top] = await kb.search('예약해 둔 게 다 없어졌어요');
    assert.equal(top.source, 'faq');
    assert.ok(top.coverage > 0 && top.coverage <= 1);
  });

  test('the sources filter limits results', async () => {
    const hits = await kb.search('예약', { sources: ['case'], k: 10 });
    assert.ok(hits.length > 0);
    assert.ok(hits.every((h) => h.source === 'case'));
  });

  test('a query with no known words returns nothing', async () => {
    assert.deepEqual(await kb.search('zzqqxx'), []);
    assert.deepEqual(await kb.search('  '), []);
  });

  test('decisions are appended without the tester name and found again', async () => {
    const q = { id: 'q-test1', tester: '박테스터', question: '토요일(주말) 날짜로도 예약이 되는데 의도된 동작인가요?',
      context: '박테스터가 토요일 예약이 된다고 보고함' };
    await kb.appendDecision(q, { decision: 'undecided', note: '주말 규칙은 기획 결정 필요', decidedBy: 'agent' });
    const md = readFileSync(join(copy.dir, 'knowledge', 'decisions.md'), 'utf8');
    assert.match(md, /^# Supervisor decisions/);
    assert.match(md, /decision: \*\*undecided\*\*/);
    assert.ok(!md.includes('박테스터'), 'tester name must not be stored');

    const same = await kb.search('주말 예약이 되는데 의도된 건가요?', { sources: ['decisions'] });
    assert.ok(same[0]?.coverage >= 0.5, `similar question coverage ${same[0]?.coverage}`);
    const other = await kb.search('지난 시간으로 예약이 돼요', { sources: ['decisions'] });
    assert.ok(!other.length || other[0].coverage < 0.5, `unrelated question coverage ${other[0]?.coverage}`);
  });

  test('the index is rebuilt when a file changes', async () => {
    const faq = join(copy.dir, 'knowledge', 'faq.md');
    writeFileSync(faq, `${readFileSync(faq, 'utf8')}\n\n## 프린터는 어디 있나요?\n\n7층 탕비실 옆에 있어요.\n`);
    const later = new Date(Date.now() + 5000);
    utimesSync(faq, later, later);
    const [top] = await kb.search('프린터 어디');
    assert.match(top.text, /탕비실/);
  });
});

describe('knowledgeWarnings', () => {
  test('the Huddle example is complete', async () => {
    const copy = huddleCopy();
    try {
      assert.deepEqual(knowledgeWarnings(await loadInstance(copy.dir)), []);
    } finally {
      copy.cleanup();
    }
  });

  test('the init template is flagged until filled in', () => {
    const tpl = { config: { content: {} }, path: (p) => join(HARNESS, 'templates', 'instance', p) };
    const w = knowledgeWarnings(tpl);
    for (const f of ['faq.md', 'known-issues.md', 'codemap.md']) {
      assert.ok(w.some((x) => x.includes(f) && x.includes('placeholders')), `${f} placeholders not flagged`);
    }
  });

  test('missing files are flagged', () => {
    const none = { config: { content: {} }, path: (p) => join(HARNESS, 'no-such-dir', p) };
    assert.equal(knowledgeWarnings(none).length, 3);
  });
});
