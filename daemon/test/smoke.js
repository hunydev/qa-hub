// 로컬 스모크 테스트: 데몬이 떠 있는 상태에서 실행한다.
//   1) 감독 채널 MCP 서버에 붙어 channel 알림을 기다린다
//   2) 서브 에이전트 MCP 서버로 search_issues, ask_supervisor 를 부른다
//   3) 감독 쪽에서 reply 로 답하면 ask_supervisor 결과에 답이 와야 한다
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { join } from 'node:path';
import { HERE } from '../lib.js';

const supervisor = new Client({ name: 'smoke-supervisor', version: '0' });
const notes = [];
supervisor.fallbackNotificationHandler = async (n) => {
  notes.push(n);
  if (n.method === 'notifications/claude/channel' && n.params.meta?.kind === 'question') {
    console.log('감독이 받은 채널 알림:', JSON.stringify(n.params));
    const r = await supervisor.callTool({
      name: 'reply',
      arguments: { request_id: n.params.meta.request_id, answer: '네, 연달아 붙은 예약은 허용이 의도입니다. 버그로 등록하세요.' },
    });
    console.log('reply 결과:', r.content[0].text);
  }
};
await supervisor.connect(new StdioClientTransport({ command: process.execPath, args: [join(HERE, 'supervisor-channel.js')] }));
const caps = supervisor.getServerCapabilities();
console.log('감독 채널 capabilities:', JSON.stringify(caps));
console.log('감독 채널 instructions 길이:', supervisor.getInstructions()?.length);

const sub = new Client({ name: 'smoke-sub', version: '0' });
await sub.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [join(HERE, 'subagent-mcp.js')],
    env: { ...process.env, QA_CLIENT_ID: 'smoke-client-0001', QA_TESTER: '스모크' },
  }),
);
const tools = await sub.listTools();
console.log('서브 에이전트 도구:', tools.tools.map((t) => t.name).join(', '));

const search = await sub.callTool({ name: 'search_issues', arguments: { query: '예약' } });
console.log('search_issues →', search.content[0].text);

await new Promise((r) => setTimeout(r, 1500)); // 채널 SSE 연결 대기
const ask = await sub.callTool({
  name: 'ask_supervisor',
  arguments: { question: '연속 예약(10-11, 11-12)이 거부되는 게 의도인가요?', context: 'features.md F3에는 허용이라고 되어 있음' },
});
console.log('ask_supervisor →', ask.content[0].text, ask.isError ? '(에러)' : '');

await sub.close();
await supervisor.close();
process.exit(ask.isError ? 1 : 0);
