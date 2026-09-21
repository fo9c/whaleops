# Windows 独立桌面版

交付物为 `Jingyu-AI-0.2.1-portable.exe`，面向 Windows 10/11 x64。
双击打开应用窗口，无需另装 Node、Java、Python、Docker、数据库或采集浏览器。
便携 EXE 会自动解压内置程序；正常退出时关闭内置 API 与采集浏览器。

## 包内组成

- Electron：界面浏览器、Node 与 SQLite 运行时。
- `app.asar`：编译后的界面、静态图片/示例素材及桌面主进程。
- `resources/runtime`：后端、共享业务模块和完整的运行依赖；不从项目源码目录寻找依赖。
- `resources/browser`：固定版本 Windows Chrome for Testing，供视频采集使用。

不包含 Vite 开发服务、构建工具、Mac 二进制、Docker/部署脚本、开发数据库、
个人历史或私有 API Key。程序启动不下载环境；调用 AI、访问平台或远程媒体时仍需网络。
这仍是带本地记录管理的桌面工作台，不能删除本地后端后期待历史、登录、积分与媒体归档继续工作。

## 本地数据与访问

本地服务使用 `127.0.0.1` 随机可用端口，只供桌面程序使用，不监听局域网。
双击第二个实例会回到现有窗口。开发环境的路径、端口和配置种子不会被发布版继承。

数据通常保存到 `%APPDATA%\鲸鱼 AI`；有旧版 `%APPDATA%\影研 AI` 时沿用旧目录。
替换 EXE 不会清空历史、数据库或已有服务配置。新电脑第一次使用需在管理员后台配置模型服务。
默认工作台/管理员密码为 `jingyu123`；已有电脑修改过密码时使用原密码。

启动失败对话框包含具体异常，完整日志在数据目录的 `desktop-api.log`。

## 构建与验证

```sh
npm run desktop:build
```

构建阶段下载并校验固定版本浏览器，创建 `release/desktop-stage`，再验证隔离运行目录，
最后制作 EXE。下载只发生在开发者构建电脑上，发布程序不运行 npm 或下载浏览器。

```sh
npm run desktop:verify
node scripts/verify-desktop-runtime.mjs --resources release/win-unpacked/resources
```

验证会复制发布资源到项目外的临时目录，使用本机 Electron 内置 Node 检查启动、登录、
权限、SQLite 持久化与退出清理，使用测试数据且不调用付费 API。
macOS 上这些检查不等同于执行 Windows EXE；Windows 二进制、驱动和平台实际采集仍需 Windows 真机验证。

macOS 的实际桌面窗口检查须显式启用：

```sh
ELECTRON_FORCE_GUI_SMOKE=1 npm run desktop:smoke
```

该检查使用独立暂存应用与临时数据，验证包内 `file:` 页面、真实密码表单登录和资源加载。

## 修复依据

旧版从 `app.asar.unpacked` 启动后端，但 Puppeteer 的部分间接依赖只放在相邻 `app.asar`。
离开源码目录后可复现 `ERR_MODULE_NOT_FOUND: @puppeteer/browsers`，退出码为 1。
新发布目录将后端依赖放在同一可解析目录。

实际 Electron `file:` 请求可能不带 `Origin` 且不保存跨源 Cookie。桌面显式 header 会话
限定 Electron、真实回环连接、无 Origin 或 null Origin，并始终按稳定安装 ID 绑定；
其他设备不能复用会话，网页访问规则及管理员开发快捷入口的生产禁用保持不变。
