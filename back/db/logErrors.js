const { AsyncResource } = require('node:async_hooks');
const logger = require('../service/logger');

// mysql2 uses callbacks underneath the Promise pool. Keep the caller's context
// even when a pooled socket was opened during a different HTTP request.
module.exports = function logErrors(pool) {
  const reported = new WeakSet();
  function instrument(target, method) {
    const original = target[method];
    target[method] = function (...args) {
      const last = args.length - 1;
      const callback = args[last];
      if (typeof callback === 'function') {
        args[last] = AsyncResource.bind(function (error, ...values) {
          if (error instanceof Error && !reported.has(error)) {
            reported.add(error);
            // SQL and bound parameters may contain passwords or file contents.
            logger.failure('database.' + method, error);
          }
          return callback.call(this, error, ...values);
        });
      }
      return original.apply(this, args);
    };
  }
  for (const method of ['query', 'execute', 'getConnection']) instrument(pool, method);
  pool.on('connection', connection => {
    for (const method of ['query', 'execute']) instrument(connection, method);
  });
};
