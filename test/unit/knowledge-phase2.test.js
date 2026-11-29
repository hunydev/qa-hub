// Aliases, knowledge gaps, decisions → spec/FAQ/known issues.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAliases, parseDecisions, createKnowledge, knowledgeWarnings } from '../../runtime/lib/knowledge.js';
import { loadInstance } from '../../runtime/lib/instance.js';
import { huddleCopy } from '../helpers.js';

const WEEKEND = { id: 'q-weekend1', tester: '최테스터', question: '토요일(주말) 날짜로도 예약이 가능한데, 이것이 의도된 동작인가요? 주말 예약을 막아야 하나요?',
  context: '최테스터: 명세에 요일 제한 없음' };

let copy;
let inst;
let kb;
beforeEach(async () => {
  copy = huddleCopy();
  inst = await loadInstance(copy.dir);
  kb = createKnowledge(inst);
});
afterEach(() => copy.cleanup());

describe('aliases', () => {
  test('list and map forms; single words and blanks are dropped', () => {
    assert.deepEqual(parseAliases('- [주말, 토요일, 일요일]\n- [혼자]\n- [a, " ", b, a]\n'), [['주말', '토요일', '일요일'], ['a', 'b']]);
    assert.deepEqual(parseAliases('주말: [토요일, 일요일]\nlogin: sign in\n'), [['주말', '토요일', '일요일'], ['login', 'sign in']]);
    assert.deepEqual(parseAliases('# only comments\n'), []);
    assert.throws(() => parseAliases('- 주말\n'), /must be a list/);
  });

  test('a broken aliases.yml is reported, not fatal', async () => {
    writeFileSync(join(copy.dir, 'knowledge', 'aliases.yml'), '- 주말\n');
    assert.ok(knowledgeWarnings(inst).some((w) => w.includes('aliases.yml is ignored')));
    assert.ok((await kb.search('예약')).length > 0);
  });

  test('a word from a group matches text that uses another word of the group', async () => {
    await kb.appendDecision(WEEKEND, { decision: 'undecided', note: '기획 결정 필요' });
    const ask = async (q) => (await kb.search(q, { sources: ['decisions'], k: 1 }))[0]?.coverage ?? 0;
    const sunday = '일요일에도 예약이 되는데 의도된 동작인가요?';
    const holiday = '공휴일에 예약해도 되나요?';
    const unrelated = '참석 인원을 0명으로 해도 예약이 돼요';
    const withAliases = [await ask(sunday), await ask(holiday), await ask(unrelated)];
    renameSync(join(copy.dir, 'knowledge', 'aliases.yml'), join(copy.dir, 'knowledge', 'aliases.off'));
    const without = [await ask(sunday), await ask(holiday), await ask(unrelated)];
    assert.ok(withAliases[0] > without[0], `sunday ${without[0]} → ${withAliases[0]}`);
    assert.ok(withAliases[1] > without[1] + 0.2, `holiday ${without[1]} → ${withAliases[1]}`);
    assert.equal(withAliases[2], without[2], 'unrelated questions are not affected');
    assert.ok(withAliases[2] < 0.5);
  });

  test('stats count the groups', async () => {
    assert.ok((await kb.stats()).aliasGroups >= 5);
  });
});

describe('knowledge gaps', () => {
  test('similar questions are grouped, most frequent first, with the latest answer; names are removed', async () => {
    assert.equal(await kb.addGap({ question: '회의실을 두 개 동시에 예약할 수 있나요?', answer: '네, 따로 예약하면 돼요.' }), true);
    assert.equal(await kb.addGap({ question: '주차 등록은 어떻게 해요?', answer: '이번 테스트 범위가 아니에요.' }), true);
    assert.equal(await kb.addGap({ question: '박테스터: 회의실 두 개를 동시에 예약할 수 있나요', answer: '네, 각각 예약하면 됩니다.', foundIn: 'spec F3', tester: '박테스터' }), true);
    assert.equal(await kb.addGap({ question: '   ', answer: 'x' }), false);
    const gaps = await kb.gaps();
    assert.equal(gaps.length, 2);
    assert.equal(gaps[0].count, 2);
    assert.equal(gaps[0].answer, '네, 각각 예약하면 됩니다.');
    assert.equal(gaps[0].foundIn, 'spec F3');
    assert.ok(!gaps[0].question.includes('박테스터'));
    assert.equal(gaps[1].count, 1);
  });

  test('clear empties the list', async () => {
    await kb.addGap({ question: '프린터는 어디 있나요?', answer: '7층' });
    await kb.clearGaps();
    assert.deepEqual(await kb.gaps(), []);
  });
});

