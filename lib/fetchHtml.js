'use strict';

const https = require('https');
const http = require('http');

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/**
 * Plain GET that follows redirects and returns the body as text.
 * No dependencies, so the app runs on any Node 18+ host.
 */
function fetchText(url, options = {}) {
  const { timeoutMs = 20000, redirects = 4 } = options;

  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (err) {
      return reject(new Error(`Bad URL: ${url}`));
    }
    const lib = parsed.protocol === 'http:' ? http : https;

    const req = lib.get(
      parsed,
      {
        headers: {
          'user-agent': UA,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'en-IN,en;q=0.9',
          'cache-control': 'no-cache',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirects <= 0) return reject(new Error(`Too many redirects for ${url}`));
          let next;
          try {
            next = new URL(res.headers.location, parsed).toString();
          } catch (err) {
            return reject(new Error(`Bad redirect target from ${url}`));
          }
          return resolve(fetchText(next, { ...options, redirects: redirects - 1 }));
        }
        if (status !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${status} from ${url}`));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => resolve(body));
        res.on('error', reject);
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Timed out after ${timeoutMs}ms: ${url}`));
    });
    req.on('error', reject);
  });
}

module.exports = { fetchText };
