// Sub-session runner: Claude Code CLI in print mode (claude -p).
// Uses the operator's Claude Code login (subscription) or ANTHROPIC_API_KEY if set.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolveCommand, run, deadline } from '../lib/util.js';

const BLOCKED = ['Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'Skill'];

export function claudeRunner(opts) {
  const command = opts.command ?? 'claude';
  return {
    id: 'claude',
    async check() {
      const version = (await run(command, ['--version'])).trim();
      let loggedIn = Boolean(process.env.ANTHROPIC_API_KEY);
      let detail = loggedIn ? 'ANTHROPIC_API_KEY' : '';
      try {
        const s = JSON.parse(await run(command, ['auth', 'status']));
        loggedIn ||= s.loggedIn;
        detail ||= `${s.authMethod}${s.subscriptionType ? `, ${s.subscriptionType}` : ''}`;
      } catch {
        /* older CLI without auth status */
      }
      return { ok: loggedIn, version, detail };
    },

    /**
     * @param {{cwd:string, sessionId?:string, systemPromptFile:string, message:string, images:string[],
     *          mcp:{configFile:string, server:string, command:string, args:string[], env:object, tools:string[]},
     *          onTool?:(name:string)=>void, env?:object, timeoutMs?:number, deny?:string[]}} input
     * deny: paths (relative to cwd, gitignore style) the sub-session must not read — Read deny rules, which Claude
     * Code also applies to Grep and Glob
     */
    async run(input) {
      await writeFile(
        input.mcp.configFile,
        JSON.stringify({ mcpServers: { [input.mcp.server]: { command: input.mcp.command, args: input.mcp.args, env: input.mcp.env } } }),
      );
      const sessionId = input.sessionId ?? randomUUID();
      // Built-in readers only inside the working directory (the project) and the --add-dir image folders: a bare
      // "Read" would also allow any other file on the PC.
      const allowed = ['Read(./**)', 'Grep(./**)', 'Glob(./**)', ...input.mcp.tools.map((t) => `mcp__${input.mcp.server}__${t}`)];
      let message = input.message;
      if (input.images.length) {
        message += `\n\nAttached images (open them with Read):\n${input.images.map((p) => `- ${p}`).join('\n')}`;
      }
      const args = [
        '-p',
        '--output-format', 'stream-json', '--verbose',
        '--append-system-prompt-file', input.systemPromptFile,
        '--mcp-config', input.mcp.configFile, '--strict-mcp-config',
        '--allowedTools', allowed.join(','),
        '--disallowedTools', [...BLOCKED, ...(input.deny ?? []).map((p) => `Read(${p})`)].join(','),
        '--permission-mode', 'dontAsk',
        ...(opts.model ? ['--model', opts.model] : []),
        ...(input.images.length ? ['--add-dir', ...new Set(input.images.map((p) => p.replace(/[\\/][^\\/]+$/, '')))] : []),
        ...(input.sessionId ? ['--resume', sessionId] : ['--session-id', sessionId]),
      ];
      const [file, pre] = resolveCommand(command);
      return new Promise((resolve, reject) => {
        const child = spawn(file, [...pre, ...args], { cwd: input.cwd, windowsHide: true, env: { ...process.env, ...input.env } });
        let buf = '';
        let stderr = '';
        let final;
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
            if (ev.type === 'assistant') {
              for (const part of ev.message?.content ?? []) if (part.type === 'tool_use') input.onTool?.(part.name.replace(/^mcp__[^_]+__/, ''));
            } else if (ev.type === 'result') final = ev;
          }
        });
        child.stderr.on('data', (d) => (stderr += d));
        child.on('error', reject);
        const done = deadline(child, input.timeoutMs, 'claude', reject);
        child.on('close', (code) => {
          done();
          if (final && !final.is_error) {
            const u = final.usage ?? {};
            resolve({ sessionId: final.session_id ?? sessionId, text: String(final.result ?? '').trim(), costUsd: final.total_cost_usd,
              usage: { inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
                cachedTokens: u.cache_read_input_tokens, outputTokens: u.output_tokens } });
          }
          else reject(new Error(`claude exited ${code}: ${String(final?.result ?? stderr).slice(0, 500)}`));
        });
        child.stdin.on('error', () => {}); // EPIPE if the CLI exits early; the close handler reports it
        child.stdin.end(message);
      });
    },
  };
}
