'use strict';

const store = require('./store');
const { refresh } = require('./refresh');

const CHECK_EVERY_MINUTES = Number(process.env.CHECK_EVERY_MINUTES || 15);

/**
 * Background refresh. Checks every CHECK_EVERY_MINUTES minutes whether the
 * stored snapshot is older than REFRESH_HOURS and refreshes it if so, so the
 * frontend never has to scrape on load.
 */
function startScheduler({ log = console.log } = {}) {
  let running = false;

  async function tick(reason) {
    if (running) return;
    const snapshot = store.readSnapshot();
    if (snapshot && !store.isStale(snapshot)) return;
    running = true;
    try {
      const next = await refresh();
      log(`[scheduler] refreshed (${reason}): ${next.ipos.length} IPOs at ${next.fetchedAtIst}`);
    } catch (err) {
      log(`[scheduler] refresh failed (${reason}): ${err.message}`);
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => tick('scheduled'), CHECK_EVERY_MINUTES * 60 * 1000);
  timer.unref?.();
  tick('startup');

  return { stop: () => clearInterval(timer), tick };
}

module.exports = { startScheduler };
