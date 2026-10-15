# 鲸鱼 AI 视频网站 · Whaleops

面向企业内部员工的 AI 电商内容生产工具。项目包含 React/Vite 界面、本地 Node API、SQLite 数据库和阿里云百炼 OpenAI 兼容接口连接。Windows 当前稳定交付采用启动本地服务并打开系统浏览器的安装 EXE；同时保留可独立验收的 Electron 窗口发行线，待 Windows 真机验收完成后再决定是否提升为默认交付。

## 当前能力

- 文本模型调用：面向开发者的基础模型 Playground，默认 `qwen3.8-flash`；System Message 可见、可编辑或清空，不添加任何隐藏业务提示词；支持基础测试问题、完整模型列表、原始兼容参数、Thinking 默认关闭、SSE 流式输出、安全 GFM Markdown（标题、加粗、列表、代码、表格）、Request/Response 查验和可删除的本地历史记录。
- 图像模型调用：面向开发者的 Qwen-Image Playground，支持文生图、1–3 张参考图编辑/融合、1–6 张输出、完整百炼原生参数、OpenAI Images 高级兼容字段、Request/Response/Metrics 查验和可删除的 SQLite 调用记录。
- 设置中心：统一管理阿里云百炼服务地址、Workspace ID、默认模型和 API Key，并支持模型列表连接测试。
- 视频模型调用：面向开发者的 Wan 3.0 All-in-One Playground，支持文生、首帧、首尾帧、全模态参考、视频编辑、视频延长与文件/网页参考；本地图片以 Base64 发送，本地视频、音频和文档自动上传到百炼临时存储。
- 视频参数与任务：地域、模型、分辨率、比例、2–30 秒或智能时长、音频、随机种子、提示词改写、水印、兼容扩展字段，以及异步创建、15 秒轮询、真实视频预览和 SQLite 任务历史。
- API 请求查验：文字、图像和视频工具均可查看脱敏后的 Request JSON、原始 Response、usage、耗时和 request ID。
- 爆款视频复刻：保留既有静态交互原型，后续继续扩展真实服务。
- Windows 桌面安装版：安装 EXE 携带 Node、后端依赖和采集浏览器，启动本机回环服务并打开系统浏览器；数据与安装目录分离，支持单实例复用和开始菜单停止服务。详见 [`docs/windows-desktop-package.md`](docs/windows-desktop-package.md)。
- Electron 实验发行版：自包含窗口、Node/SQLite、本地 API 和采集浏览器，使用随机回环端口与独立用户数据目录。便携版构建命令为 `npm run desktop:build:electron:win`；推荐的 Windows NSIS 安装版构建命令为 `npm run desktop:build:electron:win:installer`。安装版只在安装时展开完整资源，后续启动直接运行已安装文件；升级与回滚约定见 [`docs/desktop-upgrade-plan.md`](docs/desktop-upgrade-plan.md)。

> 文字、图像和视频工具已接入真实百炼接口并复用同一 API Key；文字走 OpenAI 兼容端点，Qwen-Image 与 Wan 3.0 按官方要求走 Workspace 原生端点。只有员工主动点击调用按钮时才会创建模型任务。API Key 不会回传到前端，保存时使用本机随机密钥和 AES-256-GCM 加密。

## 本地配置与数据

- 开发数据保存在项目的 `.data/` 目录，已加入 `.gitignore`。
- Windows 安装版的数据保存在 `%APPDATA%\\whaleops\\`（也支持明确配置的自定义目录）。
- SQLite 保存服务商元数据、文本对话与模型运行记录，以及图像和视频调用的请求 JSON、参数、响应、任务状态、结果 URL、耗时和请求 ID；各类调用记录均支持显式确认后删除。API Key 以加密字段保存，解密密钥单独存放且权限为仅当前用户可读写。

从百炼导出的纵向 CSV 导入服务商配置：

```bash
npm run provider:import -- "/absolute/path/to/api-key.csv"
```

导入命令只输出服务商、Workspace、默认模型和是否存在 Key，不打印密钥内容。

## 在另一台电脑继续开发

准备 Node.js 22 或更高版本，然后执行：

```bash
git clone <仓库地址>
cd "克隆后的项目目录"
npm install
npm run dev
```

页面地址：`http://127.0.0.1:5174/`

开发阶段只运行页面服务即可，修改代码后浏览器会自动刷新；确认功能后使用 `npm run windows:installer` 生成 Windows 浏览器服务安装 EXE；需要验收 Electron 便携版时使用 `npm run desktop:build:electron:win`，需要验收 Electron 安装版时使用 `npm run desktop:build:electron:win:installer`。两条发行线都必须在源码目录外验证激活、登录、持久化和退出清理。

## Windows 10 局域网预览

在作为主机的 Windows 10 电脑上拉取项目并安装依赖，然后执行：

```powershell
pnpm dev:lan
```

该命令仅将前端 `5174` 端口监听到局域网；本地 API 继续限定在 `127.0.0.1:8234`，浏览器的 `/api` 请求由 Vite 在主机内部转发。在 Windows 防火墙提示中只允许“专用网络”，再通过 `ipconfig` 查看 Wi-Fi 网卡的 IPv4 地址。同一 Wi-Fi 下的其他设备访问：

