#!/usr/bin/env node
// Stand-in for `claude -p` in the end-to-end test (no model, no API key).
// Speaks the stream-json output the claude runner parses and drives the qa MCP tools by keywords in the message:
//
//   FAQ <words>        search_knowledge → "FAQ <source of the top hit>"
//   QUESTION <words>   search_knowledge + note_knowledge_gap → "ANSWERED gap noted"
//   BUG <words>        search_tickets + create_ticket (with the attached image URLs) → tool text + "IMAGES <n>"
//   BADARGS            create_ticket without severity → tool error text
//   ASK <question>     ask_supervisor → tool text
//   VERIFY <key>       report_verification fixed=true → tool text
//   [Supervisor answer …]   create_ticket needs_spec → "NEEDS-SPEC <key>"
//   [Re-verify request KEY] → "RECHECK KEY"
//
// It also refuses to run without the safety flags the runner must pass.
import { readFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const argv = process.argv.slice(2);
if (argv[0] === '--version') {
  console.log('0.0.0 (fake-claude)');
  process.exit(0);
}
if (argv[0] === 'auth' && argv[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'fake' }));
  process.exit(0);
}

const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
const sessionId = opt('--resume') ?? opt('--session-id') ?? randomUUID();
const out = (ev) => process.stdout.write(`${JSON.stringify(ev)}\n`);
const finish = (result, isError = false) => {
  out({ type: 'result', is_error: isError, result, session_id: sessionId });
  process.exit(0);
};

const required = ['-p', '--strict-mcp-config', '--mcp-config', '--disallowedTools', '--permission-mode'];
const missing = required.filter((k) => !argv.includes(k));
if (missing.length) finish(`runner did not pass ${missing.join(', ')}`, true);
if (opt('--permission-mode') !== 'dontAsk' || !opt('--disallowedTools').split(',').includes('Bash')) {
  finish('runner must block Bash and use --permission-mode dontAsk', true);
}
if (!opt('--disallowedTools').split(',').some((r) => /^Read\(\/\/[^)]*\/secrets\.json\)$/.test(r))) {
  finish('runner must deny reading the instance secrets by absolute path (Read(//…/secrets.json))', true);
}
const allow = opt('--allowedTools').split(',');
if (allow.some((r) => ['Read', 'Grep', 'Glob'].includes(r)) || !allow.includes('Read(./**)')) {
  finish('runner must limit Read/Grep/Glob to the project (Read(./**)); a bare "Read" reads the whole PC', true);
}

let message = '';
for await (const c of process.stdin) message += c;
// load tests: pretend to think like a real model
if (Number(process.env.FAKE_CLAUDE_DELAY_MS) > 0) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CLAUDE_DELAY_MS)));

const conf = JSON.parse(readFileSync(opt('--mcp-config'), 'utf8')).mcpServers.qa;
const client = new Client({ name: 'fake-claude', version: '0' });
await client.connect(new StdioClientTransport({ command: conf.command, args: conf.args, env: { ...process.env, ...conf.env } }));
const tool = async (name, args) => {
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: `mcp__qa__${name}`, input: args }] } });
  const r = await client.callTool({ name, arguments: args });
  return { error: Boolean(r.isError), text: r.content.map((c) => c.text).join('\n') };
};

const said = (message.match(/^\[Tester: [^\]]*\]\n([\s\S]*?)(?:\n\nImages the tester attached|\n\nAttached images|$)/) ?? [])[1] ?? '';
const urls = [...message.matchAll(/- image \d+: (\S+)/g)].map((m) => m[1]);
const files = message.split('Attached images (open them with Read):\n')[1]?.split('\n').map((l) => l.replace(/^- /, '').trim()).filter(Boolean) ?? [];
let reply = 'OK';

if (message.startsWith('[Supervisor answer')) {
  const decision = message.match(/^Decision: (\w+)/m)?.[1];
  const t = await tool('create_ticket', {
    title: '주말 예약 허용 여부 확인 필요', area: 'area:booking', severity: 'severity:low', steps: '1. 토요일 예약',
    expected: '명세에 없음', actual: '예약됨', needs_spec: decision === 'undecided', agent_notes: `supervisor: ${decision}`,
  });
  reply = `NEEDS-SPEC ${t.text.match(/QA-\d+/)?.[0]}`;
} else if (message.startsWith('[Re-verify request')) {
  reply = `RECHECK ${message.match(/QA-\d+/)?.[0]}`;
} else if (said.startsWith('FAQ')) {
  const r = await tool('search_knowledge', { query: said.slice(3) });
  reply = `FAQ ${r.text.match(/^### \[([\w-]+)\]/)?.[1] ?? 'none'}`;
} else if (said.startsWith('QUESTION')) {
  const question = said.slice(8).trim();
  await tool('search_knowledge', { query: question });
  const r = await tool('note_knowledge_gap', { question, answer: '네, 회의실마다 따로 예약하면 돼요.', found_in: 'spec F3' });
  reply = `ANSWERED ${r.error ? 'gap not noted' : 'gap noted'}`;
} else if (said.startsWith('BUG')) {
  await tool('search_tickets', { query: said.slice(3).trim() });
  const t = await tool('create_ticket', {
    title: said.slice(3).trim(), area: 'area:today', severity: 'severity:high', test_case: 'TC-03',
    steps: '1. 14:00 예약', expected: '14:00', actual: '05:00', screenshot_urls: urls, agent_notes: 'time.js formatTimeRange',
  });
  reply = `${t.text}\nIMAGES ${files.filter((f) => existsSync(f)).length}`;
} else if (said.startsWith('BADARGS')) {
  const t = await tool('create_ticket', { title: 'x', area: 'area:today', steps: '1', expected: '2', actual: '3' });
  reply = t.text;
} else if (said.startsWith('ASK')) {
  reply = (await tool('ask_supervisor', { question: said.slice(3).trim(), context: '명세에 주말 규칙이 없음' })).text;
} else if (said.startsWith('VERIFY')) {
  const key = said.match(/QA-\d+/)?.[0];
  reply = (await tool('report_verification', { key, fixed: true, note: '다시 해 보니 정상' })).text;
}

await client.close();
finish(reply);
