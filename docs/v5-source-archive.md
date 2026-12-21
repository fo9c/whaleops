# WhaleOps V5 源码归档

标签 `whaleops-v5-source` 保存 0.5.0 工作区的最终源码快照，包含数字人口播可靠性修复、桌面首次设置、激活后返回登录、正负积分兑换、首页本地示例与两套宣传片工程。已发放的 V5 安装包独立保存，不保证与本次源码逐字节对应。

## 恢复开发

使用 Node.js 24 和 npm，在干净目录中运行以下命令。

```sh
git clone --branch whaleops-v5-source https://github.com/fo9c/whaleops.git
cd whaleops
npm ci
npm run build
npm run dev
```

开发前确认数据目录。macOS 默认使用 ~/Library/Application Support/whaleops，Windows 使用 %APPDATA%/whaleops。隔离调试应显式指定独立 YINGYAN_DATA_DIR。Docker 使用 YINGYAN_DATA_PATH 指向已确认的持久化目录，切勿把新建空目录当成历史库。Git 不包含私钥、用户数据库、模型密钥、用户作品或浏览器登录状态。授权签发端及其私钥独立维护。

## 核心设计索引

- 镜头边界检测和转写对齐见 src/shot-timeline.js 和 src/shot-recognition.js。
- 多模态分段、证据校验与局部修复见 src/video-breakdown-analysis.js、shared/video-breakdown-report.mjs 和 server/video-breakdown-recovery.mjs。
- 同款改写和分镜重用见 server/one-click-remake-revision.mjs、src/remake-turbo.js。数字人任务一致性见 docs/digital-human-reliability.md。
- 任务路由见 shared/task-model-routing.mjs。计费和离线积分迁移见 server/credit-pricing.mjs 与 docs/signed-credit-deductions.md。
- 桌面首次启动和迁移见 docs/desktop-first-run-v5.md、docs/desktop-data-upgrade.md。宣传片分别在 video-projects 下独立安装依赖。
