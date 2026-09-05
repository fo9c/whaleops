# tool.jingyuintel.com 部署记录

最新状态：HTTPS 已上线。以下分阶段记录中的待办，已由文末最终验收更新。

目标服务器：118.178.230.104。用户要求保留现有服务，遇到重载、重启等主要操作先停下。

## 已执行

- 验证服务器专用 Deploy Key 可读取私有仓库；安装 Git；源码克隆至 `/opt/whale-ai`，版本 `768df86`。
- 创建 `/opt/whale-ai-data`（权限 700），独立挂载为容器 `/data`。没有复制本机数据库、密钥、素材或历史数据。
- 创建独立配置 `/opt/whale-ai-deploy/compose.yaml`，项目名 `whale-ai-tool`，容器名 `whale-ai-app`，镜像 `whale-ai:768df86`，加入 `edge_gateway`，没有宿主机端口映射。
- 使用独立 Dockerfile，原仓库 Dockerfile 不变。Docker Hub 超时后改用 `public.ecr.aws/docker/library/node:22-bookworm-slim`；Debian 下载停滞后仅取消该构建并将构建内软件源改成阿里云镜像，保留包签名验证。
- 前端编译通过。镜像完整构建及运行结果见后续验收记录。
- 保存待应用路由 `/opt/whale-ai-deploy/tool.nginx.pending.conf`，没有写入活动网关配置。
- 服务器操作记录 `/opt/whale-ai-deploy/DEPLOYMENT.md`；构建日志 `build.log`；原服务容器 ID/启动时间基线 `baseline.txt`。
- 原网关 `nginx -t` 通过，GEO 和财务域名在服务器本机 HTTPS 检查均为 200。

## 尚未启用

- 活动路由文件为 `/opt/platform-gateway/nginx.conf`，证书目录 `/opt/platform-gateway/certs`；当前只有 work/finance 证书。
- 待准备 tool 域名证书、访问保护及完整路由验证。项目 README 说明用于可信局域网，身份选择并不是安全认证。
- 未重载/重启网关或 Docker，未更改 DNS。
- 更新应沿用独立 Compose 和数据目录，不删除数据目录或运行 `down -v`。

## 最终容器验收

- 镜像构建成功：`whale-ai:768df86`，镜像 ID 前缀 `6a08c5984670`。
- `whale-ai-app` 首次启动成功，Docker 健康状态 `healthy`。
- 容器自身和现有网关到新容器的 `/api/health` 均返回 `{"ok":true}`；自身 HTTP 状态为 200。
- 挂载目录生成真实 SQLite：`/opt/whale-ai-data/yingyan.db`，同时存在 WAL/SHM 文件。
- HostConfig.PortBindings 为空，无宿主机公开端口。
- 原有全部七个容器 ID 和 StartedAt 与部署前基线一致；GEO、财务 HTTPS 均为 200；活动网关配置检查通过。
- 按用户要求停在网关应用/重载前。公网部署尚未完成；tool 证书、访问保护、路由验证及生效仍待处理。

## 用户授权重载后的预检

- 2026-09-07 03:46 UTC：备份 `/opt/whale-ai-deploy/nginx.conf.before-tool-20260907T034629Z` 已生成，SHA256 与活动配置一致：`ebf267c5625266f209b4ef46db3b6eb17d8cafa8ed9f4e0ad956aa50f2f7f6b0`。
- 服务器解析 tool 为 `118.178.230.104`。现有 work/finance 证书 SAN 均不包含 tool，没有可用 tool 证书，HTTPS 草稿尚不可加载。
- 活动配置未覆盖，未执行 reload；原 nginx 配置检查通过。需要先获得 tool 域名证书及对应私钥，再验证合并配置并执行已授权平滑重载。

## HTTPS 最终上线（2026-09-07）

- 用户授权免费证书申请、备份后平滑重载，并明确选择暂不加共享访问密码、直接公开。
- 已签发 Let's Encrypt 证书，有效期至 2026-12-06；生产证书保存在 `/opt/whale-ai-deploy/letsencrypt/live/tool.jingyuintel.com/`，网关使用 `/opt/platform-gateway/certs/tool.jingyuintel.com.pem` 和 `.key`。
- 活动网关仅追加 tool 配置，原有前 1574 字节与备份完全相同。HTTP 保留 ACME 验证路径，其他请求跳转 HTTPS；HTTPS 转发 `whale-ai-app:8234`，支持长请求及上传。
- 两次平滑重载分别启用验证路径和 HTTPS；每次 `nginx -t` 通过，没有容器重启。
- 从公网直连服务器验证 work、finance、tool：全部 HTTPS 200，证书校验结果 0。tool `/api/health` 返回 `{"ok":true}`。
- 原七个容器 ID 和启动时间均与部署基线一致；新容器 healthy，挂载仍为 `/opt/whale-ai-data:/data`。
- 独立 systemd timer `whale-ai-cert-renew.timer` 已启用，每日两次检查（随机延迟最多一小时）。续期成功后钩子备份证书、安装证书、检查 Nginx 并平滑重载；失败恢复旧证书。
- `certbot renew --dry-run` 模拟续期成功。未执行计费模型生成测试。

## 网关回滚步骤（仅需要回滚时执行）

1. 停止新工具证书定时器：`systemctl stop whale-ai-cert-renew.timer`。
2. 将 `/opt/whale-ai-deploy/nginx.before-cert-20260907.conf` 的内容恢复到 `/opt/platform-gateway/nginx.conf`，保留目标文件 inode，不能用替换 inode 的重命名方式覆盖此单文件 bind mount。
3. 执行 `docker exec platform-gateway nginx -t`，通过后执行 `docker exec platform-gateway nginx -s reload`。
4. 验证 work、finance HTTPS 正常。此回滚会撤下 tool 入口，不删除应用容器或数据库。

新增备份：`nginx.before-cert-20260907.conf`（原始网关），`nginx.before-https-20260907.conf`（只含验证入口的过渡网关），均在 `/opt/whale-ai-deploy/`。

## 2026-09-09 应用更新

- 服务器源码由 `768df86` 快进至 GitHub `main` 的 `1a8e0aaaac9160dd7254d38fc7e1968779a192a5`。
- 使用服务器专用 ECR Node 基础镜像和阿里云 Debian 软件源构建 `whale-ai:1a8e0aa`；镜像 ID 前缀 `56baedcdf0cf`。
- 切换前确认没有运行中的视频任务；两条现有视频记录均为成功状态。
- 只停止并重建 `whale-ai-app`。完整停机数据备份位于 `/opt/whale-ai-backups/20260909T001700Z-before-1a8e0aa/whale-ai-data.tgz`，权限 600，SHA-256 为 `caa7dafb0c08353178d757294fe0e7016f6354558e3c33590ccb9e5dd59cb4ac`；同目录保留旧 Compose、Dockerfile 和容器 inspect 信息。
- 数据继续挂载 `/opt/whale-ai-data:/data`；生产管理员密码存于 `/opt/whale-ai-deploy/production.env`（600）并由 Compose `env_file` 注入，不使用代码默认密码。
- 新容器健康，公网首页和健康接口为 200。真实 Cookie 流程的管理员登录与管理接口为 200；匿名管理接口及公网本机快捷入口为 403。
- 数据抽查保留 9 个资产、1 个素材、2 个视频记录。所有原有非工具容器 ID 和启动时间不变；work、finance、tool 均为 HTTPS 200，证书验证通过。
- 网关不需要重载；证书自动续期 timer 保持 active。
