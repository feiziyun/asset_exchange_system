const serverConfig = require('./server.json');
const paths = require('./paths.json');
const digitalContractConfig = require('./digital-contract.json');
let pcpConfig = {};
try {
  pcpConfig = require('./pcp.local.json');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND' || !error.message.includes('pcp.local.json')) throw error;
}

// Change service hosts and ports here when installing on another server.
const LOCAL_SERVICE_HOST = '127.0.0.1';
const OMNIPRINT_HOST = '10.112.191.163';
const buildLocalUrl = (port, pathname = '') => `http://${LOCAL_SERVICE_HOST}:${port}${pathname}`;
const buildOmniPrintUrl = (port) => `http://${OMNIPRINT_HOST}:${port}`;
const defaultPcpBaseUrl = buildLocalUrl(8130);

const services = {
  digitalContractEnabled: digitalContractConfig.enabled === true,
  digitalContractBaseUrl: digitalContractConfig.baseUrl || '',
  digitalContractPublicKeyPath: digitalContractConfig.publicKeyPath || '',
  digitalContractPrivateKeyPath: digitalContractConfig.privateKeyPath || '',
  digitalContractModelDir: digitalContractConfig.modelDir || '',
  localBackBaseUrl: buildLocalUrl(serverConfig.port),

  chainBaseUrl: buildLocalUrl(8848, '/pre'),
  mintChainBaseUrl: buildLocalUrl(8009, '/pre'),

  certGenerateUrl: buildLocalUrl(9081),
  certGenerateTimeoutMs: 30 * 60 * 1000,
  certAddressTimeoutMs: 5 * 60 * 1000,
  certCaQueryTimeoutMs: 30 * 1000,
  certCaRenewTimeoutMs: 60 * 1000,
  certCaBaseUrl: buildLocalUrl(8090),
  certStoreRoot: paths.certificateStoreRoot,
  certFileRoot: paths.certificateFileRoot,
  certAdditionalSdkRoot: paths.certificateAdditionalSdkRoot,
  certAddrBaseUrl: buildLocalUrl(9092),

  valuationModelUrl: 'http://10.112.191.163:8039/predict',
  classificationBaseUrl: buildLocalUrl(8007),
  classificationDirectBaseUrl: 'http://10.112.191.163:8007',
  dataCatalogBaseUrl: buildLocalUrl(8008),
  dataCatalogPlatformUrl: buildLocalUrl(8008),
  dataCatalogPlatformName: '数字资产交易平台',
  dataCatalogPlatformDid: 'did:web:data.web',
  dataCatalogPlatformPublicUrl: 'http://10.112.191.163',
  dataCatalogOrgDid: 'did:web:data.web',

  omniprint: {
    text: buildOmniPrintUrl(8110),
    image: buildOmniPrintUrl(8111),
    audio: buildOmniPrintUrl(8112),
    video: buildOmniPrintUrl(8113),
  },

  pcpBaseUrl: pcpConfig.baseUrl || defaultPcpBaseUrl,
  pcpHeBaseUrl: pcpConfig.heBaseUrl || pcpConfig.baseUrl || defaultPcpBaseUrl,
  pcpPreBaseUrl: pcpConfig.preBaseUrl || pcpConfig.baseUrl || defaultPcpBaseUrl,
  pcpFlBaseUrl: pcpConfig.flBaseUrl || pcpConfig.baseUrl || defaultPcpBaseUrl,
  pcpClientId: pcpConfig.clientId || 'trading-system',
  pcpClientSecret: pcpConfig.clientSecret || '',
  pcpCallbackBaseUrl: pcpConfig.callbackBaseUrl || '',
  pcpNotifyClientId: pcpConfig.notifyClientId || '',
  pcpNotifyClientSecret: pcpConfig.notifyClientSecret || '',
  pccPreRoot: paths.pccPreRoot,
  preDecryptPythonCandidates: paths.preDecryptPythonCandidates,

  mpcBaseUrl: buildLocalUrl(28090, '/api/v1'),
  vmHostBaseUrl: buildLocalUrl(8000),
  vmServiceBaseUrl: buildLocalUrl(18080, '/api'),
  remoteJsonUrl: buildLocalUrl(8081, '/api/recv-json'),
  remoteFileUrl: buildLocalUrl(8082, '/api/recv-file'),
  remoteKeyUrl: buildLocalUrl(8080, '/api/receive-key'),
  pamWebBaseUrl: buildLocalUrl(5174),
  pamApiBaseUrl: buildLocalUrl(8140),
};

module.exports = { LOCAL_SERVICE_HOST, buildLocalUrl, services };
