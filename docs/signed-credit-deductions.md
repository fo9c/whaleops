# 正负积分兑换码

- WHALE-L1 继续使用原有 Ed25519 签名、百万分之一积分和兑换截止时间。amt 可为正或负，但不能为零。WHALE-A1 软件期限码不变。
- 正数充值；负数从共享钱包扣回，写入 adjustment 流水并注明扣减码兑换，不改历史充值或消费记录，不算模型消费或退款。
- 扣减、兑换计数、防重和流水在同一事务完成。余额不足拒绝，余额不变、兑换次数不变，原码可稍后再兑；同库不能换账号重复兑换。
- 常规 grantCredits / consumeCredits 仍只接受正数，不放宽其他计费接口。
- 旧库启动升级前由 SQLite 创建完整 .before-signed-credits-时间戳.bak 快照，然后事务复制两张积分码表，保留所有旧数据及外键；校验失败回滚。新库直接使用允许非零金额的结构。
- 后台激活码管理及独立 License Studio 均支持填写负数。用户兑换结果区分增加和扣减，流水标注扣减码兑换。
- 旧安装包不会因为签发端更新而支持负数，客户必须更新兑换端。离线独立数据库仍可各兑一次，不提供远程强制扣回。
- 管理员默认登录密码已按本次用户指定值更新哈希；显式 YINGYAN_ADMIN_PASSWORD 配置继续优先。独立签发密码未变，密钥及软件授权验证不变。

验证使用临时数据库，不兑换正式工作台的积分码。运行 `node --test tests/negative-credit-codes.test.mjs tests/credits.test.mjs tests/shared-credits.test.mjs tests/license-trust.test.mjs`。
