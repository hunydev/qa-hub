// Builtin tracker: tickets live in the hub's D1 database.
export function builtinTracker(api) {
  return {
    id: 'builtin',
    async search(q, { includeClosed } = {}) {
      return api.get(`/api/tickets/search?q=${encodeURIComponent(q ?? '')}${includeClosed ? '&closed=1' : ''}`);
    },
    async get(key) {
      return api.get(`/api/tickets/${encodeURIComponent(key)}`);
    },
    async create(t) {
      return api.post('/api/tickets', { tracker: 'builtin', ...t });
    },
    async comment(key, author, body) {
      await api.post(`/api/tickets/${encodeURIComponent(key)}/comments`, { author, body });
      await api.patch(`/api/tickets/${encodeURIComponent(key)}`, { bump: author !== 'developer' });
    },
    async setState(key, state) {
      await api.patch(`/api/tickets/${encodeURIComponent(key)}`, { state });
    },
    async setup() {
      return ['builtin tracker needs no setup'];
    },
  };
}
