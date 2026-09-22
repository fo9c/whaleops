# Windows 本地服务桌面版

当前交付物是 `Whaleops-Setup.exe`，面向 Windows 10/11 x64。
双击桌面图标启动包内本地服务，然后打开系统浏览器；不使用 Electron 应用窗口。
用户无需另装 Node、Java、Python、Docker、数据库或采集浏览器。

## 包内组成

- `web`：编译后的界面与静态图片/示例素材。
- `runtime`：后端、共享业务模块和完整的运行依赖；不从项目源码目录寻找依赖。
- `browser`：固定版本 Windows Chrome for Testing，供视频采集使用。
- `node.exe`：固定版本、带 SHA-256 校验的 Node 运行时。
- `launcher.mjs` 与 `windows-service-paths.mjs`：本地服务启动、系统浏览器打开、单实例控制和数据目录发现。

不包含 Vite 开发服务、构建工具、Mac 二进制、Docker/部署脚本、开发数据库、
个人历史或私有 API Key。程序启动不下载环境；调用 AI、访问平台或远程媒体时仍需网络。
这仍是带本地记录管理的桌面工作台，不能删除本地后端后期待历史、登录、积分与媒体归档继续工作。

## 本地数据与访问

本地服务使用 `127.0.0.1` 随机可用端口，只供系统浏览器使用，不监听局域网。
双击第二个实例会重新打开现有浏览器地址；开始菜单提供停止服务。服务意外退出后，网页代理和命名管道会清理，下一次双击可重新启动。

数据默认保存到 `%APPDATA%\whaleops`。启动器只读发现旧的鲸鱼 AI/影研 AI 目录和已保存的自定义目录；只有一个明确旧库时原地复用，多个候选或损坏配置会要求设置 `YINGYAN_DATA_DIR`，不会自动合并数据库。
替换安装目录不会清空历史、账单、余额、许可或媒体。新电脑第一次使用需要激活软件并在工作台设置模型服务。

启动失败写入 `service.log`；发现阶段失败还会写入 `%APPDATA%\whaleops-launcher-error.log`。

## 构建与验证

```sh
npm run windows:service -- --stage-only
npm run windows:verify -- --payload release/whaleops-windows-service
npm run windows:installer
```

构建阶段下载并校验固定版本 Node 与 Chrome，创建带来源/文件摘要的服务 stage，再在源码目录外验证启动、登录、强制激活、SQLite 持久化、重启和停止。
下载只发生在开发者构建电脑上，发布程序不运行 npm 或下载浏览器。`windows:installer` 只应在 stage 验证通过后制作 NSIS 安装器。
macOS 上的隔离运行检查不等同于执行 Windows 安装器；Windows 安装、升级、卸载、快捷方式、Explorer 打开和平台采集仍需 Windows 10/11 真机验证。

## 服务边界

安装版只监听本机回环随机端口，并通过同源代理转发到包内 API；不提供局域网入口。
服务端继续执行软件许可门禁、会话校验、CORS 与管理员权限检查。系统浏览器页面关闭不会自动停止服务，用户应使用开始菜单的“停止服务”。
安装器和服务 stage 不包含个人数据库、provider seed、API Key、私钥、开发工具或源码目录外的依赖。
