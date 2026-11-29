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
