const { AsyncResource } = require('node:async_hooks');
const logger = require('../service/logger');

module.exports = function requestTrace(req, res, next) {
  const path = req.originalUrl.split('?')[0];
  const callback = /\/(?:result-notify|alipay\/notify)$/.test(path);
  logger.run(req.method + ' ' + path, () => {
    const start = Date.now();
    const { traceId } = logger.current();
    res.setHeader('X-Trace-Id', traceId);
    req.auditTraceId = traceId;
    let result;
    let ids = {};
    const json = res.json;
    res.json = function (body) {
      ids = logger.identifiers(body, body?.data);
      if (res.statusCode >= 400 || body?.success === false || body?.status === 1 || body?.ok === false) {
        result = body;
      }
      return json.call(this, body);
    };
    const record = AsyncResource.bind(() => {
      const failed = !res.writableFinished || res.statusCode >= 400 || result !== undefined || !!res.locals.logError;
      const fields = { ...ids, status: res.statusCode, duration_ms: Date.now() - start,
        aborted: !res.writableFinished || undefined, body: result,
        error: res.locals.logError && logger.errorDetails(res.locals.logError) };
      if (callback) logger.write('external', 'callback', { ...fields, context: path, method: req.method }, failed);
      else logger.write('system', 'request-finished', fields, failed);
    });
    res.once('close', record);
    next();
  }, req);
};
