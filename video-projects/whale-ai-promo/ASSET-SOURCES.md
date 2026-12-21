# 素材来源

本文件中的路径均相对于宣传片项目目录。`../../` 指向鲸鱼 AI 平台源码根目录。

## 真实界面截图

`public/screens/` 中的图片通过实际本地应用界面只读导航和截图取得。首页及复合功能画面使用默认入口与随包内置示例；文字、图像、视频和拆解功能使用左侧控制面板；资料与素材管理功能使用顶部工具栏。没有打开用户业务历史详情或执行新的模型生成。

| 宣传片文件 | 画面内容 | 平台源码参考 |
| --- | --- | --- |
| `public/screens/home.jpg` | 首页与运营固定展示清单 | `../../src/Homepage.jsx`、`../../src/home-content.mjs` |
| `public/screens/text.jpg` | 文字创作控制面板 | `../../src/TextWorkspace.jsx` |
| `public/screens/image.jpg` | 图像创作控制面板 | `../../src/ImageWorkspace.jsx` |
| `public/screens/video.jpg`、`video-modes.jpg` | 视频控制面板与 4 种模式菜单 | `../../src/VideoGeneration.jsx` |
| `public/screens/image-analysis.jpg` | 图像提示词拆解控制面板 | `../../src/ImageDecomposer.jsx` |
| `public/screens/video-analysis.jpg` | 视频提示词拆解控制面板 | `../../src/ShotTimelineWorkspace.jsx` |
| `public/screens/remake.jpg` | 一键做同款入口与内置参考 | `../../src/OneClickRemakeWorkspace.jsx` |
| `public/screens/presenter.jpg` | 数字人口播入口与引导流程 | `../../src/DigitalHumanWorkspace.jsx` |
| `public/screens/replacement.jpg` | 视频内容替换入口与内置对比示例 | `../../src/App.jsx`、`../../src/ReplacementInspiration.jsx` |
| `public/screens/audio.jpg` | 音频转文字控制面板 | `../../src/AudioTranscriptionWorkspace.jsx` |
| `public/screens/collect.jpg`、`breakdown.jpg` | 采集及拆解工具栏 | `../../src/DataCollection.jsx` |
| `public/screens/assets.jpg` | 资产库工具栏 | `../../src/AssetLibrary.jsx` |
| `public/screens/materials.jpg`、`characters.jpg` | 素材库与角色库工具栏 | `../../src/CollectionLibraries.jsx` |
| `public/screens/navigation.jpg` | 全局功能导航 | `../../src/App.jsx` |

截图用于脚本动画中的真实界面纹理，不在影片播放时实时操作应用。画面中的点击与镜头运动由 `src/Film.jsx` 编排。

## 项目内置图片与视频

| 宣传片文件 | 原平台文件 |
| --- | --- |
| `public/media/whale-ai-logo.png` | `../../public/assets/whale-ai-logo.png` |
| `public/media/result-tumbler.png` | `../../public/assets/result-tumbler.png` |
| `public/media/reference-tumbler.png` | `../../public/assets/reference-tumbler.png` |
| `public/media/model-tumbler.png` | `../../public/assets/model-tumbler.png` |
| `public/media/digital-human-model-sample.png` | `../../public/assets/digital-human-model-sample.png` |
| `public/media/digital-human-storyboard-sample.png` | `../../public/assets/digital-human-storyboard-sample.png` |
| `public/media/product-film.mp4` | `../../public/assets/home-previews/product-film.mp4` |
| `public/media/character-film.mp4` | `../../public/assets/home-previews/character-film.mp4` |

这些媒体在 `../../src/home-content.mjs` 的固定展示清单及相应功能中使用。平台原件映射中，产品短片对应 `../../public/assets/inspiration/remake-default-result.mp4`，人物舞蹈短片对应 `../../public/assets/inspiration/character-swap-dance-result.mp4`；本宣传片复制的是随包轻量预览版本。展示图片、生成示例与参考原片遵循平台已保存的角色，不将它们标为客户案例或本次新生成结果。

### 视频派生帧

`public/media/product-frames-001.jpg` 至 `product-frames-180.jpg` 从宣传片项目的 `public/media/product-film.mp4` 前 6 秒按 30 fps 提取，文件名模式为 `product-frames-%03d.jpg`。

影片的 49 至 55 秒由 `src/Film.jsx` 按当前 Remotion 帧编号读取这些图片，作为 Three.js 纹理逐帧显示。这使离线渲染能确定地获得对应画面，避免浏览器视频解码时序造成错帧。

## 鼠标与功能图标

`public/media/cursor.svg` 使用项目已安装的 `lucide-react` 中 `MousePointer2` 图标生成。`src/Film.jsx` 中的功能图标也来自 `lucide-react`。依赖版本与来源记录于 `package.json`、`package-lock.json`；Lucide 项目地址为 [lucide-icons/lucide](https://github.com/lucide-icons/lucide)。

## 音乐、说明文字与海报

- `public/music.wav`：原创 60 秒轻电子配乐，由 `scripts/create-music.py` 合成；制作信息见 `public/music-notes.txt`。
- `src/timeline.mjs`：依据现有产品功能编写的镜头标题与中文说明。
- `out/whale-ai-company-film.srt`：由时间线导出的独立字幕。
- `preview/captions.vtt`：与影片说明对应的浏览器辅助字幕。
- `preview/assets/poster.png`：从本项目宣传片动画渲染的首页关键帧。
- `preview/assets/whale-ai-logo.png`：与宣传片使用相同的内置品牌图。
