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
