'use strict';

const alphave = require('./alphave');
const ipomaster = require('./ipomaster');

// Order matters for field priority in lib/merge.js.
module.exports = [alphave, ipomaster];