```text
http://<Windows IPv4>:5174/
```

例如：`http://192.168.1.108:5174/`。不要在路由器上做公网端口映射；这个模式只用于可信任的内部 Wi-Fi 和开发预览。

## Windows 10 Docker 部署（推荐）

这个方式不需要在 Windows 上单独安装 Node.js、Nginx 或 Chromium。Docker Compose 当前构建一个 `whaleops:latest` 镜像，在同一容器内提供网页和 API 服务；无需在 Docker Desktop 界面里手动创建镜像。

### 第一次部署

1. 安装并启动 [Docker Desktop](https://www.docker.com/products/docker-desktop/)，安装时使用 WSL 2 后端。Windows 10 需为 64 位并启用虚拟化。
2. 安装 Git，或先从 GitHub 下载并解压项目。
3. 双击 `deploy\windows\01-first-deploy-and-start.cmd`。它会检查 Docker、创建数据目录、构建镜像、启动服务并打开页面。首次构建需下载 Node、Nginx 和 Chromium 镜像层，会比以后慢。

本机打开 `http://localhost:8234/`。同一 Wi-Fi 的其他电脑打开 `http://<Windows 主机 IPv4>:8234/`。可在 Windows 终端运行 `ipconfig`，在 Wi-Fi 网卡下查看 IPv4。如果 Windows 防火墙询问，只允许“专用网络”。

### 以后双击哪个文件

- `02-start.cmd`：启动当前版本并打开页面。
- `03-update-backup-and-start.cmd`：先停止服务并备份数据，然后拉取 GitHub 最新代码、重建并启动。
- `04-stop.cmd`：停止容器，不删除数据。

SQLite 数据库、加密密钥、设置、审计记录、生成素材和平台登录会话默认保存在项目的 `.data` 目录，不在 Docker 镜像中。重建或更新镜像不会删除它们。备份位于 `backups\data-日期时间`。要改网页端口或数据位置，先复制 `.env.docker.example` 为 `.env` 后修改；Windows 自定义数据路径请使用正斜杠，例如 `D:/JingyuAIData`。

Docker Compose 默认仅信任所配置网页端口的 `localhost`、`127.0.0.1` 和 `::1` 来源。通过局域网地址或域名访问时，必须在 `.env` 中明确设置完整来源，例如 `YINGYAN_ALLOWED_ORIGINS=http://192.168.1.108:8234,https://ai.example.internal`；需要同时使用本机地址时也将它加入列表。多个来源用英文逗号分隔，不支持通配符。可信代理的 Host / 转发头不会自动授权新域名；这避免恶意域名解析到本机时绕过来源验证。

积分规则由 API 在启动时统一加载。当前新工作台默认获得 50 积分，计价约定为 1 元 = 10 积分；可在 `.env` 中用 `YINGYAN_INITIAL_CREDITS` 调整初始额度，用 `YINGYAN_CREDIT_PRICING_VERSION` 标记规则版本，用 `YINGYAN_CREDIT_PRICING_SOURCE` 标记规则来源，并通过 `YINGYAN_CREDIT_PRICING_JSON` 按调用类型或具体模型覆盖价格。修改计价环境变量后需要重启 API 容器，历史扣费会保留原规则版本和来源。

> 不要执行 `docker compose down -v`，也不要手动删除 `.data`。本项目只适合放在可信任的局域网，不要直接映射到公网。

## 常用命令

```bash
# 同时启动本地 API 与网页开发服务
npm run dev

# 在可信任的局域网暴露网页预览，API 仍仅本机可见
pnpm dev:lan

# 仅启动本地 API
npm run api

# （兼容诊断）启动旧 Electron 开发窗口
npm run desktop:dev

# 生成网页构建产物
npm run build

# 运行站点适配测试
npm run test:sites

# 构建并验证 Windows 浏览器服务安装版
npm run desktop:build
```

## 主要目录

```text
src/          React 页面与样式
public/       页面图片素材
server/       本地 API、SQLite、Key 加密与百炼调用
electron/     兼容诊断用的旧 Electron 主进程与预加载脚本
scripts/      开发、构建和检查脚本
tests/        页面服务测试
references/   选定的设计方向参考
qa/           设计与运行检查证据
```

## 技术栈

- React 19
- Vite 6
- Windows 安装版：包内 Node 22、SQLite 与 Chromium；不需要用户另装技术栈
- Electron 44（仅开发/兼容诊断脚本）
- Lucide 图标

## Docker 命名与历史版本

项目统一称为“鲸鱼 AI 视频网站”，应用名为 Whaleops。Compose 项目名为 `whaleops`，当前构建镜像为 `whaleops:latest`。旧分离架构镜像统一命名为 `whaleops-web:<版本>` 和 `whaleops-api:<版本>`；9月7日整合镜像保留为 `whaleops:legacy-20260907`。镜像标签的调整不会重写旧镜像内部文件。

保留 `YINGYAN_*` 环境变量、原数据库文件名、Cookie、存储键和应用 ID 作为兼容标识，以继续读取已有数据与会话。Docker 镜像命名与数据目录独立，勿因项目改名删除 `.data`。旧停止容器保留为历史实例；下一次启动使用新的 Compose 项目。
