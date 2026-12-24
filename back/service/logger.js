const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');
const config = require('../config/logger');

const scope = new AsyncLocalStorage();
const hidden = '[REDACTED]';
const secret = /(?:password|passwd|pwd|authorization|cookie|secret|token|ticket|signature|privatekey|privatescalar|signkey|apikey|credential|ciphertext|base64|pem|^key$|^qrcode$|wrappedkey|encryptedkey|secretkey|^certcontent$|^certpem$|^filebase64$|^sign$|^iv$|^picture$|^evidence$|^filecontent$|^rawbody$|reencryptionkey|^samples$|^filedata$|^sourcearchive$|^rawdata$)/i;
function cleanText(value) {
  return value
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, hidden)
    .replace(/(\b(?:set-cookie|cookie|authorization)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/-----BEGIN [^-]+-----[\s\S]*?(?:-----END [^-]+-----|$)/g, hidden)
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[REDACTED]@')
    .replace(/(\/download\/)[^/?#\s"']+/gi, '$1[REDACTED]')
    .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer [REDACTED]')
    .replace(/(\b[\w.-]{0,48}(?:password|passwd|pwd|authorization|cookie|secret|token|ticket|signature|private[_-]?key|api[_-]?key|privateScalarHex|credential|base64|ciphertext|sign)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'[^']*'|[^&\s,;}\]]+)/gi, '$1[REDACTED]')
    .replace(/data:[\w.+/-]+;base64,[A-Za-z0-9+/=]+/gi, '[binary]');
}

function sanitize(value, key = '', seen = new WeakSet()) {
  if (secret.test(key.replace(/[^a-z0-9]/gi, '')) && !/^token_?id$/i.test(key)) return hidden;
  if (typeof value === 'string') {
    if (/^\s*[\[{]/.test(value)) {
      try { return sanitize(JSON.parse(value), '', seen); } catch { /* Plain text. */ }
    }
    return cleanText(value);
  }
  if (typeof value === 'bigint') return String(value);
  if (!value || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[binary ' + value.byteLength + ' bytes]';
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return sanitize(errorDetails(value), '', seen);
  if (typeof value.getHeaders === 'function') return '[multipart]';
  if (typeof FormData !== 'undefined' && value instanceof FormData) {
    return Array.from(value, ([name, file]) => typeof file === 'string' ? { name } :
      { name, filename: cleanText(file.name || ''), size: file.size, type: file.type });
  }
  if (typeof value.pipe === 'function') return '[stream]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  const result = Array.isArray(value)
    ? value.map(item => sanitize(item, '', seen))
    : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitize(v, k, seen)]));
  seen.delete(value);
  return result;
}

function errorDetails(error) {
  if (!error || typeof error !== 'object') return { message: String(error) };
  const { name, code, errno, sqlState, statusCode, cause } = error;
  // mysql2 may embed bound values inside the server error message.
  const stripSqlValues = text => sqlState && text ? text.replace(/'(?:''|[^'])*'/g, "'[REDACTED]'") : text;
  const message = stripSqlValues(error.message);
  const stack = stripSqlValues(error.stack);
  return { name, code, message, stack, errno, sqlState, statusCode,
    cause: cause && { code: cause.code, message: cause.message, stack: cause.stack } };
}

function preview(value) {
  try {
    const data = sanitize(value);
    const text = JSON.stringify(data);
    return text?.length > config.previewLength ? text.slice(0, config.previewLength) + '…[preview]' : data;
  } catch { return '[unavailable]'; }
}

function timestamp(now = Date.now()) {
  return new Date(now + 8 * 3600000).toISOString().replace('Z', '+08:00');
}

let pending = Promise.resolve();
let lastCleanup;
const files = new Map();
const filenamePattern = /^(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.log$/;
async function cleanup(now = Date.now()) {
  for (const [kind, days] of Object.entries(config.retentionDays)) {
    const dir = path.join(config.directory, kind);
    const cutoff = timestamp(now - (days - 1) * 86400000).slice(0, 10);
    const names = await fs.promises.readdir(dir).catch(err => {
      if (err.code !== 'ENOENT') throw err;
      return [];
    });
    for (const name of names) {
      const match = filenamePattern.exec(name);
      if (match && match[1] < cutoff) await fs.promises.unlink(path.join(dir, name));
    }
  }
}

async function append(kind, day, line) {
  const dir = path.join(config.directory, kind);
  let file = files.get(kind);
  if (!file || file.day !== day || file.dir !== dir) {
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const names = await fs.promises.readdir(dir);
    let part = 0;
    for (const name of names) {
      const match = filenamePattern.exec(name);
      if (match?.[1] === day) part = Math.max(part, Number(match[2] || 0));
    }
    const name = part => path.join(dir, day + (part ? '.' + part : '') + '.log');
    const size = names.includes(path.basename(name(part))) ? (await fs.promises.stat(name(part))).size : 0;
    file = { day, dir, name, part, size };
    files.set(kind, file);
  }
  const bytes = Buffer.byteLength(line);
  // Keep each JSON record intact even when one error exceeds the rotation size.
  if (file.size && file.size + bytes > config.maxBytes) {
    file.part++;
    file.size = 0;
  }
  await fs.promises.appendFile(file.name(file.part), line, { mode: 0o600 });
  file.size += bytes;
}

function identifiers(...sources) {
  const result = {};
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const k of ['orderNo','order_no','out_trade_no','assetId','asset_id','transactionId','transaction_id',
      'taskId','task_id','pcc_contract_id','trade_contract_id','delivery_id','event_id','job_id','contract_id']) {
      if (['string','number'].includes(typeof source[k])) result[k] = source[k];
    }
  }
  return result;
}

function fileSummary(req) {
  const list = req?.file ? [req.file] : Object.values(req?.files || {}).flat();
  return list.length ? list.map(f => ({ name: f.originalname, size: f.size, type: f.mimetype })) : undefined;
}

function write(kind, event, fields = {}, failed = false) {
  try {
    const { traceId, req, operation } = scope.getStore() || {};
    const entry = sanitize({ time: timestamp(), level: failed ? 'ERROR' : 'INFO', event,
      traceId, operation, userId: req?.auth?.id, identity: req?.auth?.identity,
      ...identifiers(req?.params, req?.query, req?.body),
      files: event === 'request' || event === 'request-finished' ? fileSummary(req) : undefined, ...fields });
    const line = JSON.stringify(entry) + '\n';
    const day = entry.time.slice(0, 10);
    if (failed) console.error('[ERROR] ' + JSON.stringify(entry, null, 2));
    else if (kind === 'external' && event !== 'request') {
      console.info([entry.time.slice(11, 19), '[INFO]', entry.traceId, entry.context,
        entry.method, entry.url, entry.status, entry.duration_ms + 'ms'].filter(Boolean).join(' '));
    }
    // A queued write must not retain the Express request or uploaded buffers.
    scope.exit(() => {
      pending = pending.then(async () => {
        for (const target of failed && kind !== 'error' ? ['error', kind] : [kind]) {
          try { await append(target, day, line); }
          catch (err) { files.delete(target); console.error('[log-write-error]', target, err.message); }
        }
        if (lastCleanup !== day) {
          lastCleanup = day;
          await cleanup();
        }
      }).catch(err => console.error('[log-cleanup-error]', err.message));
    });
  } catch (err) { console.error('[logger-error]', err.message); }
}

const failure = (event, error, fields = {}) => write('error', event, { ...fields, error: errorDetails(error) }, true);
const system = (event, fields) => write('system', event, fields);
const run = (operation, fn, req) => scope.run({ traceId: randomUUID(), operation, req }, fn);
const current = () => scope.getStore();
// The process exits immediately after uncaughtExceptionMonitor, before async writes can drain.
function fatal(error, origin) {
  try {
    const time = timestamp();
    const dir = path.join(config.directory, 'error');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const entry = sanitize({ time, level: 'ERROR', event: 'fatal', origin,
      traceId: current()?.traceId, error: errorDetails(error) });
    fs.appendFileSync(path.join(dir, time.slice(0, 10) + '.log'), JSON.stringify(entry) + '\n', { mode: 0o600 });
  } catch (err) { console.error('[fatal-log-error]', err.message); }
}

const readers = new Set();
function track(promise) {
  readers.add(promise);
  promise.catch(err => console.error('[log-reader-error]', err.message)).finally(() => readers.delete(promise));
}
async function flush() {
  await Promise.allSettled([...readers]);
  await pending;
}

module.exports = { fatal, track, write, failure, system, run, current, errorDetails, identifiers, preview, sanitize, cleanup,
  flush };
