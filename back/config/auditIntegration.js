let local = {};
try {
  local = require('./audit.integration.local.json');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}

module.exports = {
  token: local.hubIntegrationToken || '',
  httpOrigin: local.hubLaunchHttpOrigin || '',
};
