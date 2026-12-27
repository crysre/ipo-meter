'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeAll } = require('../lib/merge');
const { latest, publish, backup, windowStart, INTERVAL } = require('../lib/publication');
const { todayIst } = require('../lib/derive');
const config = require('../vercel.json');

const slot = Date.parse('2026-12-27T12:00:00Z');
const minute = 60000;
const event = offset => ({ scheduledAt: new Date(slot + offset * minute) });

function fixture(time) {
  const date = new Date(time);
  const ipos = mergeAll([{ name: 'Example Ltd', sourceId: 'alphave', type: 'Mainboard',
    openDate: '2027-01-02', closeDate: '2027-01-04', gmp: 10, priceUpper: 100 }]);
  ipos[0].group = 'upcoming';
  return { version: 2, refreshHours: 4, fetchedAt: date.toISOString(), fetchedAtIst: date.toISOString(),
    today: todayIst(date), officialRecords: [], sources: [{ id: 'alphave', name: 'alphave.in', ok: true, count: 1 }],
    counts: { total: 1, live: 0, upcoming: 1, closed: 0, listed: 0 }, ipos };
}

function setup() {
  const entries = new Map();
  return {
    cache: { get: key => entries.get(key), set: (key, value) => entries.set(key, value) },
    now: () => slot + 50 * minute,
    disk: fixture(slot - INTERVAL + 14 * minute),
    build: async () => fixture(slot + minute),
  };
}

test('private Vercel schedule has six UTC windows and two recovery attempts in each', async () => {
  const schedule = config.schedules['ipo-refresh'];
  assert.equal(schedule.schedule, '0,20,40 */4 * * *');
  assert.equal(schedule.timezone, 'UTC');
  assert.equal(INTERVAL, 14400000);
  const handler = config.functions[schedule.function + '.js'];
  assert.equal(handler.experimentalTriggers[0].type, 'schedule/v1beta');
  const { POST } = require('../' + schedule.function);
  assert.equal((await POST(new Request('https://example.org/', { method: 'POST' }))).status, 400);
});

test('fixed UTC windows survive midnight, late starts and an early next trigger', async () => {
  const midnight = Date.parse('2027-01-01T00:00:00Z');
  assert.equal(windowStart(midnight - 1), midnight - INTERVAL);
  assert.equal(windowStart(midnight), midnight);
  const options = setup();
  assert.equal((await publish(event(0), options)).updated, true);
  assert.equal((await publish(event(20), options)).updated, false);
  assert.equal((await publish(event(40), options)).updated, false);
  assert.equal((await publish(event(-240), options)).updated, false);
  assert.equal((await latest(options.disk, options.cache, options.now())).fetchedAt, fixture(slot + minute).fetchedAt);
  await assert.rejects(publish(event(240), options), /Invalid schedule/);
});

test('an outage or invalid result preserves the backup and allows a later retry', async () => {
  const options = setup();
  await assert.rejects(publish(event(0), { ...options, build: async () => { throw Error('offline'); } }), /offline/);
  await assert.rejects(publish(event(20), { ...options, build: () => ({ ...fixture(slot), ipos: [] }) }), /snapshot has IPOs/);
  assert.equal(await latest(options.disk, options.cache, options.now()), options.disk);
  assert.equal((await publish(event(40), options)).updated, true);
});

test('a newer deployment or concurrent publication wins, and future cache timestamps are ignored', async () => {
  const options = setup();
  const newer = fixture(slot + 30 * minute);
  const concurrent = async () => {
    await publish(event(20), { ...options, build: () => newer });
    return fixture(slot + minute);
  };
  assert.equal((await publish(event(0), { ...options, build: concurrent })).updated, false);
  assert.equal(await latest(options.disk, options.cache, options.now()), newer);
  assert.equal(await latest(options.disk, options.cache, slot), options.disk);
  const deployed = fixture(slot + 40 * minute);
  assert.equal(await latest(deployed, options.cache, options.now()), deployed);
});

test('a lost cache write fails visibly and a cache miss still serves Git', async () => {
  const options = setup();
  options.cache.set = () => {};
  await assert.rejects(publish(event(0), options), /write not confirmed/);
  assert.equal(await latest(options.disk, options.cache, slot), options.disk);
});

test('hourly GitHub check archives the current Vercel snapshot once without API metadata', async () => {
  const { disk, now } = setup();
  const snapshot = fixture(slot + minute);
  const request = async () => Response.json({ ...snapshot, ageSeconds: 8, origin: 'vercel', canRefresh: false });
  assert.deepEqual(await backup({ previous: disk, request, now }), { action: 'mirror', snapshot });
  assert.equal((await backup({ previous: snapshot, request: () => assert.fail('unnecessary request'), now })).action, 'skip');
});

test('GitHub rebuilds when production is absent, stale, malformed or future dated', async () => {
  const { disk, now } = setup();
  for (const request of [async () => { throw Error('offline'); }, async () => new Response(null, { status: 503 }),
    async () => Response.json(disk), async () => Response.json({ ...fixture(slot), ipos: [] }),
    async () => Response.json(fixture(slot + INTERVAL))]) {
    assert.equal((await backup({ previous: disk, request, now })).action, 'rebuild');
  }
});
