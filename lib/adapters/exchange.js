'use strict';

const { parse } = require('csv-parse/sync');
const { fromBufferPromise } = require('yauzl');
const { buffer } = require('node:stream/consumers');
const { crc32 } = require('node:zlib');
const { isoDate, monthNumber, nameKey, text, validDate } = require('../parse');
const { pastIssues, notices, openUrl, noticeFor } = require('../listing-proof');
const { withProof } = require('../listings');

const masters = {
  Mainboard: 'https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv',
  SME: 'https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv',
};
const maxBytes = 8 * 1024 * 1024;

async function download(url, signal) {
  const response = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' },
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Oversized exchange response');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function unzip(data, url) {
  const zip = await fromBufferPromise(data);
  try {
    if (zip.entryCount !== 1) throw new Error('Expected one NSE report');
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName !== url.split('/').pop().slice(0, -4) || entry.uncompressedSize > maxBytes) {
        throw new Error('Unexpected NSE archive entry');
      }
      const bytes = await buffer(await zip.openReadStreamPromise(entry));
      if (crc32(bytes) !== entry.crc32) throw new Error('Damaged NSE report');
      return bytes;
    }
  } finally {
    zip.close();
  }
}

async function pdfText(bytes) {
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Expected BSE PDF');
  const { extractText } = await import('unpdf');
  return (await extractText(new Uint8Array(bytes), { mergePages: true })).text;
}

function csv(bytes) {
  return parse(bytes, { columns: true, trim: true, bom: true, skip_empty_lines: true });
}

function price(value) {
  const s = String(value).trim();
  return /^\d+(?:\.\d{1,2})?$/.test(s) && Number(s) > 0 ? Number(s) : null;
}

function date(value) {
  const m = /^(\d{1,2})-([a-z]{3})-(\d{4}|\d{2})$/i.exec(value);
  if (!m) return null;
  const day = isoDate(m[3].length === 2 ? '20' + m[3] : m[3], monthNumber(m[2]), +m[1]);
  return validDate(day) ? day : null;
}

// Some feeds abbreviate the registered name. Name checks are additional to
// the exact ticker, date and ISIN match, never an alternative to those keys.
function companyMatches(item, company) {
  const key = nameKey(String(company || '').replace(/&|\band\b/gi, ' '));
  const short = nameKey(item.name.replace(/&|\band\b/gi, ' '));
  return !!short && (key === short || (short.length >= 8 && key.startsWith(short)));
}

function nseIssue(item, issues, master) {
  const rows = issues.filter(r => r?.symbol === item.symbol && date(r.listingDate) === item.listingDate);
  const securities = master.filter(r => r.SYMBOL === item.symbol &&
    date(r['DATE OF LISTING'] || r.DATE_OF_LISTING) === item.listingDate);
  if (rows.length !== 1 || securities.length !== 1) return null;
  const issue = rows[0];
  const security = securities[0];
  if (issue.securityType !== (item.type === 'SME' ? 'SME' : 'Equity') ||
      !companyMatches(item, issue.company) || !companyMatches(item, security['NAME OF COMPANY'] || security.NAME_OF_COMPANY) ||
      !price(issue.issuePrice)) return null;
  return { exchange: 'NSE', isin: security['ISIN NUMBER'] || security.ISIN_NUMBER,
    issuePrice: price(issue.issuePrice), issueUrl: pastIssues };
}

function noticeLinks(html, items) {
  const links = new Set();
  for (const link of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>\s*Listing of Equity Shares of\s+([^<]+)<\/a>/gi)) {
    const name = text(link[2]);
    if (items.some(item => noticeFor(link[1], item.listingDate) && companyMatches(item, name))) links.add(link[1]);
  }
  return [...links];
}

function bseIssue(item, document, url) {
  const body = document.replace(/\s+/g, ' ');
  const effective = /effective from \w+, (\w+) (\d{1,2}), (\d{4}), the Equity Shares of (.+?) shall be listed/i.exec(body);
  const security = /Scrip ID on BOLT System ([A-Z0-9&-]+) .{0,120}?Scrip Code (\d{6}) ISIN No\. (INE[A-Z0-9]{9})\b/i.exec(body);
  const prices = [...body.matchAll(/Issue Price for the current public issue (?:Rs\.?|₹)\s*([\d.]+)\s*\/-\s*per share/gi)];
  if (!noticeFor(url, item.listingDate) || !/Segment SME\b/i.test(body) || !effective ||
      isoDate(effective[3], monthNumber(effective[1]), +effective[2]) !== item.listingDate ||
      !companyMatches(item, effective[4]) || security?.[1] !== item.symbol ||
      prices.length !== 1 || !price(prices[0][1])) return null;
  return { exchange: 'BSE', scripCode: security[2], isin: security[3],
    issuePrice: price(prices[0][1]), issueUrl: url };
}

