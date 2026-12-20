// Weekly test code: HMAC-SHA256(secret, ISO week) shown as 8 characters (XXXX-XXXX).
// The secret never reaches the browser. It lives only in the STARFIGHT_TEST_SECRET environment
// variable of the server and with the person who hands out codes (see tools/testcode.mjs).
// Used by tools/serve.mjs (check) and tools/testcode.mjs (compute).
import { createHmac, timingSafeEqual } from 'node:crypto';

// 32 symbols without the look-alikes 0/O and 1/I, so a code can be read out and typed on a phone
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MIN_SECRET = 12;
export const TIME_ZONE = 'Europe/Vienna';

// calendar date (y, m, d) of an instant in the given time zone
function localDate(date, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(date).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
  return { y: p.year, m: p.month, d: p.day };
}

// ISO 8601 week of a calendar date: the week belongs to the year of its Thursday; weeks start on Monday
export function isoWeek(date = new Date(), timeZone = TIME_ZONE) {
  const { y, m, d } = localDate(date, timeZone);
  const day = new Date(Date.UTC(y, m - 1, d));
  const wd = (day.getUTCDay() + 6) % 7;              // Monday = 0
  const thu = new Date(day); thu.setUTCDate(day.getUTCDate() - wd + 3);
  const year = thu.getUTCFullYear();
  const week = 1 + Math.floor((thu - Date.UTC(year, 0, 1)) / 864e5 / 7);
  const monday = new Date(day); monday.setUTCDate(day.getUTCDate() - wd);
  const sunday = new Date(monday); sunday.setUTCDate(monday.getUTCDate() + 6);
  return { id: `${year}-W${String(week).padStart(2, '0')}`, monday, sunday };
}

export function codeFor(secret, weekId) {
  const mac = createHmac('sha256', secret).update(`starfight-test:${weekId}`).digest();
  let bits = 0, acc = 0, out = '';
  for (const byte of mac) {
    acc = (acc << 8) | byte; bits += 8;
    while (bits >= 5 && out.length < 8) { bits -= 5; out += ALPHABET[(acc >> bits) & 31]; }
    if (out.length === 8) break;
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

// accept lower case, spaces and a missing dash
export function normalize(input) {
  const s = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : '';
}

export function checkCode(secret, input, date = new Date(), timeZone = TIME_ZONE) {
  const code = normalize(input);
  if (!secret || !code) return null;
  const week = isoWeek(date, timeZone);
  const want = Buffer.from(codeFor(secret, week.id)), got = Buffer.from(code);
  return want.length === got.length && timingSafeEqual(want, got) ? week : null;
}
