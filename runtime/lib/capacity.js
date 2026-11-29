// How many sub-session turns can run at once on the developer's PC (subsession.maxConcurrent).
// Measured with scripts/load.js (2026-11-29, Windows 11, Claude haiku): one running turn — the runner CLI plus its
// qa MCP server — takes 330–350 MB; the harness itself adds about 1 s per turn. Testers rarely send at the same
// moment, so a few slots serve 20 testers (20 messages at once: last reply 63 s with 3 slots, 35 s with 6).
import os from 'node:os';

export const SLOT_MB = 400; // per running turn, with headroom

/** Default for `qa-hub init`: a quarter of the RAM for sub-sessions, between 2 and 6 slots. */
export function recommendedSlots(totalBytes = os.totalmem()) {
  return Math.max(2, Math.min(6, Math.floor(totalBytes / 2 ** 30 / 4)));
}

/** Doctor check: will `slots` running turns fit in the memory free right now? */
export function slotCheck(slots, freeBytes = os.freemem()) {
  const needMb = slots * SLOT_MB;
  const freeMb = Math.round(freeBytes / 2 ** 20);
  return { slots, needMb, freeMb, fits: needMb <= freeMb };
}
