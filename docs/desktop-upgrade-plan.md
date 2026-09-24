# 桌面版升级方案

升级只替换程序，不覆盖用户数据。Windows Electron NSIS 安装目录与数据目录保持分离：程序默认放在 `%LOCALAPPDATA%\\Programs\\鲸鱼 AI`，其中包含 Electron 主程序、`resources\\runtime` 和 `resources\\browser`；SQLite、授权、积分流水、媒体和抖音登录资料放在 `%APPDATA%\\鲸鱼 AI`（用户明确配置的自定义目录优先）。Electron 发行版与浏览器启动发行版共用同一数据目录格式。portable 版仍会把相同资源解压到临时目录，适合临时验收，不作为快速启动的默认交付。

每次升级按以下顺序执行：

1. 通过本地控制管道请求旧实例停止，并等待服务进程退出；无法确认退出时中止升级，不强杀正在写入的数据库。
2. 在数据目录旁创建带版本和时间的备份，至少包含 `yingyan.db`、`yingyan.db-wal`、`yingyan.db-shm`、授权文件、加密配置和数据目录清单。备份完成后做 SQLite `integrity_check`。
3. 将新程序解压到临时安装目录，校验运行时清单、Electron/Node、采集浏览器摘要和文件哈希，再原子替换安装目录。安装目录内不放 API Key、开发数据库或源码目录的 `.data`。
4. 首次启动只运行幂等 migration，并再次检查数据库完整性、随机回环端口、激活门禁、登录和历史持久化。新旧数据库不自动合并；发现多个旧数据目录时只报告并让用户明确选择。
5. 新程序启动失败或 migration 失败时恢复旧安装目录；数据恢复只使用本次升级前的备份，并保留失败日志供排查。

卸载默认停止本地服务并删除程序和快捷方式，保留用户数据。清理用户数据必须是单独、明确确认的动作。发布前必须在源码目录外分别验收浏览器服务版和 Electron 版。Electron Windows NSIS 安装包使用：

```bash
npm run desktop:build:electron:win:installer
```

该命令会重新构建前端、生成隔离暂存目录、打包自包含 Electron/Node/SQLite/采集浏览器，并运行现有的包内容与本地服务验证。安装器是一次性展开资源的 NSIS EXE，运行时不再重复释放完整目录。当前 macOS 环境可以验证 Electron 窗口、随机回环 API、激活门禁和持久化；Windows 安装、采集浏览器、升级、退出清理和签名仍需在 Windows 10/11 真机完成最终发布门禁。

便携版仍使用：

```bash
npm run desktop:build:electron:win
```

它输出单文件 EXE，但每次启动都需要重新解压资源，启动速度不应与安装版比较。
