# 2026-09-09 仓库更新验证

本次仅提交并推送 GitHub main，不更新服务器容器或数据库。

- 包含先前本地已提交的账号权限、用户会话隔离、团队资产共享、后台服务商设置和签名积分许可证更新。
- 补充视频替换输入归档及错误状态、素材预览布局、数据采集页布局、Docker 健康检查修复。
- `npm run build` 通过；Vite 提示主包超过 500 kB。
- 专项测试 12/12 通过：account-management、auth-local-admin-shortcut、user-session-isolation、credits、video-inputs、sites-worker。
- 全量测试 93 项：86 通过，7 失败。失败文件：auth-audit、auth-bootstrap、collector-records、digital-human-records、image-decomposer、image-references、library-collections。涉及旧身份创建/登录和权限预期，需进一步校准用例与当前契约；不应宣称全量验收通过。
- 初次沙箱内集成测试因回环端口 EPERM 失败，上述结果来自授权环境重跑。
- 本地 Word 说明及其临时生成脚本、字体配置未纳入部署源码提交。

服务器升级前仍需一致性数据备份、数据库迁移检查、生产登录及管理员权限验收，再安排容器切换。