function opening(item, issue, trades, checkedAt) {
  const matches = trades.filter(t => t.TradDt === item.listingDate && t.Src === issue.exchange &&
    t.Sgmt === 'CM' && t.FinInstrmTp === 'STK' && t.ISIN === issue.isin && t.TckrSymb === item.symbol &&
    (!issue.scripCode || t.FinInstrmId === issue.scripCode) && Number(t.TtlTradgVol) > 0);
  if (matches.length !== 1) return item;
  const trade = matches[0];
  return withProof(item, { ...issue, key: item.key, symbol: item.symbol, listingDate: item.listingDate,
    series: trade.SctySrs, volume: Number(trade.TtlTradgVol), listingPrice: price(trade.OpnPric),
    openUrl: openUrl(issue.exchange, item.listingDate), checkedAt }, checkedAt);
}

// Bound the work of a cold 30-day backfill. A missing file only affects its
// own listings. A later four-hour refresh retries every incomplete result.
async function verify(listings, now, { request = download } = {}) {
  const pending = listings.filter(item => !item.proof && item.symbol);
  if (!pending.length) return listings;
  const deadline = AbortSignal.timeout(60000);
  async function read(url, decode) {
    if (deadline.aborted) return null;
    try {
      return await decode(await request(url, deadline), url);
    } catch (err) {
      console.warn('[listing] unavailable', url, err.message);
      return null;
    }
  }
  async function batch(jobs, run) {
    const queue = [...jobs];
    async function worker() {
      while (queue.length && !deadline.aborted) await run(queue.shift());
    }
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  }

  const types = new Set(pending.map(item => item.type));
  const [issues, main, sme] = await Promise.all([
    read(pastIssues, bytes => {
      const rows = JSON.parse(bytes);
      return Array.isArray(rows) ? rows : [];
    }),
    types.has('Mainboard') && read(masters.Mainboard, csv),
    types.has('SME') && read(masters.SME, csv),
  ]);
  const nse = new Map();
  const bse = [];
  for (const item of pending) {
    const securities = item.type === 'SME' ? sme : main;
    const issue = nseIssue(item, issues || [], securities || []);
    if (issue) nse.set(item, issue);
    // Mainboard issues always use NSE. Only an explicit BSE SME listing
    // notice and a BSE SME trade can establish a BSE-exclusive debut.
    else if (item.type === 'SME' && !sme?.some(r => r.SYMBOL === item.symbol) &&
        !issues?.some(r => r?.symbol === item.symbol && date(r.listingDate) === item.listingDate)) bse.push(item);
  }
  async function verifyBse() {
    if (!bse.length) return;
    const found = new Map();
    const urls = await read(notices, bytes => noticeLinks(bytes.toString(), bse));
    await batch(urls || [], async url => {
      const document = await read(url, pdfText);
      if (!document) return;
      for (const item of bse) {
        const issue = bseIssue(item, document, url);
        if (issue) found.set(item, found.has(item) ? null : issue);
      }
    });
    await verifyOpens(found);
  }

  const results = new Map();
  async function verifyOpens(found) {
    const files = new Map();
    for (const [item, issue] of found) {
      if (!issue) continue;
      const url = openUrl(issue.exchange, item.listingDate);
      if (!files.has(url)) files.set(url, []);
      files.get(url).push(item);
    }
    await batch(files.keys(), async url => {
      const trades = await read(url, async data => csv(url.endsWith('.zip') ? await unzip(data, url) : data));
      if (!trades) return;
      for (const item of files.get(url)) {
        results.set(item, opening(item, found.get(item), trades, now.toISOString()));
      }
    });
  }
  await Promise.all([verifyOpens(nse), verifyBse()]);
  return listings.map(item => results.get(item) || item);
}

module.exports = { verify, nseIssue, noticeLinks, bseIssue, opening, masters, unzip };
