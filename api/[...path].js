'use strict';

// Vercel serverless entry point: every /api/... request is handled by the shared router.
const { handle } = require('../server/router');

module.exports = handle;
