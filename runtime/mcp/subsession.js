// MCP server for a sub-session (started by the runner for every tester turn).
// Thin client of the local runtime's control API. The tester identity comes from the environment, not from the model.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { loadInstance } from '../lib/instance.js';
import { controlClient } from '../lib/control.js';
import { fmtDateTime } from '../lib/time.js';

const CLIENT_ID = process.env.QA_CLIENT_ID;
const TESTER = process.env.QA_TESTER;
const inst = await loadInstance(process.env.QA_HUB_INSTANCE);
const ctl = await controlClient(inst);
const areas = inst.config.areas ?? [];
const who = { clientId: CLIENT_ID, tester: TESTER };

/** How to name a ticket to the tester: GitHub issues as #N, builtin tickets by key. The key stays the tool argument. */
const label = (t) => (/^gh-\d+$/.test(t.key) ? `#${t.key.slice(3)} (key ${t.key})` : t.key);
const text = (t) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) }] });
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });

const TOOLS = [
  {
    name: 'search_knowledge',
    description:
      'Search the QA knowledge base: spec, test cases, guide, FAQ, known issues, code map, and past supervisor decisions. ' +
      'Call this FIRST for every new report or question — it is faster than reading code and may already have the answer.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords from the report: feature, screen, symptom, UI text, error message' },
        sources: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional filter: spec, case, guide, faq, known-issues, codemap, decisions, area, context',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'note_knowledge_gap',
    description:
      'Record a tester QUESTION (not a bug report) that search_knowledge could not answer, after you answered it from the code or the spec. ' +
      'The developer adds it to the FAQ so the next tester gets the answer at once. Call it once, at the end of your turn.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The question in general words, without names (e.g. "Can I book two rooms at once?")' },
        answer: { type: 'string', description: 'The answer you gave the tester, in plain words' },
        found_in: { type: 'string', description: 'Where you found it (spec section or file)' },
      },
      required: ['question', 'answer'],
    },
  },
  {
    name: 'search_tickets',
    description: 'Search existing QA tickets. ALWAYS search (2–3 keyword variants) before creating a ticket to avoid duplicates.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Short symptom keywords. Empty = recent open tickets' },
        include_closed: { type: 'boolean' },
      },
    },
  },
  {
    name: 'get_ticket',
    description: 'Read one ticket with its recent comments.',
    inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
  },
  {
    name: 'create_ticket',
    description: 'File a new ticket. Only after search_tickets found no duplicate and you know steps, expected and actual result. The reporter is filled in automatically.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short, symptom-focused' },
        area: { type: 'string', enum: areas.map((a) => a.label), description: areas.map((a) => `${a.label}: ${a.name}`).join(' / ') },
        severity: {
          type: 'string',
          enum: ['severity:high', 'severity:medium', 'severity:low'],
          description: 'high: core feature broken, data loss, security / medium: wrong but has a workaround / low: cosmetic, wording',
        },
        test_case: { type: 'string', description: 'Related test case ID, if any' },
        steps: { type: 'string', description: 'Numbered steps to reproduce' },
        expected: { type: 'string', description: 'Expected result, citing the spec' },
        actual: { type: 'string' },
        environment: { type: 'string' },
        screenshot_urls: { type: 'array', items: { type: 'string' }, description: 'Image URLs from the tester message' },
        agent_notes: { type: 'string', description: 'Suspected code location (file:line), likely cause, supervisor answer summary' },
        needs_spec: { type: 'boolean', description: 'true if the spec does not cover this and the supervisor said "undecided" or did not answer' },
      },
      required: ['title', 'area', 'severity', 'steps', 'expected', 'actual'],
    },
  },
  {
    name: 'comment_ticket',
    description: "Add this tester's reproduction to an existing ticket (duplicate report).",
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        comment: { type: 'string', description: 'What this report adds: conditions, variations' },
        screenshot_urls: { type: 'array', items: { type: 'string' } },
      },
      required: ['key', 'comment'],
    },
  },
  {
    name: 'ask_supervisor',
    description:
      'Ask the developer\'s agent (supervisor) a question the spec and code cannot answer — REQUIRED when the reported behavior is not covered by the spec. ' +
      'The answer is NOT returned now: tell the tester you are checking, then end your turn. You will get a "[Supervisor answer …]" message later.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'One or two sentences: is this intended? should it be blocked?' },
        context: { type: 'string', description: 'Report summary, what you checked in the spec, what you found in code (file:line)' },
        force: { type: 'boolean', description: 'Send even though similar past decisions were found (they did not answer this case)' },
      },
      required: ['question', 'context'],
    },
  },
  {
    name: 'report_verification',
    description: 'Record the tester\'s re-verification of a fixed ticket (after a "[Re-verify request …]").',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        fixed: { type: 'boolean', description: 'true if the problem no longer happens' },
        note: { type: 'string', description: 'What the tester did and saw' },
      },
      required: ['key', 'fixed'],
    },
  },
];

