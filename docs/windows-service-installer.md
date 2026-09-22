# Windows 浏览器服务安装版

构建：`npm run windows:installer`（当前 macOS 构建机，需缓存 NSIS 与 Windows 采集浏览器；会先验证当前服务 stage）。
产物：`release/Whaleops-Setup.exe`。

- 按用户安装到 LocalAppData/Programs/Whaleops，桌面与开始菜单提供 Whaleops 图标。
- 原生 NSIS 启动 EXE 调用包内 Node，不使用 Electron 窗口，启动后打开系统浏览器。
- 包内包含采集 Chromium；程序、网页与依赖仍是安装目录中的文件，不宣称防逆向。
- 每用户使用命名管道控制单实例，重复启动打开现有网页。开始菜单提供停止服务。
- 本版允许命令行窗口，没有托盘。关闭网页不停止服务。
- 安装覆盖或卸载先请求现有服务退出；数据保持在 AppData/Roaming/whaleops，不删除用户数据库与媒体。
- 旧 ZIP 版没有控制管道：首次迁移必须先手动关闭旧服务，再运行安装版。
- 构建会校验固定 Node/Chrome SHA-256、源码与 stage 文件摘要、runtime 依赖闭包和敏感文件扫描；可用 `npm run windows:verify -- --payload release/whaleops-windows-service` 单独复核。
- 无代码签名，Windows 可能显示未知发布者。真实 Windows 安装、升级、卸载、快捷方式、Explorer 打开、中文/空格路径与浏览器采集仍需验证。
