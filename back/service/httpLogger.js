const axios = require('axios');
const { randomUUID } = require('node:crypto');
const logger = require('./logger');

function businessFailure(context, body, url) {
  if (context === 'hub-launch' && url.endsWith('/launches')) return !body?.ticket || !body?.entry_url;
  if (context === 'hub-directory') return !Array.isArray(body?.nodes);
  if (context === 'pcp' && /\/(he|pre|fl)\/contract$/.test(url) &&
      !(body?.data?.pcc_contract_id || body?.pcc_contract_id || body?.data?.contract_id || body?.contract_id)) return true;
  if (context === 'certificate-generate' && body && typeof body === 'object') {
    return Boolean(body.warning) || String(body.status).toLowerCase() !== 'success';
  }
  if (context === 'certificate-address') return !(body?.ethereum?.address || body?.address);
  if (context === 'valuation') return body?.code !== 0;
  if (context === 'alipay') return String(body?.code) !== '10000';
  if (context === 'chain' && !url.endsWith('/DynamicCertConfig')) return Number(body?.code) !== 0;
  if (context === 'digital-contract') return !(body?.code === 200 || (url.endsWith('/receive-key') && body?.status === 'ok'));
  if (url.includes('/contract/datacatalog/')) return body?.bizCode !== 'SUCCESS';
  if (!body || typeof body !== 'object') return false;
  if (body.success === false || body.ok === false || body.error ||
      /^(failed|error|failure)$/i.test(body.status) || (body.bizCode && body.bizCode !== 'SUCCESS')) return true;
  if (context === 'mpc') return body.code != null && body.code !== 0;
  return body.code != null && !/^(0+|2\d\d|ok|success)$/i.test(String(body.code));
}

function safeUrl(raw) {
  try {
    const url = new URL(raw);
    return url.origin + url.pathname;
  } catch { return String(raw || '').split(/[?#]/)[0]; }
}

function startCall(context, method, rawUrl, body, params) {
  const started = Date.now();
  const url = safeUrl(rawUrl);
  const omitSource = context === 'classification' || url.endsWith('/fingerprint');
  const request = omitSource ? '[source omitted]' : logger.preview(body);
  const meta = { context, method: String(method || 'GET').toUpperCase(), url,
    traceId: logger.current()?.traceId || randomUUID(), callId: randomUUID(),
    ...logger.identifiers(request, params) };
  let query;
  try { query = Object.fromEntries(new URL(rawUrl).searchParams); } catch { /* SDK or command */ }
  logger.write('external', 'request', { ...meta, query: logger.preview(query), body: request });
  return ({ status, data, error, bytes, failed, contentType = '' }) => {
    let invalidJson = false;
    if (Buffer.isBuffer(data) || data instanceof ArrayBuffer) {
      const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (/json/i.test(contentType) || (status >= 400 && !buffer.includes(0))) data = buffer.toString();
      else { bytes = buffer.length; data = undefined; }
    }
    if (typeof data === 'string' && (/json/i.test(contentType) || /^\s*[\[{]/.test(data))) {
      try { data = JSON.parse(data); } catch { invalidJson = /json/i.test(contentType); }
    }
    let bad = Boolean(error || status >= 400 || invalidJson);
    if (!bad) {
      try { bad = failed ?? businessFailure(context, data, url); }
      catch { bad = true; } // Unexpected remote field types must not interrupt the caller.
    }
    logger.write('external', bad ? 'error' : 'response', {
      ...meta, ...logger.identifiers(data, data?.data), status, duration_ms: Date.now() - started, bytes,
      reason: status >= 400 ? 'http' : error ? 'exception' : invalidJson ? 'invalid-json' : bad ? 'business' : undefined,
      error: error && logger.errorDetails(error), body: bad ? data : logger.preview(data),
    }, bad);
  };
}

async function loggedFetch(url, options = {}, context = 'fetch') {
  const finish = startCall(context, options.method, String(url), options.body);
  let response;
  try { response = await fetch(url, options); }
  catch (error) { finish({ error }); throw error; }
  const { status } = response;
  const contentType = response.headers.get('content-type') || '';
  const bytes = response.headers.get('content-length') || undefined;
  // Read a separate branch. Never consume the caller's response or clone successful file streams.
  if (!response.body) {
    finish({ status, bytes });
  } else if (response.ok && (/image\/|audio\/|video\/|octet-stream|zip|pdf|event-stream|text\/csv/i.test(contentType)
      || response.headers.has('content-disposition'))) {
    finish({ status, bytes, failed: false });
  } else {
    try {
      logger.track(response.clone().text().then(
        data => finish({ status, data, contentType }),
        error => finish({ status, error }),
      ));
    } catch (error) { finish({ status, error }); }
  }
  return response;
}

function createLoggedAxios(context = 'axios', options = {}) {
  const client = axios.create(options);
  client.interceptors.request.use(config => {
    let url = config.url;
    try { url = client.getUri(config); } catch { /* Axios handles invalid URLs. */ }
    config.finishExternalLog = startCall(context, config.method, url, config.data, config.params);
    return config;
  });
  function complete(config, response, error) {
    const finish = config?.finishExternalLog || startCall(context, config?.method, config?.url || options.baseURL);
    finish({ status: response?.status, data: response?.data, contentType: response?.headers?.['content-type'], error });
  }
  client.interceptors.response.use(response => {
    complete(response.config, response);
    return response;
  }, error => {
    complete(error.config, error.response, error);
    return Promise.reject(error);
  });
  return client;
}

module.exports = { loggedFetch, createLoggedAxios, startCall, preview: logger.preview };
