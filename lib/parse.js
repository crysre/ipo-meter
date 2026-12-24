'use strict';

/** Small, dependency-free HTML text helpers used by the source adapters. */

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  minus: '\u2212',
  ndash: '\u2013',
  mdash: '\u2014',
  rupee: '\u20b9',
  times: '\u00d7',
  hellip: '\u2026',
  rsquo: '\u2019',
};

function decodeEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => {
      const key = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(ENTITIES, key) ? ENTITIES[key] : m;
    });
}

/** Strip tags, comments, decode entities, collapse whitespace. */
function text(html) {
  if (!html) return '';
  return decodeEntities(
    String(html)
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Text of the first element whose opening tag matches `openRe`. */
function firstMatchText(html, openRe) {
  if (!html) return '';
  const m = openRe.exec(html);
  if (!m) return '';
  const start = m.index;
  const tagMatch = /^<\s*([a-z0-9]+)/i.exec(m[0]);
  const tag = tagMatch ? tagMatch[1] : 'span';
  const endRe = new RegExp(`</${tag}\\s*>`, 'i');
  const rest = html.slice(start);
  const end = endRe.exec(rest);
  return text(end ? rest.slice(0, end.index + end[0].length) : rest.slice(0, 400));
}

/** All texts of elements matching `openRe`, in document order. */
function allMatchText(html, openRe) {
  const out = [];
  if (!html) return out;
  const re = new RegExp(openRe.source, openRe.flags.includes('g') ? openRe.flags : openRe.flags + 'g');
  let m;
  while ((m = re.exec(html)) !== null) {
    out.push(text(m[1]));
    if (out.length > 200) break;
  }
  return out;
}

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function monthNumber(name) {
  if (!name) return 0;
  const key = String(name).trim().slice(0, 4).toLowerCase();
  return MONTHS[key] || MONTHS[key.slice(0, 3)] || 0;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isoDate(year, month, day) {
  if (!year || !month || !day) return null;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/**
 * Parses tokens like "22 Dec", "22 Dec 2026", "04 Jan" into { day, month, year }.
 * The year is optional; callers resolve it with resolveYear().
 */
function parseDayMonth(str) {
  if (!str) return null;
  const m = /(\d{1,2})\s*([A-Za-z]{3,9})\.?(?:\s*(\d{4}))?/.exec(String(str));
  if (!m) return null;
  const day = parseInt(m[1], 10);
  const month = monthNumber(m[2]);
  if (!day || !month) return null;
  return { day, month, year: m[3] ? parseInt(m[3], 10) : null };
}

/**
 * Chooses a year for a year-less date so it sits within +/- 180 days of `refIso`.
 * IPO dates on these pages are always current-quarter, so this is enough.
 */
function resolveYear(dayMonth, refIso) {
  if (!dayMonth) return null;
  if (dayMonth.year) return isoDate(dayMonth.year, dayMonth.month, dayMonth.day);
  const ref = refIso || new Date().toISOString().slice(0, 10);
  const refYear = parseInt(ref.slice(0, 4), 10);
  const candidates = [refYear - 1, refYear, refYear + 1].map((y) =>
    isoDate(y, dayMonth.month, dayMonth.day)
  );
  let best = null;
  let bestDiff = Infinity;
  const refTime = Date.parse(`${ref}T00:00:00Z`);
  for (const iso of candidates) {
    if (!iso) continue;
    const diff = Math.abs(Date.parse(`${iso}T00:00:00Z`) - refTime);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = iso;
    }
  }
  return best;
}

/** "₹14,994" / "+₹12" / "₹2,59,200" / "₹0" -> number. Returns null when absent. */
function parseRupees(str) {
  if (str === null || str === undefined) return null;
  const cleaned = String(str).replace(/\u2212/g, '-').replace(/\u20b9|Rs\.?|INR/gi, '').replace(/[,\s]/g, '');
  const m = /-?\d+(?:\.\d+)?/.exec(cleaned);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/** "₹93–98" / "₹84" / "₹252-265" -> { lower, upper } (single price fills both). */
function parsePriceBand(str) {
  if (!str) return { lower: null, upper: null };
  const nums = (String(str).replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (!nums.length) return { lower: null, upper: null };
  if (nums.length === 1) return { lower: nums[0], upper: nums[0] };
  return { lower: Math.min(nums[0], nums[1]), upper: Math.max(nums[0], nums[1]) };
}

/** "0.252×" / "2.59x" / "—" -> number or null. */
function parseMultiple(str) {
  if (!str) return null;
  const m = /(\d+(?:\.\d+)?)\s*(?:\u00d7|x|X)/.exec(String(str).replace(/,/g, ''));
  if (m) return Number(m[1]);
  return null;
}

/** "₹3.59K Cr" / "₹3,593.06 Cr" / "₹1.16K Cr" -> crores as a number. */
function parseCrores(str) {
  if (!str) return null;
  const s = String(str).replace(/\u20b9|Rs\.?|INR|crores?|Cr\.?/gi, '').replace(/[,\s]/g, '').trim();
  if (!s || /^[-\u2013]+$/.test(s)) return null;
  const m = /^(\d+(?:\.\d+)?)(K|L|M)?$/i.exec(s);
  if (!m) {
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  const base = Number(m[1]);
  const suffix = (m[2] || '').toUpperCase();
  const factor = suffix === 'K' ? 1000 : suffix === 'L' ? 100 : suffix === 'M' ? 1000000 : 1;
  const value = base * factor;
  return Number.isFinite(value) ? value : null;
}

/** "153 sh / lot" / "3200 sh · 2 lots" / "2 lots × 1,200 shares" -> lot info. */
function parseLotBasis(str) {
  if (!str) return null;
  const s = String(str);
  const shares = /(\d[\d,]*)\s*(?:sh|shares?)/i.exec(s);
  const lots = /(\d+)\s*lots?/i.exec(s);
  const totalShares = shares ? Number(shares[1].replace(/,/g, '')) : null;
  const lotCount = lots ? Number(lots[1]) : null;
  if (!totalShares && !lotCount) return null;
  if (lotCount && totalShares) {
    return { lotSize: Math.round(totalShares / lotCount), lots: lotCount };
  }
  if (totalShares) return { lotSize: totalShares, lots: 1 };
  return { lotSize: null, lots: lotCount };
}

/** Lowercase alphanumeric key used to match the same company across sources. */
function nameKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/\binvit\s+trust\b/g, 'invit')
    .replace(/\b(limited|ltd|private|pvt|ipo|corporation|corp|india)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');
}

module.exports = {
  decodeEntities,
  text,
  firstMatchText,
  allMatchText,
  parseDayMonth,
  resolveYear,
  parseRupees,
  parsePriceBand,
  parseMultiple,
  parseCrores,
  parseLotBasis,
  nameKey,
  monthNumber,
  isoDate,
  validDate,
};
