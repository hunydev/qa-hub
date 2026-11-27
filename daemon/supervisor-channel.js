// 감독 세션용 채널 MCP 서버
//
// 대화형 claude 세션(감독)에 붙는다. 데몬에서 서브 에이전트 질문이 오면
// notifications/claude/channel 로 세션에 밀어 넣고, 감독은 reply 도구로 답한다.
// 그 사이에도 사용자는 같은 세션에서 평소처럼 대화할 수 있다.
//
// 실행 (모노레포 폴더에서):
//   claude --mcp-config <qa-hub>/daemon/.data/supervisor.mcp.json \
//          --dangerously-load-development-channels server:qa-supervisor
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { readControl, control } from './lib.js';

const INSTRUCTIONS = `QA 허브 채널입니다. 사내 테스터의 제보를 받는 서브 에이전트(Haiku)가 스스로 판단하기 어려운 것을 물어보면
<channel source="qa-supervisor" kind="question" request_id="..." tester="..."> 로 도착합니다.
- 당신은 이 모노레포의 담당 개발 에이전트(감독)입니다. 코드·문서·지금까지의 작업 맥락을 확인해서
  reply 도구에 request_id 와 함께 간결한 답(3~6문장)을 보내세요. 답은 서브 에이전트를 거쳐 테스터에게 전해질 수 있으니
  비밀값·내부 일정 같은 민감한 정보는 빼세요.
- kind="fyi" 는 이슈 등록 알림입니다. 답할 필요는 없고 사용자에게 한 줄로 알려 주세요.
- 사용자(개발자)와 하던 대화가 우선입니다. 질문은 하던 일의 사이에 처리하고, 처리했다고 사용자에게 한 줄로 알려 주세요.
- 놓친 질문이 있는지 보려면 list_pending 도구를 쓰세요.`;

const server = new Server(
  { name: 'qa-supervisor', version: '0.1.0' },
  { capabilities: { experimental: { 'claude/channel': {} }, tools: {} }, instructions: INSTRUCTIONS },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'reply',
      description: '서브 에이전트의 질문에 답한다.',
      inputSchema: {
        type: 'object',
        properties: {
          request_id: { type: 'string', description: '채널 메시지의 request_id' },
          answer: { type: 'string', description: '답변 (서브 에이전트가 테스터에게 전달할 수 있음)' },
        },
        required: ['request_id', 'answer'],
      },
    },
    {
      name: 'list_pending',
      description: '아직 답하지 않은 서브 에이전트 질문 목록',
      inputSchema: { type: 'object', properties: {} },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const a = req.params.arguments ?? {};
  try {
    if (req.params.name === 'reply') {
      await control('/supervisor/answer', { id: a.request_id, answer: a.answer });
      return { content: [{ type: 'text', text: `request_id ${a.request_id} 답변을 전달했습니다.` }] };
    }
    if (req.params.name === 'list_pending') {
      const list = await control('/supervisor/pending', undefined, { method: 'GET' });
      const t = list.length
        ? list.map((p) => `- ${p.id} (${p.tester}, ${p.at.slice(11, 16)}) ${p.question}\n  맥락: ${p.context}`).join('\n')
        : '대기 중인 질문이 없습니다.';
      return { content: [{ type: 'text', text: t }] };
    }
    return { content: [{ type: 'text', text: '알 수 없는 도구' }], isError: true };
  } catch (err) {
    return { content: [{ type: 'text', text: `실패: ${err.message}` }], isError: true };
  }
});

await server.connect(new StdioServerTransport());

// 데몬의 SSE를 구독해 채널 알림으로 바꾼다. 데몬이 꺼져 있으면 계속 다시 시도한다.
async function subscribe() {
  for (;;) {
    try {
      const c = await readControl();
      const res = await fetch(`${c.url}/supervisor/events`, { headers: { 'x-control-token': c.token } });
      if (!res.ok) throw new Error(`events ${res.status}`);
      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const line = block.split('\n').find((l) => l.startsWith('data: '));
          if (line) await forward(JSON.parse(line.slice(6)));
        }
      }
    } catch {
      /* 데몬이 아직 없거나 끊김 */
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function forward(ev) {
  if (ev.kind === 'question') {
    await server.notification({
      method: 'notifications/claude/channel',
      params: {
        content: `서브 에이전트 질문 (테스터: ${ev.tester})\n\n질문: ${ev.question}\n\n맥락: ${ev.context}`,
        meta: { kind: 'question', request_id: ev.id, tester: ev.tester },
      },
    });
  } else if (ev.kind === 'fyi') {
    await server.notification({
      method: 'notifications/claude/channel',
      params: { content: ev.text, meta: { kind: 'fyi', issue: ev.issue } },
    });
  }
}

subscribe();
