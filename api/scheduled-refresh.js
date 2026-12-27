'use strict';

const { handleSchedule } = require('@vercel/schedules');
const { publish } = require('../lib/publication');

// Private schedule target. No public refresh route, access token or laptop.
exports.POST = handleSchedule(async metadata => {
  const result = await publish(metadata);
  console.log('[ipo-refresh]', metadata.executionId, metadata.scheduledAt.toISOString(), JSON.stringify(result));
});
