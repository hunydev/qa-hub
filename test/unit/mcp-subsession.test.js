// The sub-session MCP server against a stub of the serve control API: argument checks and tester identity.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { huddleCopy, HARNESS } from '../helpers.js';

describe('sub-session MCP server', () => {
  let copy;
  let server;
  let client;
  const calls = [];
  const replies = {
    '/tickets/create': () => ({ key: 'QA-7', title: '[QA] t' }),
    '/questions/ask': (b) => (b.force ? { id: 'q-new' } : { similar: [{ title: 'decisions › 주말', text: '- decision: **undecided**' }] }),
    '/knowledge/search': () => [],
    '/knowledge/gap': () => ({ ok: true }),
  };

  before(async () => {
    copy = huddleCopy();
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        if (req.headers['x-control-token'] !== 'test-token') return res.writeHead(401).end('{}');
        const body = JSON.parse(raw || '{}');
        calls.push({ path: req.url, body });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify((replies[req.url] ?? (() => ({ ok: true })))(body)));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    mkdirSync(join(copy.dir, 'state'), { recursive: true });
    writeFileSync(join(copy.dir, 'state', 'control.json'),
      JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, token: 'test-token' }));
    client = new Client({ name: 'test', version: '0' });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [join(HARNESS, 'runtime', 'mcp', 'subsession.js')],
      env: { ...process.env, QA_HUB_INSTANCE: copy.dir, QA_CLIENT_ID: 'sim-park-0001', QA_TESTER: '박테스터' },
    }));
  });
  after(async () => {
    await client?.close();
    server?.close();
    copy?.cleanup();
  });
  const call = (name, args) => client.callTool({ name, arguments: args });
  const ticket = { title: '시간이 9시간 빠름', area: 'area:today', severity: 'severity:high', steps: '1. 14:00 예약', expected: '14:00', actual: '05:00' };

  test('lists the tools serve allows, with the instance areas as an enum', async () => {
    const { tools } = await client.listTools();
    const { SUB_TOOLS } = await import('../../runtime/serve.js');
    assert.deepEqual(tools.map((t) => t.name).sort(), [...SUB_TOOLS].sort());
    const area = tools.find((t) => t.name === 'create_ticket').inputSchema.properties.area;
    assert.ok(area.enum.includes('area:today') && area.enum.includes('area:other'));
  });

  test('a ticket without severity is refused before reaching serve', async () => {
    const before = calls.length;
    const { severity, ...rest } = ticket;
    const r = await call('create_ticket', rest);
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /"severity" is required/);
    assert.equal(calls.length, before);
  });

  test('enum values and blank strings are checked', async () => {
    const r = await call('create_ticket', { ...ticket, area: 'area:nope', actual: '   ' });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /"area" must be one of area:login/);
    assert.match(r.content[0].text, /"actual" is required/);
  });

  test('the reporter comes from the connection, not from the model', async () => {
    const r = await call('create_ticket', { ...ticket, tester: '가짜이름', clientId: 'someone-else-01' });
    assert.ok(!r.isError, r.content[0].text);
    assert.match(r.content[0].text, /Created QA-7/);
    const sent = calls.findLast((c) => c.path === '/tickets/create').body;
    assert.equal(sent.tester, '박테스터');
    assert.equal(sent.clientId, 'sim-park-0001');
  });

  test('ask_supervisor returns similar past decisions instead of asking, unless forced', async () => {
    const r1 = await call('ask_supervisor', { question: '주말 예약이 되나요?', context: '명세에 없음' });
    assert.match(r1.content[0].text, /^Not sent\. The supervisor already decided/);
    assert.match(r1.content[0].text, /force: true/);
    const r2 = await call('ask_supervisor', { question: '주말 예약이 되나요?', context: '일요일은 다름', force: true });
    assert.match(r2.content[0].text, /Question q-new sent/);
  });

  test('a knowledge gap is sent with the connection identity', async () => {
    const r = await call('note_knowledge_gap', { question: '두 개 동시에 예약되나요?', answer: '네', tester: '가짜' });
    assert.match(r.content[0].text, /Noted for the FAQ/);
    const sent = calls.findLast((c) => c.path === '/knowledge/gap').body;
    assert.equal(sent.tester, '박테스터');
    assert.equal((await call('note_knowledge_gap', { question: '두 개?' })).isError, true, 'answer is required');
  });

  test('an empty knowledge search tells the model what to do next', async () => {
    const r = await call('search_knowledge', { query: '없는말' });
    assert.match(r.content[0].text, /Nothing in the knowledge base matches/);
  });
});