const handlers = {
  async search_knowledge(a) {
    const hits = await ctl.post('/knowledge/search', a);
    if (!hits.length) return text(`Nothing in the knowledge base matches "${a.query}". Try other words, or check the code.`);
    return text(hits.map((h) => `### [${h.source}] ${h.title}  (${h.file})\n${h.text}`).join('\n\n'));
  },
  async note_knowledge_gap(a) {
    const r = await ctl.post('/knowledge/gap', { ...a, ...who });
    return text(r.ok ? 'Noted for the FAQ. Do not mention this to the tester.' : 'Not noted: the question was empty.');
  },
  async search_tickets(a) {
    const list = await ctl.post('/tickets/search', a);
    if (!list.length) return text(a.query ? `No tickets match "${a.query}".` : 'No open tickets.');
    return text(list.map((t) => `${label(t)} [${t.state}] ${t.title}${t.caseId ? ` (${t.caseId})` : ''}`).join('\n'));
  },
  async get_ticket(a) {
    const t = await ctl.post('/tickets/get', a);
    const comments = (t.comments ?? []).map((c) => `--- ${c.author ?? ''} ${fmtDateTime(c.createdAt)}\n${c.body}`).join('\n');
    return text(`${label(t)} [${t.state}] ${t.title}\n\n${t.body ?? ''}\n${comments}`);
  },
  async create_ticket(a) {
    const t = await ctl.post('/tickets/create', { ...a, ...who });
    return text(`Created ${label(t)}: ${t.title}${t.url ? `\n${t.url}` : ''}`);
  },
  async comment_ticket(a) {
    await ctl.post('/tickets/comment', { ...a, ...who });
    return text(`Added this report to ${a.key}.`);
  },
  async ask_supervisor(a) {
    const r = await ctl.post('/questions/ask', { ...a, ...who });
    if (r.similar) {
      return text('Not sent. The supervisor already decided similar questions:\n\n' +
        r.similar.map((h) => `### ${h.title}\n${h.text}`).join('\n\n') +
        '\n\nIf one of these covers this report, act on it now (cite it in agent_notes) and do not ask again. ' +
        'If none fits, call ask_supervisor again with force: true and say in context why they do not apply.');
    }
    return text(`Question ${r.id} sent to the supervisor. Tell the tester you are checking with the developer and will follow up here, then end your turn.`);
  },
  async report_verification(a) {
    await ctl.post('/tickets/verify', { ...a, ...who });
    return text(`Recorded: ${a.key} ${a.fixed ? 'verified as fixed' : 'still failing (reopened)'}.`);
  },
};

/** Clients do not always enforce inputSchema — check required fields and enums so the model can retry. */
function invalidArgs(name, args) {
  const schema = TOOLS.find((t) => t.name === name)?.inputSchema ?? {};
  const problems = [];
  for (const k of schema.required ?? []) {
    const v = args[k];
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) problems.push(`"${k}" is required`);
  }
  for (const [k, p] of Object.entries(schema.properties ?? {})) {
    if (p.enum && args[k] !== undefined && args[k] !== null && !p.enum.includes(args[k])) {
      problems.push(`"${k}" must be one of ${p.enum.join(', ')}`);
    }
  }
  return problems.length ? `Not done — fix the arguments and call ${name} again: ${problems.join('; ')}.` : null;
}

const server = new Server({ name: 'qa', version: '0.1.12' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const h = handlers[req.params.name];
  if (!h) return fail(`unknown tool ${req.params.name}`);
  const problem = invalidArgs(req.params.name, req.params.arguments ?? {});
  if (problem) return fail(problem);
  try {
    return await h(req.params.arguments ?? {});
  } catch (err) {
    return fail(`failed: ${err.message}`);
  }
});
await server.connect(new StdioServerTransport());
