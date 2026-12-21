# 素材来源与授权 / Asset sources & licences

路径相对于本项目目录；`../../` 指向鲸鱼 AI 平台源码根目录。本片未调用任何生成模型，也未使用业务数据库或用户历史记录。

## 字体 Fonts

| 文件 | 来源 | 授权 |
| --- | --- | --- |
| `public/fonts/NotoSansSC-Variable.ttf` | Google Fonts 仓库 `ofl/notosanssc/NotoSansSC[wght].ttf`（github.com/google/fonts） | SIL Open Font License 1.1，见 `public/fonts/OFL-NotoSansSC.txt` |
| `public/fonts/Inter-Variable.ttf` | Google Fonts 仓库 `ofl/inter/Inter[opsz,wght].ttf` | SIL Open Font License 1.1，见 `public/fonts/OFL-Inter.txt` |

字体随项目打包，通过 `@remotion/fonts` 在影片挂载前加载，渲染环境无需另装字体。拉丁字符使用 Inter，中文字符回退到 Noto Sans SC。

## 平台内置示例媒体 Built-in platform sample media

| 本项目文件 | 平台原文件 | 片中用途 |
| --- | --- | --- |
| `public/media/reference-tumbler.png` | `../../public/assets/reference-tumbler.png` | 保温杯产品图（参考素材、素材库条目、做同款目标产品） |
| `public/media/result-tumbler.png` | `../../public/assets/result-tumbler.png` | 图像生成“主图”、首帧生视频的首帧 |
| `public/media/model-tumbler.png` | `../../public/assets/model-tumbler.png` | 图像生成“人物场景图” |
| `public/media/digital-human-model-sample.png` | `../../public/assets/digital-human-model-sample.png` | 数字人口播主体人物、素材库“人物素材” |
| `public/media/digital-human-storyboard-sample.png` | `../../public/assets/digital-human-storyboard-sample.png` | 数字人口播四格动作分镜 |
| `public/media/remake-default-source.mp4` | `../../public/assets/inspiration/remake-default-source.mp4` | 一键做同款参考原片（平台内置“车载香薰 · 产品替换”原片） |
| `public/media/remake-poster.jpg`、`remake-shot-1/2/3.jpg` | 由上一行视频在 0.3 s / 5.2 s / 11.2 s 用 ffmpeg 抽帧 | 原片缩略图与原片结构卡片 |
| `public/media/whale-mark.png` | 裁切自 `../../public/assets/whale-ai-logo.png` 的鲸鱼图形部分 | 品牌图形；“鲸鱼AI”字标改为可编辑文字 |

这些媒体与平台 `src/home-content.mjs` 中的展示角色一致：是平台随包示例，不是客户案例，也不是本片新生成的结果。片尾以文字注明“片中图像与视频为平台内置示例素材”。

## 嵌入在示例媒体中的不可编辑文字

以下文字属于示例素材画面本身，无法通过文案文件修改或翻译，切换英文版时仍会显示：

- `remake-default-source.mp4` 及其抽帧：原片烧录的中文字幕（如“让你每天坐进车里的瞬间”），以及商品包装上的 “JASMINE WHITE TEA / 茶 / 茉莉白茶” 字样与车内方向盘品牌标志。片中以“参考原片 · 含原片字幕”标注。
- `digital-human-storyboard-sample.png`、各保温杯图片：不含可读文字。

除上述素材外，片中所有可见文字（标题、说明、按钮、菜单、卡片、步骤、标签、品牌名）均为 `locales/*.ts` 中的可编辑文本，没有烘焙进截图、位图、视频纹理或矢量轮廓。

## 图标

界面图标来自 `lucide-react`（ISC License，github.com/lucide-icons/lucide）。鼠标指针为 `src/components/SceneFrame.tsx` 中手绘的 SVG 路径。

## 音乐与音效

`public/audio/music.wav`（60 s 原创配乐）与 `public/audio/click.wav`（界面点击音）由 `scripts/create-music.mjs` 纯算法合成，不使用任何采样或第三方音频，可自由用于本片。重新运行脚本会得到完全相同的文件。

## 界面参考

片中界面为针对影片重新设计的组件，功能与文案依据平台源码与本地运行界面核对：
`../../src/HomeCreator.jsx`、`../../src/home-creation.mjs`、`../../src/TextWorkspace.jsx`、`../../src/ImageWorkspace.jsx`、`../../src/VideoGeneration.jsx`、`../../src/OneClickRemakeWorkspace.jsx`、`../../src/DigitalHumanWorkspace.jsx`、`../../src/App.jsx`（视频内容替换），以及 `../../docs/ui-design-system.md`、`../../docs/digital-human-production-workflow.md`。
