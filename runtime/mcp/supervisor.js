// MCP server for the supervisor (the developer's agent), for agents that prefer tools over shell commands.
//   claude mcp add qa-hub -- node <harness>/runtime/cli.js mcp supervisor --instance <project>/.qa-hub
//   codex:  [mcp_servers.qa-hub] command = "node", args = ["<harness>/runtime/cli.js", "mcp", "supervisor", "--instance", "..."]
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { controlClient } from '../lib/control.js';
import { waitForEvents, describe } from '../lib/watch.js';
import { summarize } from '../lib/report.js';

export async function supervisorMcp(inst) {
  const text = (t) => ({ content: [{ type: 'text', text: t }] });
  const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });

  const tools = [
    {
      name: 'qa_wait_for_event',
      description:
        'Wait for the next QA event (sub-session question, new ticket, re-verification). Returns immediately if events are pending. ' +
        'Use in a loop when your agent cannot be woken by background processes.',
      inputSchema: { type: 'object', properties: { timeout_sec: { type: 'integer', description: 'Max wait (default 600)' } } },
    },
    { name: 'qa_list_questions', description: 'Open questions from sub-sessions waiting for your decision.', inputSchema: { type: 'object', properties: {} } },
    {
      name: 'qa_answer',
      description: 'Answer a sub-session question. The sub-session resumes and handles the tester. Ask the human developer first if you cannot decide.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          decision: { type: 'string', enum: ['intended', 'bug', 'undecided'] },
          note: { type: 'string', description: 'Explanation for the sub-session (not shown to the tester verbatim)' },
          tester_message: { type: 'string', description: 'Optional message to pass on to the tester' },
          decided_by: { type: 'string', enum: ['agent', 'human'], description: 'human if the developer decided' },
        },
        required: ['id', 'decision', 'note'],
      },
    },
    { name: 'qa_status', description: 'QA overview: testers, progress, open questions, tickets.', inputSchema: { type: 'object', properties: {} } },
    {
      name: 'qa_ticket_state',
      description: 'Change a ticket state. "fix-ready" asks the reporting tester to re-verify.',
      inputSchema: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          state: { type: 'string', enum: ['open', 'fix-ready', 'closed', 'reopened'] },
          note: { type: 'string', description: 'What changed (added as a ticket comment)' },
        },
        required: ['key', 'state'],
      },
    },
  ];

  const handlers = {
    async qa_wait_for_event(a) {
      const ctl = await controlClient(inst);
      const got = await waitForEvents(ctl, inst.state('watch-cursor-mcp.json'), { once: true, timeoutMs: (a.timeout_sec ?? 600) * 1000 });
      return text(got.length ? got.map(describe).join('\n\n') : 'No events (timeout). Call again to keep waiting.');
    },
    async qa_list_questions() {
      const ctl = await controlClient(inst);
      const list = await ctl.get('/questions');
      return text(list.length ? list.map((q) => describe({ kind: 'question', ...q })).join('\n\n') : 'No open questions.');
    },
    async qa_answer(a) {
      const ctl = await controlClient(inst);
      await ctl.post('/questions/answer', { id: a.id, decision: a.decision, note: a.note, testerMessage: a.tester_message, decidedBy: a.decided_by ?? 'agent' });
      return text(`Answered ${a.id}. The sub-session is resuming with the tester.`);
    },
    async qa_status() {
      const ctl = await controlClient(inst);
      return text(summarize(await ctl.get('/overview')));
    },
    async qa_ticket_state(a) {
      const ctl = await controlClient(inst);
      await ctl.post('/tickets/state', a);
      return text(`${a.key} → ${a.state}${a.state === 'fix-ready' ? ' (reporter will be asked to re-verify)' : ''}`);
    },
  };

  const server = new Server({ name: 'qa-hub', version: '0.1.12' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const h = handlers[req.params.name];
    if (!h) return fail(`unknown tool ${req.params.name}`);
    try {
      return await h(req.params.arguments ?? {});
    } catch (err) {
      return fail(err.message);
    }
  });
  await server.connect(new StdioServerTransport());
}
