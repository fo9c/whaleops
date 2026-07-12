# 影研 AI · 电商视频工作台

面向企业内部员工的 AI 电商视频生产工具。目前完成的是 React/Vite 页面原型和 Electron 桌面壳层，后续可接入阿里云百炼 WAN3 视频 API 与业务后端。

## 当前页面

- WAN3 视频生成：文生视频、首帧、首尾帧、全模态参考、视频编辑、视频延长、文件/网页参考。
- 参数面板：地域、Workspace ID、模型、提示词、媒体输入、分辨率、比例、时长、音频、随机种子、提示词改写、水印。
- API 请求查验：实时展示创建任务 POST 地址、请求头、JSON 请求体和查询任务 GET 地址。
- 爆款视频复刻：保留既有静态交互原型，后续继续扩展真实服务。
- Electron 桌面端：同一套页面可在独立 Windows 软件窗口中运行。

> 当前没有配置 API Key，也不会真实上传素材或调用视频生成接口。历史任务和视频结果均为界面演示数据。

## 在另一台电脑继续开发

准备 Node.js 20 或更高版本，然后执行：

```bash
git clone <仓库地址>
cd yingyan-ai-video-studio
npm install
npm run dev
```

页面地址：`http://127.0.0.1:5174/`

开发阶段只运行页面服务即可，修改代码后浏览器会自动刷新；等页面与功能确认完成后再统一打包 Electron，避免反复生成 EXE。

## 常用命令

```bash
# 启动网页开发服务
npm run dev

# 启动 Electron 开发窗口
npm run desktop:dev

# 生成网页构建产物
npm run build

# 运行站点适配测试
npm run test:sites

# 最终确认后打包 Windows 便携版
npm run desktop:build
```

## 主要目录

```text
src/          React 页面与样式
public/       页面图片素材
electron/     Electron 主进程与预加载脚本
scripts/      开发、构建和检查脚本
tests/        页面服务测试
references/   选定的设计方向参考
qa/           设计与运行检查证据
```

## 技术栈

- React 19
- Vite 6
- Electron 44
- Lucide 图标

