const path = require('node:path');

module.exports = {
  directory: process.env.EXTERNAL_LOG_DIR || path.resolve(__dirname, '../logs'),
  maxBytes: 50 * 1024 * 1024,
  retentionDays: { external: 30, error: 90, system: 30 },
  previewLength: 1200,
};
