/**
 * Constant-time comparison for codes and tokens.
 * The stored secret is trimmed so a trailing newline (e.g. CRLF from a Windows pipe) never breaks auth.
 */
export async function safeEqual(given, secret) {
  if (typeof given !== 'string' || typeof secret !== 'string') return false;
  const s = secret.trim();
  if (!s) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given.trim())),
    crypto.subtle.digest('SHA-256', enc.encode(s)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export const now = () => new Date().toISOString();

export const CLIENT_ID = /^[\w-]{8,64}$/;
export const SHOT_KEY = /^[\w-]{10,80}$/;

export async function sha256hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s).trim()));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// no 0/o, 1/l/i: easy to read out loud and type
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
/** e.g. "7kq2-m9xp-4hta" (12 characters from 31 → ~59 bits) */
export function randomCode(groups = 3) {
  const bytes = crypto.getRandomValues(new Uint8Array(groups * 4));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return chars.match(/.{4}/g).join('-');
}

// ---------- what a tester may see ----------
// A clientId is a tester's chat credential (it opens their chat history and their sub-session), so it never goes to
// another tester. The agent's analysis (file paths, suspected code) is for the developer only.
const ANALYSIS = /### (?:Agent analysis|에이전트 분석)\n[\s\S]*?(?=\n---\n.*\n<!-- qa-hub client=|$)/;
const CLIENT_MARK = /\n?<!--\s*qa-hub client=[^>]*-->/g;

/** A ticket body or comment as a tester sees it: no agent analysis, no client markers. */
export function stripForTester(body) {
  return String(body ?? '').replace(ANALYSIS, '').replace(CLIENT_MARK, '').trimEnd();
}

/** A ticket (summary or full) for a tester: `mine` instead of the reporter's clientId. */
export function ticketForTester(t, me) {
  const { clientId, ...rest } = t;
  const out = { ...rest, mine: Boolean(me) && clientId === me };
  if (typeof out.body === 'string') out.body = stripForTester(out.body);
  if (Array.isArray(out.comments)) out.comments = out.comments.map((c) => ({ ...c, body: stripForTester(c.body) }));
  return out;
}

/** Who is online, as a tester sees it: names only. */
export const namesOnly = (testers) => testers.map(({ name }) => ({ name }));

/** Sliding one-minute limit per key (in memory; a Durable Object restart resets it, which is fine for abuse control). */
export function rateLimiter(max, windowMs = 60000) {
  const hits = new Map();
  return (key, at = Date.now()) => {
    const recent = (hits.get(key) ?? []).filter((t) => at - t < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(at);
    hits.set(key, recent);
    if (hits.size > 5000) hits.delete(hits.keys().next().value);
    return true;
  };
}

/** Sortable storage key for a queued message (oldest first when listed). */
export const queueKey = (prefix) => `${prefix}${Date.now().toString(36).padStart(10, '0')}-${crypto.randomUUID().slice(0, 8)}`;

/** Settings published with the hub content (qa-hub publish): { sharedCode, imageRetentionDays } */
export async function hubSettings(env) {
  const row = await env.DB.prepare("SELECT value FROM hub_content WHERE key = 'settings'").first().catch(() => null);
  return { sharedCode: true, imageRetentionDays: 90, ...(row ? JSON.parse(row.value) : {}) };
}

/**
 * A tester's access code: the shared ACCESS_CODE (unless the developer turned it off) or a personal invite.
 * @returns {Promise<null | { shared: true } | { invite: { id: string, name: string } }>}
 */
export async function testerAuth(env, code) {
  if (typeof code !== 'string' || !code.trim()) return null;
  if (await safeEqual(code, env.ACCESS_CODE ?? '')) return (await hubSettings(env)).sharedCode ? { shared: true } : null;
  const row = await env.DB.prepare('SELECT id, name FROM invites WHERE code_hash = ? AND revoked_at IS NULL')
    .bind(await sha256hex(code)).first().catch(() => null);
  if (!row) return null;
  await env.DB.prepare('UPDATE invites SET last_used = ? WHERE id = ?').bind(now(), row.id).run().catch(() => {});
  return { invite: { id: row.id, name: row.name } };
}
