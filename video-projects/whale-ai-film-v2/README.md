# 鲸鱼AI 产品片 v2（60 秒 · 1920×1080 · 30fps）

一支跟随单一电商任务的产品片：**为“青绿色随行保温杯”做一组上新内容**。
想法 → 文案（卖点 + 口播稿）→ 图像（主图 + 人物场景图）→ 视频（四种模式 / 首帧生视频）→ 一键做同款 → 数字人口播（确认规则 / 审核分镜 / 生成视频，两次人工确认）→ 成品汇总。

- 技术：Remotion 4 + React 19 + TypeScript；开场、成品与片尾背景为 Three.js（`@remotion/three`）。
- 所有动画由帧号驱动（无计时器、无随机数），任意帧可重复渲染。
- 镜头：Screen Studio 式鼠标引导——移动、停顿、点击、界面响应、镜头跟随；镜头经临界阻尼弹簧平滑，稍滞后于鼠标，局部放大约 1.3–1.75×。
- 旧项目 `../whale-ai-promo` 未改动，仅作素材参考；平台业务代码与数据未改动。

## 交付文件

| 路径 | 内容 |
| --- | --- |
| `out/whale-ai-film-zh-CN.mp4` | 简体中文成片（含原创配乐与点击音效） |
| `out/whale-ai-film-en-US.mp4` | 英文对照版（同一时间线，仅切换文案） |
| `qa/zh-CN/`、`qa/en-US/` | 关键帧检查图 |
| `preview/index.html` | 本地播放页（语言切换、章节跳转） |
| `ASSET-SOURCES.md` | 素材、字体、音乐来源与授权，及示例媒体中不可编辑文字说明 |
| `QA.md` | 编码、响度、黑帧/冻结、本地化与预览的验证记录 |

## 环境与命令

需要 Node.js 22、ffmpeg（仅抽帧/检查用），macOS 上默认使用 `/Applications/Google Chrome.app` 渲染（不存在时由 Remotion 自动下载 Chrome Headless Shell；也可用环境变量 `REMOTION_CHROME` 指定）。

```bash
npm ci
```

```bash
npm run studio          # Remotion Studio 实时预览：http://localhost:8350（Remotion 默认同时监听局域网地址）
npm run render          # 渲染中文成片 → out/whale-ai-film-zh-CN.mp4
npm run render:en       # 渲染英文版   → out/whale-ai-film-en-US.mp4
npm run stills          # 渲染中文关键帧 → qa/zh-CN/
npm run stills:en       # 渲染英文关键帧 → qa/en-US/
npm run music           # 重新合成配乐与点击音 → public/audio/
npm run preview         # 播放已渲染成片：http://127.0.0.1:8351/
npm run typecheck       # 校验两种语言文案键名一致
```

其他参数：`node scripts/render.mjs --stills --frames=300,900 --locale=en-US`、`--no-music`（无配乐版）、`--concurrency=6`。

渲染脚本在 Remotion 输出后做一次 ffmpeg 交付处理：转为 TV range yuv420p（bt709）、响度标准化（目标 −16 LUFS / −1.5 dBTP）、faststart，并裁为 60 s。`scripts/contact-sheet.sh qa/zh-CN <输出目录>` 可把关键帧拼成 2×2 检查图。

## 替换文字

所有可见文字集中在 `locales/zh-CN.ts`（默认）与 `locales/en-US.ts`，两者键名完全一致，`en-US.ts` 以 `Copy` 类型约束，缺键或多键会在 `npm run typecheck` 报错。

- 改字幕标题：`captions.<场景>.title / kicker`
- 改任务与产品：`task.product`、`task.idea`
- 改界面文字：`home.*`、`text.*`、`image.*`、`video.*`、`remake.*`、`presenter.*`、`outputs.*`、`end.*`
- 改品牌名：`brand.name`（窗口标题栏、片尾字标均为文字，不是图片）

修改后直接重新渲染即可；鼠标路径、镜头关键帧和时间线不受影响，因为它们锚定在组件矩形上（各场景文件顶部的 `L = {...}`），而不是文字长度。打字效果按固定时长揭示固定比例的字符，长短文案耗时一致。

文字长度适配：
- 单行标签、按钮、标题使用 `Fit` 组件（`src/lib/copy.tsx`），在最大/最小字号之间自动缩小以适配固定宽度；
- 段落文本在固定宽度容器内自然换行；
- `meta.displayScale / titleScale / uiScale / letterSpacing` 可按语言整体微调字号与字距（英文默认略小）。

## 切换语言

语言是渲染参数 `locale`，默认 `zh-CN`：

```bash
npx remotion render src/index.ts WhaleAIFilm out/film-en.mp4 --props='{"locale":"en-US"}'
```

Studio 中可选 `WhaleAIFilm`（中文）或 `WhaleAIFilm-en-US`，也可在右侧 Props 面板直接改 `locale`。新增语言：复制 `locales/en-US.ts` 为新文件、翻译取值，并在 `locales/index.ts` 的 `LOCALES` 中登记。

## 调整场景

| 文件 | 作用 |
| --- | --- |
| `src/timeline.ts` | 场景起点与时长（相邻场景重叠 15 帧形成连续推镜） |
| `src/scenes/*.tsx` | 每个场景：组件矩形 `L`、点击帧常量、镜头关键帧 `cam`、鼠标路径 `cursor` |
| `src/lib/camera.ts` | 镜头插值与弹簧平滑（`OMEGA` 调整跟随延迟） |
| `src/lib/cursor.ts` | 鼠标路径构建 `path(f, pt).move(f0, f1, pt).click(f)` |
| `src/components/SceneFrame.tsx` | 镜头变换、入场/出场推镜、惯性微倾、鼠标与点击波纹 |
| `src/components/Overlay.tsx` | 屏幕层字幕与“想法 → 成品”进度轨 |
| `src/components/ui.tsx` | 重新设计的界面组件（卡片、主按钮、步骤导航等） |
| `src/theme.ts` | 冷白 / 银灰 / 钴蓝配色、字号层级、圆角与阴影 |
| `scripts/create-music.mjs` | 原创配乐与点击音合成 |

改动示例：
- 让某次点击提前：同时修改场景内的 `CLICK_*` 常量与 `cursor` 中对应的 `.move()/.click()` 帧；点击音效自动跟随（`src/Film.tsx` 从各场景 `cursor.clicks` 计算）。
- 改镜头放大倍数：编辑该场景 `cam` 中对应关键帧的 `z`。
- 调整场景时长：修改 `src/timeline.ts` 的 `dur`，并相应调整场景内帧号；字幕与进度轨按时间表自动切换。

## 内容依据与边界

功能表述均依据当前平台实现（见 `ASSET-SOURCES.md` 中的源码清单与本地运行界面核对）：

- 首页只做预填与跳转，不直接生成；创作类型为视频/图像/文字。
- 图像参考图可“从素材库选择”，生成作品可“添加到素材库”；生成阶段文案取自平台实现。
- 视频调用模式为全模态参考、文生视频、首帧生视频、首尾帧；首帧图像为本地上传；生成后先显示任务卡片。
- 一键做同款为“识别原片 / 替换内容 / 设置与生成”；本片省略了替换后的目标分镜确认环节以控制时长。
- 数字人口播保留“确认规则 / 审核分镜 / 生成视频”三步与两次人工确认。
- 片中不展示虚构的生成成片、客户结果、生成速度或积分数字；视频任务均停留在“生成中/已创建”。图像与视频为平台内置示例素材，片尾已注明。
