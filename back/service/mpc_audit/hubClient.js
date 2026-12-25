'use strict';

const fs = require('fs');
const path = require('path');
const { createLoggedAxios } = require('../httpLogger');

// PAM Hub 审计中台客户端。
//
// 认证使用 back/config/mpcAudit.local.json 中的 Hub PCC 服务凭据。
function readTokenFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch (error) {
    return '';
  }
}

function getHubBaseUrl() {
  let local = {};
  try { local = require('../../config/mpcAudit.local.json'); } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
  return String(
    local.hubApiBaseUrl ||
    'http://127.0.0.1:18140'
  ).replace(/\/+$/, '');
}

function getHubToken() {
  let local = {};
  try { local = require('../../config/mpcAudit.local.json'); } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
  if (local.pccAuditToken) return String(local.pccAuditToken).trim();
  const tokenFile = path.join(__dirname, '..', '..', '.pcc-audit-token');
  const fileToken = readTokenFile(tokenFile);
  if (fileToken) {
    return fileToken;
  }

  const error = new Error(
    'Hub PCC 服务凭据未配置：请在 back/config/mpcAudit.local.json 配置 pccAuditToken'
  );
  error.statusCode = 503;
  throw error;
}

function createHubClient(options = {}) {
  const baseURL = String(options.baseUrl || getHubBaseUrl()).replace(/\/+$/, '');
  const token = options.token || getHubToken();
  return createLoggedAxios('mpc-audit-hub', {
    baseURL,
    timeout: options.timeout || 60000,
    headers: {
      'X-PCC-Token': token,
      'Content-Type': 'application/json'
    }
  });
}

// Hub 只接受 ^[a-zA-Z0-9\-_]+$ 且长度 ≤ 64 的合同/交付编号。
function sanitizeHubId(value, fallbackPrefix) {
  const raw = String(value == null ? '' : value).trim();
  const normalized = raw.replace(/[^a-zA-Z0-9\-_]/g, '_');
  if (normalized && normalized.length <= 64) {
    return normalized;
  }
  const crypto = require('crypto');
  const digest = crypto.createHash('sha256').update(raw || fallbackPrefix).digest('hex').slice(0, 16);
  return `${fallbackPrefix}_${digest}`.slice(0, 64);
}

function buildHubIds({ transactionId, businessContractId, suffix }) {
  // suffix 用证据摘要：同一份证据重试保持幂等，证据变化（例如抽样后）
  // 会得到新的 delivery_id，避免 Hub 因同键换证据返回 409。
  const deliveryBase = suffix ? `ATT_${transactionId}_${suffix}` : `ATT_${transactionId}`;
  return {
    pccContractId: sanitizeHubId(businessContractId || transactionId, 'MPC'),
    deliveryId: sanitizeHubId(deliveryBase, 'ATT')
  };
}

async function submitAudit(client, { pccContractId, deliveryId, evidence }) {
  const response = await client.post('/hub/audit/submit', {
    pcc_contract_id: pccContractId,
    delivery_id: deliveryId,
    method: 'MPC',
    evidence
  });
  return response.data;
}

async function getAuditStatus(client, eventId) {
  const response = await client.get(`/hub/audit/${encodeURIComponent(eventId)}/status`);
  return response.data;
}

module.exports = {
  getHubBaseUrl,
  getHubToken,
  createHubClient,
  sanitizeHubId,
  buildHubIds,
  submitAudit,
  getAuditStatus
};
