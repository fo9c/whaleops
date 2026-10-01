# Whaleops 0.1 · 鲸鱼 AI 视频网站

本次统一以 Whaleops 命名，发布 Windows Electron 安装包和 macOS Apple Silicon 安装包。0.1 是本次发布编号，两个资产来自用户提供的既有可运行构建，未重新编译；应用内部版本可能仍显示 0.2.1。

## 下载与安装

- Windows：Whaleops-0.1-Windows-Setup.exe，Electron 安装器。DMG 不适用于 Windows。
- macOS Apple Silicon（M系列）：Whaleops-0.1-macOS-arm64.dmg，打开后将 whaleops.app 拖入 Applications；不适用于 Intel Mac。
- SHA256SUMS.txt：下载文件的 SHA-256 校验值。

## 本次代码整理

- 项目中文名称统一为“鲸鱼 AI 视频网站”，应用及Docker命名统一为 Whaleops。
- 当前Compose用一个whaleops:latest镜像提供网页及API；前后端程序仍分别运行。
- 为兼容已有数据，保留旧环境变量、数据库文件名、Cookie、存储键及应用ID。

## 构建与验收范围

最新版本地源码构建通过；两个上传安装包并非本次源码重新构建，尚未确认其精确对应提交。不能据此声称二进制包含本次全部源码修改。

macOS包内部版本确认为0.2.1，架构arm64，仅临时签名（ad-hoc），无Developer ID签名及Apple公证。本次电脑的Gatekeeper处于关闭状态，接受结果不能代表默认安全设置下的其他Mac。Windows EXE确认为NSIS安装器，本次未进行Windows安装、升级、卸载或签名验证。

## macOS 首次打开

下载后核对校验值，再尝试正常打开。若系统阻止来自未识别开发者的应用，可在“系统设置 → 隐私与安全性”查看对应应用的提示并按系统提供的“仍要打开”处理。若提示文件损坏或组织策略阻止，先重新下载并核对校验值；当前发行包不承诺免确认启动，不建议关闭全局Gatekeeper。

## 数据与许可

升级前备份现有数据目录。安装包与业务数据库分开保存；激活许可与模型服务配置按应用现有流程完成。本Release不包含私钥、用户数据库或私人API Key。
