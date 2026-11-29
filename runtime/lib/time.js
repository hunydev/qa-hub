// Time zone for everything people read: logs, decisions, reports, the hub (config.timezone, e.g. "Asia/Seoul").
// Stored timestamps stay UTC ISO strings; only display is converted.
let zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** Set the display time zone (IANA name). Throws on an unknown zone. */
export function setTimeZone(tz) {
  if (!tz) return zone;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    throw new Error(`config.timezone "${tz}" is not an IANA time zone (e.g. "Asia/Seoul", "UTC", "America/New_York")`);
  }
  zone = tz;
  return zone;
}
export const getTimeZone = () => zone;

function parts(d, tz) {
  const date = d instanceof Date ? d : new Date(d ?? Date.now());
  if (Number.isNaN(date.getTime())) return null;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz ?? zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return p;
}

/** 2026-11-29 */
export const fmtDate = (d, tz) => {
  const p = parts(d, tz);
  return p ? `${p.year}-${p.month}-${p.day}` : '';
};
/** 2026-11-29 14:05 */
export const fmtDateTime = (d, tz) => {
  const p = parts(d, tz);
  return p ? `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}` : '';
};
/** 14:05:09 */
export const fmtClock = (d, tz) => {
  const p = parts(d, tz);
  return p ? `${p.hour}:${p.minute}:${p.second}` : '';
};
/** Short label for the zone, e.g. "KST" or "GMT+9" */
export const zoneLabel = (tz) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz ?? zone, timeZoneName: 'short' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName')?.value ?? (tz ?? zone);
