// Checks that do not trust the sub-session model. Tester input is untrusted and can steer the model, so anything
// that protects the developer is enforced here in code, not only asked for in the prompt.

/**
 * Scrub secret values out of text (or every string in an object) before it leaves the PC.
 * @param {() => unknown[]} values  current secret values (read on every call, so rotated secrets are covered)
 */
export function redactor(values) {
  const scrub = (text, list) => list.reduce((s, v) => s.split(v).join('[redacted]'), text);
  const walk = (x, list) => {
    if (typeof x === 'string') return scrub(x, list);
    if (Array.isArray(x)) return x.map((v) => walk(v, list));
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v, list)]));
    return x;
  };
  return (x) => {
    const list = [...new Set(values().filter((v) => typeof v === 'string' && v.trim().length >= 8).map((v) => v.trim()))]
      .sort((a, b) => b.length - a.length);
    return list.length ? walk(x, list) : x;
  };
}

/** Ticket keys a sub-session may use: builtin "QA-12", GitHub "gh-12" / "#12" / "12" (never a URL or another repo). */
export function ticketKeyError(key, trackerId) {
  const k = String(key ?? '').trim();
  const ok = trackerId === 'github' ? /^(?:gh-|#)?\d{1,7}$/.test(k) : /^QA-\d{1,7}$/.test(k);
  return ok ? null : `"${k}" is not a ticket key of this hub (${trackerId === 'github' ? 'gh-12' : 'QA-12'}). Use search_tickets to find the right key.`;
}

/**
 * report_verification is only for a ticket that waits for a re-check, from a tester who reported it or added to it.
 * @returns {string|null} why not, or null when allowed
 */
export function canVerify(ticket, clientId) {
  const key = ticket.key ?? '';
  if (ticket.state !== 'fix-ready') {
    return `${key} is not waiting for a re-check (state: ${ticket.state}). Add what the tester said with comment_ticket instead.`;
  }
  const mark = `qa-hub client=${clientId}`;
  const involved = ticket.clientId === clientId || String(ticket.body ?? '').includes(mark)
    || (ticket.comments ?? []).some((c) => String(c.body ?? '').includes(mark));
  if (!involved) return `Only a tester who reported ${key} or added to it can confirm the fix. Add what this tester said with comment_ticket instead.`;
  return null;
}
