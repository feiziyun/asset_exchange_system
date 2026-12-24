const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const config = require('../config/logger');
const logger = require('../service/logger');
const { loggedFetch, createLoggedAxios, startCall } = require('../service/httpLogger');
const trace = require('../middleware/requestTrace');

let dir, server, base;
const details = { message: '报错'.repeat(1300) + '最后一行', items: Array.from({length: 35}, (_, i) => i),
  nested: Object.fromEntries(Array.from({length: 80}, (_, i) => ['item' + i, i])),
  password: 'secret-value', accessToken: 'secret-value' };
test.before(async () => {
  dir = config.directory = await fs.mkdtemp(path.join(os.tmpdir(), 'trade-logs-'));
  const app = express();
  app.get('/fail', (_req, res) => res.status(500).json(details));
  app.get('/business', (_req, res) => res.json({ code: 7, ...details }));
  app.get('/slow', (_req, res) => setTimeout(() => res.end('ok'), 100));
  app.get('/download/:token', (_req, res) => res.type('application/zip').send(Buffer.from('secret-value')));
  app.use(trace, express.json());
  app.post('/api/privacy/he/result-notify', (req, res) => res.json({ success: true }));
  app.get('/caller', async (req, res) => {
    req.auth = { id: Number(req.query.id), identity: 'seller' };
    const response = await loggedFetch(base + '/business', {}, 'chain');
    res.json({ status: 1, message: (await response.json()).message });
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(async () => {
  server?.closeAllConnections();
  server?.close();
  await logger.flush();
  await fs.rm(dir, { recursive: true, force: true });
});
async function entries(kind) {
  await logger.flush();
  const folder = path.join(dir, kind);
  const files = await fs.readdir(folder);
  const result = [];
  for (const file of files) {
    const data = await fs.readFile(path.join(folder, file), 'utf8');
    assert.ok(!data.includes('secret-value'));
    result.push(...data.trim().split('\n').map(line => JSON.parse(line)));
  }
  return result;
}
test('HTTP, business and arraybuffer failures retain every non-sensitive field in console and files', async t => {
  const output = [];
  t.mock.method(console, 'error', line => output.push(line));
  const response = await loggedFetch(base + '/fail?ticket=secret-value', {}, 'fetch-error');
  assert.deepEqual(await response.json(), details);
  const client = createLoggedAxios('axios-error', { baseURL: base, proxy: false });
  await assert.rejects(client.get('/fail', { responseType: 'arraybuffer' }), err => err.response.status === 500);
  assert.equal((await client.get('/fail', { validateStatus: () => true })).status, 500);
  assert.equal((await client.get('/business')).data.code, 7);
  const errors = (await entries('error')).filter(e => e.context?.endsWith('-error'));
  assert.equal(errors.length, 4);
  for (const { body, reason } of errors) {
    assert.deepEqual(body, { ...(reason === 'business' ? {code: 7} : {}), ...details, password: '[REDACTED]', accessToken: '[REDACTED]' });
  }
  assert.equal(output.filter(x => x.includes('最后一行')).length, 4);
  assert.ok(!output.join('').includes('secret-value'));
  const external = await entries('external');
  for (const err of errors) assert.equal(external.filter(e => e.callId === err.callId).length, 2);
});
test('timeout propagates, binary downloads are intact, SDK and command errors are redacted', async t => {
  t.mock.method(console, 'error', () => {});
  await assert.rejects(loggedFetch(base + '/slow', { signal: AbortSignal.timeout(10) }, 'timeout'));
  const response = await loggedFetch(base + '/download/secret-value');
  assert.equal(await response.text(), 'secret-value');
  startCall('alipay', 'trade.query', 'https://example.invalid', { out_trade_no: 'ORD1' })({
    data: { code: '40004', subMsg: 'payment rejected', sign: 'secret-value' }
  });
  startCall('pre-helper', 'EXEC', 'helper.py')({ error: new Error('password=secret-value'),
    data: { stderr: 'Traceback\n' + details.message, stdout: '{"privateScalarHex":"secret-value"}' } });
  const errors = await entries('error');
  assert.ok(errors.some(e => e.error?.name === 'TimeoutError'));
  assert.ok(errors.some(e => e.context === 'pre-helper' && e.body.stderr.endsWith('最后一行')));
  assert.ok(errors.some(e => e.out_trade_no === 'ORD1'));
  await entries('external');
});
test('parallel requests and inbound notifications keep independent trace and business identifiers', async t => {
  t.mock.method(console, 'error', () => {});
  const responses = await Promise.all([1,2].map(id => fetch(base + '/caller?id=' + id + '&transactionId=TX' + id)));
  const ids = responses.map(r => r.headers.get('x-trace-id'));
  assert.notEqual(ids[0], ids[1]);
  const callback = await fetch(base + '/api/privacy/he/result-notify', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trade_contract_id: 'T3', download_token: 'secret-value' }) });
  const calls = await entries('external');
  ids.forEach((id,i) => {
    const records = calls.filter(e => e.traceId === id);
    assert.equal(records.length, 2);
    assert.ok(records.every(e => e.userId === i+1 && e.transactionId === 'TX'+(i+1)));
  });
  assert.ok(calls.some(e => e.event === 'callback' && e.trade_contract_id === 'T3' &&
    e.traceId === callback.headers.get('x-trace-id')));
});
test('rotate intact records, expire only dated logs and survive write failures', async t => {
  const original = config.maxBytes;
  config.maxBytes = 128;
  t.after(() => { config.maxBytes = original; config.directory = dir; });
  for (let i=0;i<4;i++) logger.system('rotation', { i });
  assert.equal((await entries('system')).filter(e => e.event === 'rotation').length, 4);
  const folder = path.join(dir, 'system');
  assert.ok((await fs.readdir(folder)).length >= 2);
  const old = path.join(folder, '2000-01-01.1.log');
  const keep = path.join(folder, 'keep.log');
  await fs.writeFile(old, 'old');
  await fs.writeFile(keep, 'keep');
  await logger.cleanup();
  await assert.rejects(fs.access(old));
  await fs.access(keep);
  config.directory = keep;
  const errors = [];
  t.mock.method(console, 'error', line => errors.push(line));
  logger.system('write-failure');
  await logger.flush();
  assert.ok(errors.includes('[log-write-error]'));
});

test('valuation and service control proxies retain payloads and enforce the existing regulator role', async t => {
  t.mock.method(console, 'error', () => {});
  const { services } = require('../config/services');
  const before = services.valuationModelUrl;
  const originalControl = process.env.SERVICE_CONTROL_BASE_URL;
  const upstream = express();
  upstream.use(express.json());
  upstream.post('/predict', (req, res) => res.json({ code: 0, payload: req.body, auth: !!req.get('Authorization') }));
  upstream.get('/api/service/catalog/status', (_req, res) => res.json({ active: true }));
  upstream.post('/api/service/classifier/restart', (_req, res) => res.status(502).json({ detail: 'unavailable' }));
  async function listen(app) {
    const srv = app.listen(0, '127.0.0.1');
    t.after(() => { srv.closeAllConnections(); srv.close(); });
    await new Promise(resolve => srv.once('listening', resolve));
    return 'http://127.0.0.1:' + srv.address().port;
  }
  const target = await listen(upstream);
  services.valuationModelUrl = target + '/predict';
  process.env.SERVICE_CONTROL_BASE_URL = target;
  t.after(() => {
    services.valuationModelUrl = before;
    if (originalControl == null) delete process.env.SERVICE_CONTROL_BASE_URL;
    else process.env.SERVICE_CONTROL_BASE_URL = originalControl;
  });
  const api = express();
  api.use(trace, express.json(), (req, res, next) => { req.auth = { identity: req.get('role') }; next(); });
  api.use('/asset', require('../router/asset'));
  api.use('/api/regulator', require('../router/regulatorProxy'));
  const origin = await listen(api);
  const payload = { description: 'test', inputSnapshot: { size: 20 } };
  const response = await fetch(origin + '/asset/valuation/predict', { method: 'POST',
    headers: { Authorization: 'Bearer secret-value', 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  assert.deepEqual(await response.json(), { code: 0, payload, auth: false });
  const control = origin + '/api/regulator/control/api/service/';
  assert.equal((await fetch(control + 'catalog/status')).status, 403);
  const headers = { role: 'regulator' };
  assert.deepEqual(await (await fetch(control + 'catalog/status', { headers })).json(), { active: true });
  const bad = await fetch(control + 'classifier/restart', { method: 'POST', headers });
  assert.equal(bad.status, 502);
  assert.deepEqual(await bad.json(), { detail: 'unavailable' });
  assert.ok((await entries('external')).some(e => e.context === 'regulator' && e.body?.detail === 'unavailable'));
});

test('database callback errors are logged without parameter values, in the originating trace', async t => {
  t.mock.method(console, 'error', () => {});
  const pool = new (require('node:events').EventEmitter)();
  let done;
  pool.query = (_sql, _params, callback) => { done = callback; };
  require('../db/logErrors')(pool);
  const error = Object.assign(new Error("Duplicate entry 'secret-value'"), { sqlState: '23000', code: 'ER_DUP_ENTRY' });
  logger.run('test-query', () => pool.query('INSERT ...', ['secret-value'], err => assert.equal(err, error)));
  done(error);
  const errors = await entries('error');
  assert.ok(errors.some(e => e.event === 'database.query' && e.operation === 'test-query' && e.error.code === 'ER_DUP_ENTRY'));
});
