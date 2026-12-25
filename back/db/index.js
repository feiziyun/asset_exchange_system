const mysql = require('mysql2');
const config = require('../config/database.json');

//创建连接
const db = mysql.createPool({
  ...config,
})

//对外暴露
require('./logErrors')(db);
module.exports = db;
