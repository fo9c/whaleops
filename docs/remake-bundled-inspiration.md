# 一键做同款默认灵感

默认内置“车载香薰 · 产品替换”的原片与效果视频，分别位于
`public/assets/inspiration/remake-default-source.mp4` 和
`public/assets/inspiration/remake-default-result.mp4`。

服务端已发布案例优先；未配置案例或案例接口不可用时，展示内置案例。
内置媒体使用前端 BASE_URL，不依赖数据库记录、用户数据目录或外链。
Vite 构建和 Windows 服务包复制完整前端目录时包含这两个文件。
不复制原案例的账号、项目 ID、数据库或其他运行数据；不触发模型调用或扣费。
两段视频总计约 30 MB，会相应增加发布体积。
