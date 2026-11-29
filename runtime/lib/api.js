// Client for the qa-hub Worker API, authenticated as the daemon.
export function hubApi(inst) {
  const base = inst.config.hub?.apiBase;
  const token = inst.secrets.daemonToken;
  if (!base || base.includes('<')) throw new Error('hub.apiBase is not set in qa-hub.config.json');
  if (!token) throw new Error(`daemonToken missing in ${inst.state('secrets.json')} (run "qa-hub infra secrets")`);
  async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(`${method} ${path} → ${res.status} ${data.error ?? ''}`), { status: res.status });
    return data;
  }
  return {
    base,
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b ?? {}),
    put: (p, b) => call('PUT', p, b ?? {}),
    patch: (p, b) => call('PATCH', p, b ?? {}),
    del: (p) => call('DELETE', p),
    wsUrl: () => base.replace(/^http/, 'ws') + '/ws',
    shotUrl: (key) => `${base}/shots/${key}`,
  };
}
