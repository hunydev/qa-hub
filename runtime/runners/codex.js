// Sub-session runner: Codex CLI (codex exec / codex exec resume).
// Uses the operator's Codex login (ChatGPT) or API key.
//
// Notes from testing (codex-cli 0.169):
// - MCP tools need per-tool approval in exec mode: mcp_servers.<s>.tools.<t>.approval_mode="approve"
// - read-only sandbox blocks writes but not reads outside the project
// - instructions: the full intake prompt is sent as the first message of a new session (command lines are length
//   limited on Windows); developer_instructions only carries a short reminder
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolveCommand, run, deadline } from '../lib/util.js';

const toml = (v) => JSON.stringify(v); // a JSON string is a valid TOML basic string
const tomlTable = (obj) => `{${Object.entries(obj).map(([k, v]) => `${k}=${toml(String(v))}`).join(', ')}}`;

export function codexRunner(opts) {
  const command = opts.command ?? 'codex';
  return {
    id: 'codex',
    async check() {
      const version = (await run(command, ['--version'])).trim();
      // codex prints the login status to stderr
      const status = (await run(command, ['login', 'status'], { stderr: true }).catch((e) => e.message)).trim();
      return { ok: /logged in/i.test(status), version, detail: status };
    },

    async run(input) {
      const s = input.mcp.server;
      const conf = [
        `sandbox_mode="read-only"`,
        `developer_instructions=${toml('You are a QA intake agent. Follow the QA intake instructions from the first user message of this session. Never run shell commands that modify anything.')}`,
        `mcp_servers.${s}.command=${toml(input.mcp.command)}`,
        `mcp_servers.${s}.args=[${input.mcp.args.map(toml).join(', ')}]`,
        `mcp_servers.${s}.env=${tomlTable(input.mcp.env)}`,
        ...input.mcp.tools.map((t) => `mcp_servers.${s}.tools.${t}.approval_mode="approve"`),
        ...(opts.effort ? [`model_reasoning_effort=${toml(opts.effort)}`] : []),
      ].flatMap((c) => ['-c', c]);
      const common = ['--json', '--skip-git-repo-check', ...conf, ...(opts.model ? ['-m', opts.model] : []),
        ...input.images.flatMap((p) => ['-i', p])];

      let message = input.message;
      if (input.images.length) message += `\n\n(${input.images.length} image(s) attached to this message.)`;
      if (!input.sessionId) {
        const instructions = await readFile(input.systemPromptFile, 'utf8');
        message = `<qa-intake-instructions>\n${instructions}\n</qa-intake-instructions>\n\n${message}`;
      }
      const args = input.sessionId ? ['exec', 'resume', input.sessionId, ...common, '-'] : ['exec', ...common, '-C', input.cwd, '-'];

      const [file, pre] = resolveCommand(command);
      return new Promise((resolve, reject) => {
        const child = spawn(file, [...pre, ...args], { cwd: input.cwd, windowsHide: true, env: { ...process.env, ...input.env } });
        let buf = '';
        let stderr = '';
        let threadId = input.sessionId;
        let text = '';
        let failed = '';
        let usage = null;
        child.stdout.on('data', (chunk) => {
          buf += chunk;
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            let ev;
            try {
              ev = JSON.parse(line);
            } catch {
              continue;
            }
            const it = ev.item ?? {};
            if (ev.type === 'thread.started') threadId = ev.thread_id;
            else if (ev.type === 'item.started' && it.type === 'mcp_tool_call') input.onTool?.(it.tool);
            else if (ev.type === 'item.started' && it.type === 'command_execution') input.onTool?.('Read');
            else if (ev.type === 'item.completed' && it.type === 'agent_message') text = it.text;
            else if (ev.type === 'turn.completed' && ev.usage) usage = ev.usage;
            else if (ev.type === 'turn.failed' || ev.type === 'error') failed = JSON.stringify(ev).slice(0, 500);
          }
        });
        child.stderr.on('data', (d) => (stderr += d));
        child.on('error', reject);
        const done = deadline(child, input.timeoutMs, 'codex', reject);
        child.on('close', (code) => {
          done();
          if (code === 0 && !failed && threadId) resolve({ sessionId: threadId, text: text.trim(),
            usage: usage && { inputTokens: usage.input_tokens, cachedTokens: usage.cached_input_tokens, outputTokens: usage.output_tokens } });
          else reject(new Error(`codex exited ${code}: ${failed || stderr.slice(-500)}`));
        });
        child.stdin.on('error', () => {}); // EPIPE if the CLI exits early; the close handler reports it
        child.stdin.end(message);
      });
    },
  };
}
