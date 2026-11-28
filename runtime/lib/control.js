// Client for the local runtime's control API (127.0.0.1), used by the CLI and MCP servers.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

export async function controlClient(inst) {
  const file = inst.state('control.json');
  if (!existsSync(file)) throw new Error('qa-hub serve is not running (no .qa-hub/state/control.json). Start it with "qa-hub serve".');
  const c = JSON.parse(await readFile(file, 'utf8'));
  async function call(method, path, body, signal) {
    let res;
    try {
      res = await fetch(c.url + path, {
        method,
        signal,
        headers: { 'x-control-token': c.token, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error(`cannot reach qa-hub serve at ${c.url} — is it running?`);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `${path} → ${res.status}`);
    return data;
  }
  return {
    url: c.url,
    token: c.token,
    get: (p, signal) => call('GET', p, undefined, signal),
    post: (p, b) => call('POST', p, b ?? {}),
    /** Server-sent events stream → async iterator of parsed events */
    async *events(signal) {
      const res = await fetch(c.url + '/events', { headers: { 'x-control-token': c.token }, signal });
      if (!res.ok) throw new Error(`events → ${res.status}`);
      const dec = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const line = block.split('\n').find((l) => l.startsWith('data: '));
          if (line) yield JSON.parse(line.slice(6));
        }
      }
    },
  };
}
