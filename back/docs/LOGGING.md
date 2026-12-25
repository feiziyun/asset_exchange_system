# 交易系统日志

默认目录为当前项目的 back/logs，由后端运行用户自动创建。容器部署时请持久化该目录。无需建表。日志可能包含业务信息，建议限制为运维人员可读。

每行是一条 JSON 记录，时间使用北京时间。按日分文件，超过 50 MiB 时使用同一天的 .1.log、.2.log 等续写。单条超长记录保持完整。每天首次写入时按日期清除过期文件。规则见 config/logger.js。

| 目录 | 内容 | 保留时间 |
| --- | --- | --- |
| external | 外部请求、响应、异常、交付和支付通知，以及本地计算辅助程序 | 30 天 |
| error | 外部调用失败、请求失败、数据库和程序异常 | 90 天 |
| system | 请求处理结果、启动关闭、业务步骤和定时任务 | 30 天 |

## 定位异常

在 back 目录执行以下命令。先从浏览器 Network 响应头 X-Trace-Id 或错误日志找到请求编号。

~~~sh
tail -n 10 "$(ls -t logs/error/*.log | head -1)"
grep -F '填写请求编号' logs/{external,error,system}/*.log
~~~

同一请求使用相同的 traceId，其中每次外部调用都有独立 callId。回调是新的请求，使用订单、交易、任务或合约编号关联。external 与 error 中同一个 callId 的错误属于同一次调用。日志不会把内部错误详情额外发送给浏览器。

正常请求和成功响应只保留脱敏摘要。失败时保存收到的文本或 JSON 错误内容，隐藏凭据、密钥、签名等敏感字段。文件和二进制数据只记录元信息。超时、断网等没有响应正文时记录异常和底层原因。若磁盘不可写，控制台提示 log-write-error，不阻止业务执行。

## 部署

前端模型估值和服务管理现在通过交易后端访问。前后端请一起更新。服务地址在 back/config/services.js 和 back/config/regulator.json 中维护，修改后重启后端。

| 用途 | 配置项 | 配置文件 |
| --- | --- | --- |
| 估值模型预测地址 | valuationModelUrl，包含 /predict | config/services.js |
| 服务启停控制地址 | serviceControlBaseUrl，不含 /api/service | config/regulator.json |

确认后端能访问目标服务。服务管理沿用监管方和管理员权限。浏览器打开独立审计系统后，独立系统内部的操作请查看其自身日志。
