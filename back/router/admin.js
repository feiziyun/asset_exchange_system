// 导入express模块
const express = require('express');
// 使用express框架的路由
const router = express.Router();
// 导入admin路由处理模块
const adminHandler = require('../router_handle/admin');
const walletService = require('../service/wallet');

// 用户管理
router.get('/users', adminHandler.getUserList);
router.post('/users', adminHandler.createUser);
router.patch('/users/:id/status', adminHandler.updateUserStatus);
router.patch('/users/:id/identity', adminHandler.updateUserIdentity);
router.post('/users/:id/wallet-credit', async (req, res) => {
  try {
    const data = await walletService.creditByAdmin(req.auth.id, req.params.id, req.body?.amount);
    return res.send({ status: 0, message: '钱包充值成功', data });
  } catch (error) {
    return res.status(error.statusCode || 500).send({ status: 1, message: error.message || '钱包充值失败' });
  }
});
router.get('/assets', adminHandler.listAdminAssets);
router.get('/orders', adminHandler.listAdminOrders);
router.get('/audit-nodes', adminHandler.getAuditNodes);
router.get('/audit-nodes/credentials', adminHandler.getAuditNodeCredentials);
router.post('/audit-nodes/:nodeId/credentials', adminHandler.saveAuditNodeCredentials);

// 链上信息
router.get('/chain-info', adminHandler.getChainInfo);

// 资产管理
router.patch('/asset/:id/status', adminHandler.updateAssetStatus);

// 向外暴露
module.exports = router;