describe('decisions and promote', () => {
  test('decisions are listed with their id, decision and note', async () => {
    await kb.appendDecision(WEEKEND, { decision: 'undecided', note: '기획 결정 필요' });
    await kb.appendDecision({ id: 'q-past2', question: '지난 날짜 예약이 돼요', context: '' }, { decision: 'bug', note: '막아야 함' });
    const list = await kb.decisions();
    assert.deepEqual(list.map((d) => [d.id, d.decision, d.note]), [['q-weekend1', 'undecided', '기획 결정 필요'], ['q-past2', 'bug', '막아야 함']]);
    assert.ok(!JSON.stringify(list).includes('최테스터'));
  });

  test('promote to spec: rule under "QA 중 정한 규칙", entry moved to the archive', async () => {
    await kb.appendDecision(WEEKEND, { decision: 'intended', note: '주말 예약 허용' });
    await kb.appendDecision({ id: 'q-past2', question: '지난 날짜 예약이 돼요' }, { decision: 'bug', note: '막아야 함' });
    const r = await kb.promote('q-weekend1', { to: 'spec', text: '주말·공휴일에도 예약할 수 있다' });
    assert.equal(r.file, '.qa-hub/spec.md');
    const spec = readFileSync(join(copy.dir, 'spec.md'), 'utf8');
    assert.match(spec, /\n## QA 중 정한 규칙\n\n- 주말·공휴일에도 예약할 수 있다 \(q-weekend1\)\n$/);
    assert.match(spec, /^# Huddle 기능 명세/, 'the rest of the spec is kept');

    await kb.promote('q-past2', { to: 'spec', text: '지난 시간은 예약할 수 없다' });
    const spec2 = readFileSync(join(copy.dir, 'spec.md'), 'utf8');
    assert.equal(spec2.match(/## QA 중 정한 규칙/g).length, 1, 'one section');
    assert.match(spec2, /- 주말·공휴일에도 예약할 수 있다 \(q-weekend1\)\n- 지난 시간은 예약할 수 없다 \(q-past2\)\n$/);

    assert.deepEqual(await kb.decisions(), []);
    const archive = readFileSync(join(copy.dir, 'decisions-archive.md'), 'utf8');
    assert.match(archive, /q-weekend1[\s\S]*- promoted: spec/);
    assert.match(archive, /q-past2[\s\S]*- promoted: spec/);
    assert.match(readFileSync(join(copy.dir, 'knowledge', 'decisions.md'), 'utf8'), /^# Supervisor decisions/);
  });

  test('promote to faq and known-issues; the new text is searchable', async () => {
    await kb.appendDecision(WEEKEND, { decision: 'intended', note: '주말 예약 허용' });
    await kb.appendDecision({ id: 'q-booth', question: '폰부스에 2명 예약이 안 돼요' }, { decision: 'intended', note: '1인 전용' });
    await kb.promote('q-weekend1', { to: 'faq', text: '네, 주말에도 예약할 수 있어요.' });
    await kb.promote('q-booth', { to: 'known-issues' });
    assert.match(readFileSync(join(copy.dir, 'knowledge', 'faq.md'), 'utf8'), /## 토요일\(주말\)[^\n]*\n\n네, 주말에도 예약할 수 있어요\.\n$/);
    const ki = readFileSync(join(copy.dir, 'knowledge', 'known-issues.md'), 'utf8');
    assert.match(ki, /## QA 중 정한 동작\n\n- 폰부스에 2명 예약이 안 돼요 → intended \(1인 전용\) \(q-booth\)\n$/);
    const [top] = await kb.search('주말에도 예약할 수 있나요');
    assert.equal(top.source, 'faq');
  });

  test('promote refuses unknown ids and targets', async () => {
    await assert.rejects(kb.promote('q-none', { to: 'spec' }), /does not exist yet/);
    await kb.appendDecision(WEEKEND, { decision: 'intended' });
    await assert.rejects(kb.promote('q-none', { to: 'spec' }), /no decision q-none/);
    await assert.rejects(kb.promote('q-weekend1', { to: 'readme' }), /--to must be one of/);
    assert.ok(!existsSync(join(copy.dir, 'decisions-archive.md')));
  });

  test('parseDecisions keeps the header and each entry', () => {
    const { head, entries } = parseDecisions('# Supervisor decisions\n\nintro\n\n## A?\n\n- decision: **bug** (agent, 2026-11-29, q-a)\n- note: n\n\n## B?\n\n- decision: **intended** (human, 2026-11-30, q-b)\n- note: -\n');
    assert.equal(head, '# Supervisor decisions\n\nintro');
    assert.deepEqual(entries.map((e) => [e.id, e.question, e.decision, e.decidedBy]), [['q-a', 'A?', 'bug', 'agent'], ['q-b', 'B?', 'intended', 'human']]);
  });
});

describe('ranking tickets (search_tickets on the builtin tracker)', () => {
  test('a reworded report finds its ticket by words, not by one substring', async () => {
    const tickets = [
      { key: 'QA-1', text: "[QA] 연달아 붙은 예약(10:00–11:00 다음 11:00–12:00)이 '이미 예약된 시간'으로 막힘\n회의실 A에서 끝 시각과 시작 시각이 같으면 거부됨" },
      { key: 'QA-2', text: '[QA] 예약 시간이 9시간 앞당겨져 표시됨 (14:00→05:00)\n오늘의 예약 현황' },
      { key: 'QA-3', text: '[QA] 회의 제목을 비워도 예약이 생성됨' },
    ];
    const [top] = await kb.rankDocs('회의실 B 9시~10시 다음 10시~11시 예약이 막혀요 이미 예약된 시간', tickets);
    assert.equal(top.doc.key, 'QA-1');
    const [title] = await kb.rankDocs('제목 없이 예약', tickets);
    assert.equal(title.doc.key, 'QA-3');
    assert.deepEqual(await kb.rankDocs('   ', tickets), []);
  });
});
