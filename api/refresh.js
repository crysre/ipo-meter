'use strict';

module.exports = (_req, res) => res.status(405).json({ ok: false, error: 'Only scheduled jobs publish snapshots' });
