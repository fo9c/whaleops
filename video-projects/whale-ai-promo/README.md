# 鲸鱼 AI 企业宣传片

60 秒、1920 × 1080、30 fps 的中文产品宣传片。使用 Three.js 与 Remotion 制作可编辑的脚本动画，包含鼠标引导、点击反馈、镜头跟随和轻微三维视差。提供原创配乐版与无配乐版。

## 交付文件

- `out/whale-ai-company-film-60s.mp4`：配乐版。
- `out/whale-ai-company-film-60s-silent.mp4`：无配乐版。
- `out/whale-ai-company-film.srt`：中文说明字幕。
- `out/whale-ai-promo-source.zip`：源码与必要素材，不包含依赖安装目录、业务数据库或私密配置。
- `preview/`：可在本地浏览器查看的播放器页面，含章节定位、下载入口和文字说明。

## 内容与素材

界面素材取自项目真实本地页面。文字、图像和视频工作台使用左侧功能面板截图，素材管理功能使用顶部工具栏截图，未将业务历史作为宣传内容。图像、人物、原片与成片取自项目随包内置的展示示例，不代表本轮新生成结果或客户案例。

影片展示文字创作、图像创作、4 种视频创作模式、图像与视频提示词拆解，以及一键做同款、数字人口播和视频内容替换。复合流程保留分镜确认与审核的实际步骤；“一键做同款”为现有功能名称，不保证立即完成、固定成功率或同一提示词完全复现示例。

鼠标、画面和示例作为三维平面参与镜头编排，属于 Three.js 脚本动画。影片不使用 3D Gaussian Splatting 重建，不会在播放时实时操作应用或调用生成模型。音乐由本项目的 `scripts/create-music.py` 合成，制作说明见 `public/music-notes.txt`。

## 本地运行

使用 Node.js 22，先安装依赖：

```sh
npm ci
```

打开 Remotion 时间线预览：

```sh
npm run studio
```

导出视频：

```sh
npm run render
```

渲染脚本当前使用 macOS 的 Google Chrome 路径 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`，并调用环境中的 `ffmpeg` 创建无配乐版。使用其他系统时，在 `scripts/render.mjs` 中修改浏览器路径，并确保 ffmpeg 可执行文件可从 PATH 访问。

渲染关键帧以检查画面：

```sh
node scripts/render.mjs --stills
```

打开已导出视频的本地播放器：

```sh
npm run preview
```

浏览器访问 `http://127.0.0.1:8341/`。服务只绑定本机回环地址，只提供预览页与明确列出的交付文件，支持 MP4 Range 请求。端口冲突时可使用 `WHALE_PROMO_PREVIEW_PORT=8342 npm run preview`。按 Ctrl+C 停止自己启动的播放器服务。

## 修改影片

- `src/timeline.mjs`：镜头时长、标题、说明文字和鼠标插值。
- `src/Film.jsx`：屏幕、素材层次、镜头与点击动画。
- `src/film.css`：字幕、品牌和画面布局。
- `src/index.jsx`：主影片及减少动态效果的 composition 注册。
- `public/screens/`：真实界面截图。
- `public/media/`：项目内置展示素材。
- `public/music.wav`：原创 60 秒配乐。

片中说明文字已嵌入画面。独立 SRT 与预览页的 VTT 可用于后续编辑或辅助阅读。修改时间线后请同步预览页章节和字幕；先检查关键帧，再导出完整视频。
