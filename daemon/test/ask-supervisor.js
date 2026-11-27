// 서브 에이전트 대신 ask_supervisor 를 직접 불러 실제 감독 세션의 답을 받아 본다.
//   node test/ask-supervisor.js "<질문>" "<맥락>"
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { join } from 'node:path';
import { HERE } from '../lib.js';

const [question, context] = process.argv.slice(2);
const sub = new Client({ name: 'ask-test', version: '0' });
await sub.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [join(HERE, 'subagent-mcp.js')],
    env: { ...process.env, QA_CLIENT_ID: 'sim-ask-000000001', QA_TESTER: '질문테스트' },
  }),
);
const t0 = Date.now();
const r = await sub.callTool(
  { name: 'ask_supervisor', arguments: { question, context } },
  undefined,
  { timeout: 15 * 60 * 1000 },
);
console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`, r.isError ? '(에러)' : '', r.content[0].text);
await sub.close();
