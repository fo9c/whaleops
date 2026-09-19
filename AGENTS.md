# Prototype Instructions

- 视频采集删除记录弹窗默认勾选“同时删除本地文件”，用户可取消；仅此功能默认开启，保留服务端引用保护、删除预览失败时仅删记录以及其他功能原有默认值。

- 抖音采集登录按工作台共享：admin 与工作台用户复用唯一 workspace/douyin 浏览器资料与实例，所有采集操作通过同一队列串行；此规则覆盖旧外部平台凭据按用户隔离约定，但凭据不得返回前端。首次合并保留最近使用的抖音资料，关闭并验证旧浏览器后清除旧身份及废弃小红书资料；采集成品不动。缓存限制32MB、媒体缓存16MB，关闭浏览器后清除可再生缓存与组件下载缓存，保留 Cookies 和站点登录存储；桌面采集关闭磁盘网页缓存。

- 设置的存储占用与清理统计当前服务数据目录（非客户端或整块磁盘），分媒体、数据库与其他文件；只允许通过既有引用校验清理无有效引用的受管理文件，未知文件与数据库受保护。逐文件自定义确认，明确不可恢复、不删账单、不退款；不提供未经确认的一键清空，扫描跳过符号链接并报告不完整统计。

- 用户设置页不显示页面级大标题与英文眉题，铺满主工作区；只保留本地数据和积分与激活码，移除纯展示的安全与隐私页。对话数与消息数在同一统计卡分别展示，不相加。积分流水使用功能名称与到账/退款等用户文案，不显示接口标识、原始计费解释或取整说明；仅改变展示，保留原账单与审计数据。

- 文字/图像/视频模型历史菜单固定为顶部“全部记录”、下级“用户生成记录”和“内部生成记录”，默认用户生成；其他复合流程最终/中间调用合并内部组，普通用户可显式查看。不按账号或提示词归组，不改原始来源元数据；文字列表与正文移除来源徽标。范围、旧记录兜底及引用删除规则见 docs/model-history-groups.md，覆盖旧模型页仅admin可看internal的展示约定。

- 业务历史按完整作品档案保存；独立模型历史删除采用逻辑删除，保留原始交换、流程结果、来源关联和媒体地址供已关联作品读取。账单与审计不删除，不因隐藏/删除记录自动退积分。删除对话框默认保留本地副本，用户明确勾选时仅清理无存活引用的项目管理文件，绝不删除原始上传文件或共享引用；保留文件可在资产库“本地文件”管理。规则见 docs/media-record-lifecycle.md，覆盖旧级联删除约定。

- 所有资产、素材、角色及素材选择器必须标注来源：独立生成、复合功能生成、用户上传、系统预置或历史来源待确认。复合生成附所属功能、父作品 ID 和阶段，明确内部素材与最终成果；上传到工作流不等于工作流生成。文字/图像/视频纵览右上按来源筛选，默认仅本功能直接生成，不按操作者隔离；复合最终成果单独筛选，internal 普通列表隐藏、admin 可选。旧记录只凭明确关联补标，不猜测或重跑。来源跳转只读打开已保存档案，不续作或收费。

- 所有双栏功能工作台统一采用左上独立 VideoWorkspaceHeading intro 小卡片与右侧顶齐页眉；文字、图像、视频模型调用不再使用横跨整页的大标题。左右页眉以80px为标准，共用图标、字体和间距，窄屏内容可自然增高；保留430px左栏、14px栏间距与原功能逻辑。

- 图像生成底部提交区严格复用视频生成的 `video-submit-footer`、`video-generation-submit`、`video-generation-primary` 与 `video-generation-caption`：按钮使用闪电图标加“开始生成”，运行中显示“正在创建任务”；预计积分移到下方“鲸鱼AI”说明行，不在按钮内部显示积分，不显示右侧箭头或服务商/API 协议名称。

- 图像生成新任务默认使用 `qwen-image-3.0`、1:1 比例与精细输出（2048×2048）。该模型的 1K、2K 和智能构图统一按每张 4 积分计费，总积分按实际生成张数相乘；按钮下方必须使用同一计费规则显示预计积分。智能构图使用 `size=auto`，比例和分辨率均由模型决定，因此画质控件显示“由模型决定”且不可同时指定固定画质。

- 左下角账号弹出菜单保留现有配色；设置/退出登录使用14px中等字重、18px线性图标、42px最小行高及10px图文间距，菜单宽200px并受视口限制。保持用户信息分隔、焦点反馈、外部点击/Escape关闭及原操作语义。

- 设置页沿用冷白银灰双栏，左侧紧凑导航使用16px功能标题、13px菜单标题、12px说明、64px行高和19px图标；管理员入口使用独立中性浅边框卡，不伪装为选中标签，不让说明挤成孤字。窄屏保留可操作导航，积分流水金额列对齐；视觉实现集中于 settings-surface.css，设置不展示已移入后台的模型配置介绍。

- 设置的“积分与激活码”页面不显示英文眉题、余额下方的共享/人民币换算小字及计费说明卡片；保留余额、兑换、刷新和满宽积分流水。不因此改动后台实际费率或重置每次启动的余额。

- 全局“设置”入口放在左下角用户头像/名称弹出的账号菜单中，点击后关闭菜单并进入设置；主导航不再显示独立设置按钮及其上方分隔线。保留用户区边界、退出登录、点击外部与 Escape 关闭行为，展开/收起导航都可使用。

- 最新工作台权限规则（覆盖本文件所有旧 owner-only、跨账号只读及非视频私有记录约定）：仅 admin 与 workspace-user 两个固定身份；所有业务记录、媒体、素材、角色、文字会话、音频、图像、视频、拆解及知识记录在两个账号间共享查看、下载、显式确认删除、编辑、上传、刷新和续作。ownerUserId 只表示原创建者，更新不得改归属，审计和新调用记实际操作者。管理员配置、账号密码、激活码签发及审计管理 API 仍仅 admin 可用；实时录音会话、外部平台登录凭据保持会话安全边界。内置角色模板不可变、处理中防重复操作等业务规则保留，不能误当成账号隔离。
- 记录分类使用 recordVisibility: workspace | internal，流程中间文本、分镜图片、ASR 等标为 internal，并保存 workflowType / parentRecordId。普通用户历史与资产列表在分页前隐藏 internal，admin 可查看并显示“流程内部”；分类不是内容保密边界，父流程按 ID 读取结果和媒体继续可用。最终用户成果保持 workspace；历史只根据明确关联补分类，不猜测、删除或重跑未知旧记录。已有记录的分类不能因续写被随意变更。
- 两个身份共用单一工作台积分钱包。旧账号余额只在首次迁移时汇总一次，保留旧余额快照和流水，不重复赠送初始积分；新调用、退款和兑换使用共享余额，按实际操作者记录流水，跨账号按同一业务引用防重复扣费、同一工作台不能换账号重复兑同一个码。本次不改功能费率、历史账单或 1 元 = 10 积分约定。实现和迁移说明见 docs/workspace-access-and-credits.md。

- 视频提示词拆解预览保留固定方形玻璃背景，前景video占满舞台100%宽高、inset为0，采用contain完整显示，取消旧88%/6%内缩；原生控制栏随舞台贴底，竖屏两侧及横屏上下的剩余区域显示模糊背景，不用cover裁切视频。

- 图像提示词拆解选中历史生成记录时，左侧“分析图片”必须显示该记录归档的原图及真实文件信息，不保留上一张本地草稿、不显示空上传区；读取失败时显示明确的归档图占位。

- 图像提示词拆解的历史详情底部只显示“重新创作”主按钮，不显示下方绿点和“鲸鱼AI”说明；新建拆解状态仍保留预计积分说明。

- 视频提示词拆解上传后的“视频信息”使用两张等宽小卡片展示视频尺寸与视频时长；中间以 8px 留白分隔，不绘制突兀竖线。小卡片与图像拆解“图片信息”保持相同的浅灰描边、极浅底色、8px 圆角和微弱阴影。

- 图像提示词拆解“图片信息”的两个信息栏目使用可辨识但轻量的浅灰描边、极浅底色和微弱阴影；不得只靠与页面接近的底色区分，也不使用厚重深色边框。

- 图像提示词拆解上传后的“图片信息”只显示两个并排栏目：原始尺寸与文件格式；不显示宽高关系或分析片段。长图识别与实际分段处理仍在内部保留，不因精简展示而改变。

- 视频提示词拆解（4）上传后的预览使用与图像拆解一致的固定1:1舞台，视频以88%范围完整居中contain，背景为原视频静态帧高斯模糊，不额外播放第二路视频；不同视频比例不改变舞台尺寸。下方保留文件信息、更换入口并展示“视频信息”（尺寸、时长）；图像拆解文件栏及图片信息标题移除常规/长图类型标签。此规则覆盖旧4:3黑底预览要求。

- 图像提示词拆解上传后的预览只由 `.decompose-image-card` 绘制外轮廓；内部 `.decompose-media-stage` 不再叠加圆角、四周边框或内描边，舞台与文件信息之间仅保留一条浅色分隔线，卡片背景不得露出黑边。

- 图像提示词拆解不显示“拆解方式”、分析类型或分析精度选择；新任务固定使用自动识别与精细拆解（`analysisType:auto`、`depth:precise`），长图按完整精细分段处理。历史记录仍如实展示当时保存的分析深度，不改写旧记录。

- 图像提示词拆解左栏严格复用视频提示词拆解的“功能说明卡 + 单一输入面板 + 独立提交卡”结构与样式；桌面固定 430px，上传、重新上传、滚动面板和底部“开始拆解/重新创作”使用同一套共享类。图像特有的图片信息只作为单一输入面板内的分区，不再拆成多张独立白卡。

- 视频提示词拆解（4）右侧识别进度不显示进度条下方耗时估算小字，保留“预计进度”与百分比；完整拆解成功前不展示关键帧和口播结果折叠区。左侧分析视频卡片按内容高度收缩，不拉伸填满栏高，窄屏不保留620/720px强制最小高度；保留16px内边距与溢出滚动。

- 视频提示词拆解（4）左侧不常驻显示识别流程或空进度。用户明确开始后，在右侧显示共享三阶段识别链路与预计进度条（包含归档等待）；成功切到保存详情，历史回看不启动进度。保持真实阶段映射、90%后减速、未完成不满100%、失败停止，不改变同款流程位置。

- 视频提示词拆解右侧顺序固定为原片结构、完整仿制提示词、大片段时间线；ASR_RESPONSE_HAVE_NO_WORDS 在新结果及历史页面展示为“未识别到可转写的人声语音，本次未提取到口播文案”，保留原始诊断数据，不将识别不到断言为视频绝无人声。

- 视频提示词拆解成功保存后立即读取服务端详情并进入与历史回看完全相同的只读页面；重试保存成功亦如此。完成页不显示预计消耗、临时成本卡或编辑输入，只保留历史详情实际归档的内容与重新创作入口；缺失字段不从临时识别状态补造，不为回看重新调用模型。

- 视频提示词拆解（4）的左侧上传卡片顶部显示 Video 图标加“分析视频”，复用 InputCardHeading，与图像拆解“分析图片”的字体、图标和间距保持一致。

- 图像提示词拆解左栏顶部保留与视频提示词拆解相同的 `VideoWorkspaceHeading` 小功能说明卡，标题为“图像提示词拆解”；不恢复主内容区上方的页面级大标题、简介和使用指南。

- 图像提示词拆解不显示页面级标题、简介与使用指南，工作区直接占满主内容区；桌面左侧功能栏固定 430px，与视频提示词拆解一致，980px 及以下切单列。图像与视频提示词拆解的空闲主按钮文案统一为“开始拆解”，运行中状态文案保持各自真实阶段。

- 图像生成“参考图像”卡只保留来源切换、上传区和已选参考图，不再显示“文生图 · 无参考图 / 图像编辑 · N 张参考图”模式说明卡；上传参考图后的接口模式切换逻辑继续自动处理，不用额外状态卡解释。

- 视频生成（0）仅首帧生视频模式：上传后的参考图片预览隐藏左上角数字编号，舞台采用 4:3 且最小高度 220px，图片完整居中 contain；保留放大预览、更换及文件信息，其他模式编号和尺寸不变。

- 视频功能 1–4 进入动画统一跟随 0：200ms、cubic-bezier(.22,.8,.24,1)、透明度 .65→1、向上归位 5px。通过可见路由 CSS 触发，不重挂载工作区或播放器，不改变尺寸、进度或任务状态；后台数据更新不得重播进入动画，遵守系统减少动态效果设置。

- 视频生成（0）高级参数界面只保留生成优化设置；不展示模型版本卡、手动 model ID 输入及说明、地域与服务卡、高级兼容参数卡（seed、extra_parameters 及说明）。此为界面精简，保留底层参数兼容和既有默认值，不更改计费。

- 视频内容替换（2）的原视频/替换素材空上传区、视频提示词拆解（4）的空上传区统一使用 UploadCloud 云朵上传图标，与其他视频上传区一致；不改变上传行为和布局。

- 共享视频删除权限覆盖视频生成详情和资产库中的 video 作品，所有已登录用户可显式确认删除，包括旧账号或缺失归属的历史视频。前端不得按 owner 禁用入口，后端视频资产 DELETE 不要求 owner；保留确认、实际操作者审计、原归属和模型调用记录。非视频资产及他人记录编辑、付费续作权限不变。

- 一键做同款的“识别原片 / 替换内容 / 设置与生成”三步导航置于左侧制作卡片最底部，位于内容滚动区之后、独立提交卡片之前；使用上分隔线，三个入口等宽。保留实际完成标志、只读回看及原有步骤切换权限，不改变生成流程。

- 视频生成调用模式图标优先使用已核验的真实来源素材：全模态参考、首尾帧使用即梦可见菜单的原始 SVG 路径；原站没有对应项的文生视频、首帧生视频使用 Lucide Clapperboard、Image。不得恢复手绘拼接或灰色图标底座；原始填充路径禁止叠加 stroke，保留现有白蓝主题与四个模式逻辑。

- Account access uses exactly two fixed identities: the built-in `admin` administrator and one `workspace-user` member whose internal username is `user`. Both default to password `jingyu123` unless explicitly overridden by deployment configuration. The ordinary login form asks only for the workspace password; account registration, additional accounts, approval, disabling, deletion, and role promotion are not available. `admin` may log in remotely to the administrator console and may also return to the workspace, while `workspace-user` can never access administrator APIs. Keep passwords hashed or process-local and never include them in audit details; changing the workspace password revokes that account's active sessions.
- All authenticated users share business histories and operations across every tool. Preserve original `ownerUserId` as provenance, and record the actual actor on new calls and audit events. Account ownership must not restrict reading, downloads, editing, continuation, refresh or confirmed deletion; administrator and live-session security boundaries remain separate. The latest Chinese policy above overrides older feature-specific isolation rules below.
- Keep the account gate and administrator console in the same cold-white, silver, and cobalt internal-platform design language as the product shell. The administrator console uses a persistent left navigation with overview, account management, and audit sections beside a responsive data workspace; mobile layouts collapse the navigation into a drawer and keep wide tables horizontally scrollable. Avoid sub-11px administrative text.
- Local browser development may expose a five-click shortcut on the administrator-login lock icon, but the backend must require a non-production process, a loopback request IP, and a `localhost` or loopback browser Origin before issuing an administrator session. Never enable this shortcut for LAN clients, Docker production, packaged desktop builds, or public deployment.

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

Build app UI in `src/`. Keep `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` intact so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.

## Durable product design decisions

- 音频转文字结果正文使用280px限高阅读框，内容超高才显示展开全文/收起全文；短文本自然收缩，切换记录恢复收起。复制和导出始终使用完整原文，不截断存储数据。

- 音频转文字移除页面级大标题，左上复用 VideoWorkspaceHeading intro 功能说明卡，右侧复用 video-workspace-result-header 与同一标题组件；两侧使用共享80px页眉高度、图标、字号和间距，保留参数切换、历史、识别与计费。

- 文本模型调用基准费率为每次1积分，前端预计与后端计价保持一致，不按本次字数或Token浮动，不重算历史账单；本次不改变模型参数、音频费率和工作流整任务计费规则。

- 音频/视频文件转文字统一每次基础费5积分，再加每分钟0.5积分，按真实时长线性计算后向上保留一位小数（不是最低5积分取最大值）；短音频、长音频及复杂环境同价。前端预计与后端结算共用公式，不重算历史账单，不改变独立实时录音费率。

- 音频转文字底部复用 video-generation-submit/primary/caption：闪电加“开始生成”，下方绿点鲸鱼AI与预计积分单独居中一行；有效素材元数据就绪后展示服务端现行规则预计值，不在按钮内嵌积分、不显示服务商模型摘要。界面调整不改变收费或模型路由。

- 音频转文字结果提供“导出文件”：TXT使用真实分段时间（若有），SRT只在存在有效起止时间时可用；没有时间的记录仍可导出纯文本，不推算或伪造字幕时间。

- 爆款视频拆解空上传卡随内容收缩，不拉伸占满左栏；历史缺少缩略图时使用独立、静音、非播放的临时视频元素补帧并释放资源，不跳转可见播放器、不触发AI重新分析，切换记录后不应用旧补帧结果。

- 爆款视频拆解进入默认空白上传页，历史加载只填充历史列表，不自动选择或恢复最近作品；显式运行中的分析在重复导航时保留。上传卡顶部复用 InputCardHeading 的 Video 图标与“分析视频”，历史数量槽固定3ch并水平垂直居中。

- 音频转文字遇到 ASR_RESPONSE_HAVE_NO_WORDS 时以“识别完成”和正常完成图标展示，正文说明“未识别到可转写的人声语音，本次未提取到文字”，历史记录同步适用；不显示英文错误码或红色失败卡，不断言素材绝无人声。原始诊断与计费状态保留，其他真实错误仍显示失败。

- 爆款视频拆解的视频信息复用 shot-source-facts 的双列浅描边小卡，仅展示原始尺寸与时长；底部为独立共享生成提交卡，Zap 加“开始拆解”，下方绿点鲸鱼AI及原规则预计积分。解析结果标题栏复用80px视频工具标题栏，历史入口称“历史生成记录”，历史与删除控件沿用共享视频样式。

- 视频生成调用模式与音频转文字识别模式共用的下拉选项，右侧固定18px状态列，16px勾选居中，距选项右边缘至少16px；选中与未选中不改变文字列宽度，禁止勾选贴边。

- 音频识别模式仅展示“智能语音识别”和“复杂环境音频”，默认智能；智能模式内部根据素材大小和时长及短模型限制选择 qwen3-asr-flash 或 qwen-audio-3.0-asr-flash-filetrans，替换为短素材时可切回短模型。上传入口按长模型上限接收，复杂环境不自动切换；元数据读取期间禁止提交。覆盖旧四模式入口约定。

- 音频转文字识别模式复用视频生成调用模式的下拉触发器与双列菜单，替代常驻四卡；图标采用20px触发器/18px菜单的无底座线性图标，保留四种模式、模型联动、点击外部与Escape关闭。

- 文本模型调用底部提交区严格复用视频生成的 video-generation-submit/primary/caption：闪电图标加“开始生成”，运行中为“正在生成”；去除右侧箭头，下方显示绿点鲸鱼AI，有可提交文字时展示原文本计费预计积分，保留流式请求及禁用逻辑。

- 视频生成调用模式触发器采用56px紧凑高度：左侧无底座图标及模式名称，右侧辅助说明和下拉箭头，同一行两端对齐；420px及以下恢复名称/说明两行。默认极浅灰底，悬浮浅蓝底与描边且不位移；四种模式共用，不改变下拉内容及调用逻辑。

- 数据工具的采集入口及左上说明卡统一命名“视频采集”，说明卡图标与导航 Download 一致；底部直接复用 video-generation-submit/primary，使用 Zap 闪电加“开始采集”，运行时为“正在采集”，移除右箭头，不显示绿点或积分辅助说明。

- 图像生成高级参数隐藏目录同步/稳定模型/默认性价比标签行、size与n辅助小字及negative_prompt可选说明；生成控制不显示prompt_extend和watermark开关，保留底层默认值和历史回填。底部辅助说明左对齐。

- 音频转文字的“识别模式”四项选择卡参考共享生成参数卡：桌面双列、64px 高、22px 无底座线性图标，图标/标题说明/固定状态位三列对齐，选中态不改变卡片尺寸。选择实时流式后仍保留四项模式切换入口，不改模型联动与识别逻辑。
- 音频转文字的“高级参数”只显示识别模型选择；不展示识别上下文、识别语言、数字格式转换或“服务商适配”说明卡。此为界面精简，底层服务商模板、默认参数、请求兼容和历史数据结构保持不变。

- 数据采集与爆款视频拆解左上角说明卡直接复用 VideoWorkspaceHeading 的 intro 组件和视频工具共享样式，图标、字体、颜色、80px最小高度、内边距与圆角完全一致，不维护功能专属近似标题卡。

- 0 视频生成、2 视频内容替换、3 一键做同款的视频预览、灵感和历史生成记录统一使用 GlassVideo 静帧玻璃背景：冷灰底、当前视频低清模糊静帧、完整 contain 画幅。保持原尺寸、圆角、控件、ref 和同步播放逻辑；切换源不串用旧背景，跨域取帧失败回退冷灰底，不增加第二个播放器或持续逐帧计算。共享资产详情中的视频同样遵守此标准。

- 数据采集的视频详情播放器沿用视频提示词拆解的静帧玻璃模糊背景，保留原播放器尺寸、完整画幅与播放控件；优先取当前视频帧，加载前用当前封面，切换记录不串用背景，不增加第二个视频播放器。

- 数据采集链接输入使用单行文本框，下方为等宽居中的长条“粘贴”按钮，覆盖旧悬浮粘贴方案；识别结果保持字段对齐、12px辅助字与13px内容字，解析模式使用浅灰底轨分段控件，登录操作两列等宽，独立卡片结构保留。

- 视频提示词拆解历史详情的“分析视频”卡片不显示“已保存记录 · 只读回看”说明块、用户日期状态及归档辅助文案，标题下直接展示预览；历史只读、错误反馈与重新创作行为不变。

- 爆款视频拆解上传预览与视频提示词拆解共用视觉标准：正方形舞台、视频完整 contain 居中，背景取当前视频低清静帧并应用 24px 模糊、1.55 饱和度、1.08 亮度与 .62 透明度；切换素材不展示旧背景，取帧失败回退冷灰底，只保留一个播放视频，不改变分析流程。

- 3（一键做同款）创建页第一步的视频上传卡左上角使用与 4“分析视频”完全一致的 InputCardHeading，图标为 Video，标题为“仿制视频”；上传前后保留标题，不增加副说明，不改变步骤或上传逻辑。

- 图像提示词拆解按原图高宽比固定分档：高宽比小于 3 为 5 积分，3 至小于 6 为 10 积分，6 至小于 10 为 15 积分，10 及以上为 20 积分。图像与视频提示词拆解均只在完整模型结果成功后扣费；调用失败、取消、历史读取、保存或归档重试不扣费且不重复扣费。调用前可校验余额，但不得预扣。

- 视频提示词拆解最新收费：30 秒内 20 积分，超出部分每 30 秒加 2 积分，不足一档向上取整，即 20 + ceil(max(秒数 - 30, 0) / 30) * 2。前端预计与后端整任务扣费共用公式，后端读取已归档时长，同任务 ASR/视觉/合成只收一次，保留账单 owner、操作者和规则版本，不重算历史账单；10 积分 = 1 元。

- 2（视频内容替换）的紧凑时间轴沿用 0/1 的尺寸、字体、刻度和交互，智能状态在“视频时长”右侧显示“智能”，固定状态显示秒数；智能禁用轨道且不显示数值气泡，固定仅调节时显示“数字 秒”。本次仅统一展示，2 的智能仍跟随原片，不替换为 duration=-1，不改变时长限制和计费。

- 1（数字人口播）的生成参数以 0（视频生成）为精确视觉标准，使用相同的比例/画质、智能/固定时长条及生成声音样式。智能时长使用 Wan 原生 duration=-1，不进行字数估时，分析和视频提示词不再指定固定秒数；历史保留模式，旧记录缺失标记时仍按固定时长处理，积分估算传递智能模式，不改费率。

- 用户要求“参考”既有界面时，含义为字体、颜色、尺寸、间距、控件状态和动画完全一致，优先复用共享组件与样式，不做近似设计。3 的生成参数沿用 1 的参数卡与声音控件视觉，保留智能跟随时长和既定模型/收费。2 的声音开关统一为“生成声音”：开启提交 audio=true，关闭提交 audio=false 并要求无声，不再将开关用作保留原音轨提示。

- 左侧资产库、素材库、角色库统一归入默认展开的“素材管理”栏目，复用工具组展开动画、箭头和选中样式；收起后子项不可聚焦，保留三个库各自的入口与功能。

- 左侧导航的“文字工具 / 图像工具 / 视频工具 / 数据工具”子菜单使用约 200ms 的轻量高度、透明度和位移动画，箭头同步旋转；收起时子项不可获得焦点。动画不得破坏导航滚动位置或底部分隔线，并遵守系统“减少动态效果”设置。

- 文字调用记录保持 owner 私有与他人记录不可续写；管理员查看他人文字记录时仍为只读，但允许使用独立的 `viewerCanDelete` 权限显式确认删除。前端不得把“不可续写”误当成“不可删除”，删除继续级联清理 conversations 对应的 messages 与 model_runs，并保留操作审计。

- 所有采用“左侧输入 / 右侧结果”的功能工作台，以视频生成为栏宽基准：桌面端左侧固定 430px，右侧占满剩余宽度，栏间距 14px，980px 及以下切换为单列。文字、音频、图像、视频模型工具，提示词拆解，数据采集，爆款拆解，数字人口播、内容替换与一键做同款统一复用 `--tool-input-column-width` 和 `--tool-workspace-gap`；全局导航、设置页导航、资产库与纯列表页不强行套用该栏宽。

- 图像提示词拆解底部提交区复用视频生成的 `video-generation-submit`、`video-generation-primary` 与 `video-generation-caption`：闲置使用 Zap 闪电图标，运行中使用旋转载入图标，下方绿点显示“鲸鱼AI”并在具备图片输入时展示预计积分；保留原拆解调用、长图分段和忙碌禁用逻辑。

- 1（数字人口播）新建底部同样复用共享生成提交卡：闪电+开始生成、绿点鲸鱼AI，有输入条件时展示原动作预计积分；删除参数摘要和右箭头，不改变先整理人物/演绎规则与生成分镜的工作流或计费。

- 0底部生成区复用其他视频功能的独立提交卡与video-generation-primary/caption：闪电+开始生成，无右侧箭头，下方绿点鲸鱼AI；具备提交条件才显示原规则预计积分，不展示服务商/API Key说明，不改计费和提交逻辑。

- 3（一键做同款）与4（视频提示词拆解）的底部生成/重新创作区，与2一样作为左栏独立同级卡片，不嵌在输入面板内部；沿用12px卡间距、14px内边距与圆角、白底细边框，保留所有步骤按钮、状态和积分逻辑。

- 0/1/2生成参数卡统一由共享 video-output-card 样式管理：白底、16px内边距、14px圆角，标题后12px、双列间10px、时长前12px、声音前9px；声音行统一VideoAudioSetting，2允许不同业务文案但不得另写样式。2当前保留原音频仅为提示词要求，两种状态都提交audio:true，不得描述为保证原音轨一致或后期合成。

- 用户沟通中的视频功能编号固定为：0＝视频生成，1＝数字人口播，2＝视频内容替换，3＝一键做同款，4＝视频提示词拆解。编号仅作沟通简称，不替换导航正式名称；当前界面 UI 标准以4（视频提示词拆解）为准。

- 调用模式图标优先保证22–24px下的辨识度：多素材叠帧、文字画框、单幅图像、并列双帧；禁止堆叠音符、小播放框、微型箭头等过密细节，统一24px画布与1.65线宽，无底座。

- 视频生成内容卡片与主面板的外轮廓统一使用 --surface-card-radius（14px），由 layout-system.css 集中管理并覆盖旧10px/11px定义；控件、媒体裁切和圆形图标不混入内容卡片圆角规则。

- 视频生成新建调用模式仅显示全模态参考、文生视频、首帧生视频、首尾帧四项，使用 VideoModeGlyph 的语义化无底座线条图标（素材组合、文字播放、单帧播放、起止双帧），触发器与菜单共用。隐藏其他新建入口但保留底层能力和历史识别，不改变默认文生视频及上传参考后自动切换逻辑。

- 视频生成新建默认文生视频且提示词为空，保留图片/视频/音频参考上传区；有效参考素材上传成功后自动切为全模态参考，取消或失败不切换。全模态参考无有效素材仍不可生成，其他模式与历史回填不受影响。

- 视频生成调用模式的触发器与下拉选项使用无底座纯线条图标，不显示灰色或蓝色图标方块；触发器24px、菜单22px、线宽1.65，保留图标列留白及选中项整体浅蓝背景。

- 视频生成调用模式使用64px紧凑选择框，图标、左对齐标题/说明、右侧箭头三列固定布局；下拉与触发器等宽、桌面双列、极窄屏单列，说明简短且不得省略截断。选中浅蓝底蓝字及勾选，悬浮不位移，复用轻量菜单淡入与减少动态效果规则，不改变模式顺序和默认值。

- 数据采集创建页左栏不使用大白卡再嵌套子卡：功能说明、链接输入、URL 识别结果、解析模式与底部提交各为同级独立卡片，统一 12px 卡间距、14px 外层圆角及 14–16px 内边距。链接粘贴按钮悬浮在输入框内，“开始解析”保留为底部独立卡中的满宽长按钮；不因视觉拆卡改动 URL 识别、登录/CDP 状态或解析逻辑。

- 数字人口播与视频生成的生成参数必须使用相同共享控件与样式，不允许功能专属字号、描述、间距覆盖。“生成声音”统一复用 VideoAudioSetting，说明固定为“开启生成声音，关闭生成无声视频”；业务参数值与支持能力仍按各自接口保留。

- 视频生成提示词默认空白，示例仅以“例如：……”占位提示显示，不计入字数、不作为请求内容；用户输入及历史重新创作回填保持原样。

- 视频生成与视频内容替换的输出参数卡统一称“生成参数”，内容替换复用视频生成的比例/画质双列卡、图标、副文案、菜单、紧凑时长条与音频开关样式。保留各自智能时长及音频语义，不将“保留原音频”改成生成声音开关。

- 视频生成任务详情的“删除记录”入口放在详情标题下方，不埋在参数或上游响应之后；保留明确确认与失败反馈，删除成功同步移除列表卡片，删除中禁止重复操作和关闭，不自动删除历史或撤销上游任务。

- 视频内容替换左侧卡片使用容器gap统一12px间距，不叠加卡片margin；滚动区不额外留右/下padding，首尾卡片与介绍卡、提交区通过外层12px间距衔接。

- 视频功能桌面左栏统一固定430px（视频生成、数字人口播、内容替换、同款、视频提示词拆解），不使用fr比例或随导航收缩改变左宽；右栏minmax(0,1fr)吸收剩余空间，移除1560px总宽上限。980px及以下统一单列；输入卡片占满所在左栏，内部留白保持16px，视频生成不额外添加滚动区右缩进。覆盖旧的比例分栏及视频380px断点规则。

- 视频生成作品卡删除时长/比例独立横栏；底部标题单行省略、悬停可看全名，下方仅显示生成日期时间，不显示模型名，保留再次创作与详情操作及后台元数据。

- 作品详情弹窗不展示模型、内部模式及参数/Request/Response技术JSON区域；保留媒体预览、提示词、参考素材、基本文件信息和操作。仅精简展示，原始参数、调用响应与审计不删除，重新创作仍读取真实数据。

- 一键做同款“仅看成片/原片对比”按钮宽度参考视频内容替换查看方式：112px最小宽度、18px横向内边距，两项等宽。不要为此改动视频内容替换原有宽度。

- 视频内容替换灵感的品类与查看方式按钮统一112px最小宽、34px高、18px横向内边距，底轨42px；顶部按钮组与视频舞台及底部播放控件共用14px桌面/12px手机内侧对齐线，两组保持左/右对齐并在空间不足时换行。

- 数字人口播删除左侧“其余步骤由系统处理”说明卡；创建页右侧默认灵感流程，展示人物与口播稿、确认演绎规则、审核动作分镜、生成口播视频四步，明确两次人工确认，不伪造生成案例。右上保留历史生成记录切换及原筛选，不改变真实任务与计费。

- 常用输出内双列比例/画质行与下方时长、声音栏左右边界一致：整行100%宽、无横向额外缩进、minmax(0,1fr)等宽列。图标留白仅在按钮内部设置，覆盖旧的整行收窄约定，并同步共用参数区。

- 参数预设下拉菜单统一image-preset-menu规范：12px圆角、轻阴影、标题13px/600、说明12px/400、列表项54px、灰蓝默认/浅蓝选中、右侧勾选、160ms轻淡入，长菜单内部滚动；比例网格保留，详情见docs/ui-design-system.md。

- 文本输入卡统一以“本次替换要求”为样式基准：视频内容替换、视频生成、图像生成、文本用户/系统消息、数字人口播稿标题采用SquarePen铅笔图标，复用PromptEditor的自增高输入、左字数/右灰蓝展开编辑及30px居中底栏，底部10px留白。标题与占位按用途保留，口播稿仍为口播稿，不改变输入限制、粘贴、快捷键或模型语义。

- 灵感采用稳定播放器占位，不以高度不同的加载页替换；同款灵感在当前工作区内保留挂载，切历史隐藏并暂停，导航不通过entryVersion重建。进入时绘制前切回灵感；加载就绪、缓冲、失败、单音轨和离开暂停遵守共享播放器逻辑，不跨账号持久缓存授权媒体。规范见docs/ui-design-system.md。

- 视频内容替换提示词底栏保留适量呼吸空间：30px最小行高、内容垂直居中、上下3px及左右2px内边距，卡片底部10px留白；字数居左、展开编辑居右，覆盖此前6px底部留白约定。

- 视频内容替换要求卡片底栏沿输入区左右边界对齐，字数居左、展开编辑居右，底部仅保留6px内边距，避免底栏下方多余空白；不改变输入框自适应增高和其他参数卡片留白。

- 视频生成常用输出标题用 Settings2 调节图标；其双列比例/画质、紧凑时间轴与单行声音作为参数区规范，记录于 docs/ui-design-system.md。数字人口播生成参数同步比例值/分辨率副文案、Monitor画质图标、居中留白和声音配色，保留固定分镜时长及口播声音语义，不新增智能模式。

- Wan 3.0 视频生成不跟随云服务商的限时折扣：标准版按 480P=5、720P=10、1080P=15 积分/秒计算，Prime 按官方 1.5 倍倍率计算为 7.5、15、22.5 积分/秒。计费时长为输入参考视频与输出视频秒数之和；文字与图片输入不折算时长，失败调用不扣费。全局仍使用 1 元=10 积分的账务换算约定，但上述为产品销售价，不得被临时采购优惠自动覆盖。
- “一键做同款”与“视频内容替换”的底部生成区必须严格复用 `video-generation-submit` / `video-generation-primary` / `video-generation-caption`，不允许参考后另写近似样式。标准为：14px 提交区内边距、10px 内部间距、44px 按钮高度、10px 圆角、brand-500 背景/brand-600 边框、14px/600/20px 白字、18px Zap 图标；下方 12px 灰字及 6px `#25ac84` 绿点。文案为“鲸鱼AI · 预计消耗 N 积分”。视频预估与服务端实际扣费都必须对最终积分使用 `Math.ceil` 向上取整，禁止显示或扣除小数积分。完整实现记录在 `docs/ui-design-system.md`。

- 同款底部主按钮与视频提示词拆解共用唯一提交样式：brand-500默认、brand-600悬浮与边框、禁用透明度0.55、14px/600文字、18px图标、44px最小高度、10px圆角、无位移阴影，聚焦描边一致。上传同款原片不自动切换右侧灵感为工作结果，本地预览URL在绘制前更新，输入区关闭滚动锚定，避免上传闪跳。

- 视频内容替换“本次替换要求”不再显示“已启用 AI 优化”标签，仅移除展示、不改实际提示词整理逻辑；该功能的“展开编辑”文字与图标使用低强调灰蓝色，悬浮适度加深。

- 视频生成常用输出的比例/画质卡片悬浮保持位置不动，不做 translateY 上浮；仅保留背景、边框和阴影的状态反馈。

- 视频生成比例/画质卡片图标左侧保留16px留白、图文间距10px；副文案仅显示所选比例值（自适应为“跟随参考素材”）或分辨率（如720p/1080p），不显示推荐用途或画质说明，菜单选项内容保持不变。

- 视频内容替换灵感顶部的纯分段按钮采用宽松横向尺寸：品类项最小86px、查看方式项最小112px、左右18px内边距；保持原高度和两组左右对齐，不使用紧挤的小按钮。

- 视频内容替换灵感顶部只保留两组紧凑分段按钮，删除“灵感品类/查看方式”可见标题及外层卡片背景、边框、内边距；人物/产品/场景靠左，素材与结果/原片对比靠右，不拉伸铺满，窄屏自然换行且保持两侧对齐。保留可访问组名称与现有分段按钮状态样式。

- 视频内容替换灵感的对比播放器底栏沿用同款共享内边距与全宽分隔线，不对内部 controls 使用负边距；通过播放器整体抵消外卡片内边距，避免 overflow 裁切按钮、轨道或背景，移动端同步处理，底部圆角保持完整。

- 视频生成常用输出的比例/画质选择卡保持双列并适度收窄，使用64px紧凑高度及“固定图标列/弹性文字列/箭头列”居中布局；比例图标不使用纵向偏移，画质补充显示器图标，不改变时长、声音及菜单选项逻辑。

- 视频内容替换灵感品类、查看方式及同款“仅看成片/原片对比”分段按钮与左侧替换素材共用 video-workspace.css 样式：34px 按钮、12px 字号、550/选中650 字重、14px 图标，浅灰底轨、白色轻阴影选中态、蓝色选中文字，统一悬浮/焦点/禁用及160ms颜色背景阴影过渡；保留原布局和切换逻辑。

- 视频内容替换的灵感及历史成片对比同步一键做同款的精简样式：隐藏列标题辅助小字与底部静态同步说明，保留加载/错误反馈；同步播放默认 brand-500、悬浮 brand-600、白字及 brand-600 边框，通过共享对比播放器样式维护。

- 一键做同款对比播放器不显示“动作与节奏参考”“同款效果”等列标题辅助说明及底部静态同步说明，保留加载和错误反馈。同步播放按钮与左下主按钮一致：默认 brand-500、brand-600 边框，悬浮 brand-600、白字；不改变播放逻辑或其他功能的对比说明。

- 逐镜证据与原片口播折叠卡复用 ExpandableCard：外框统一 14px 圆角并裁切内部背景，展开/收起采用约 280ms 高度与淡入淡出过渡，内容保留挂载以支持收起动画，关闭内容不可聚焦；禁用滚动锚定避免瞬间位移，遵守减少动态效果设置。

- 折叠栏目标题固定采用“左侧图标 + 标题 + 数量（如有），最右侧展开箭头”的结构，参考逐镜证据；原片口播与时间码保留原名称及内容，数量用真实时间码段数，没有数量时省略。统一标题行尺寸、字体与间距，隐藏原生三角标记，箭头展开旋转并遵守减少动态效果设置。

- 一键做同款历史详情左侧底部统一为满宽 RefreshCw 循环箭头加“重新创作”，复用开始生成按钮样式，替代只读状态与查看成片入口；点击复用空白新建流程，不打开文件选择、不创建记录或调用模型，不删除历史。新建中的正常步骤按钮保持不变。

- 一键做同款步骤导航的完成标志由实际已保存的处理结果决定，与当前查看的 1/2/3 步骤独立；已完成步骤即使被选中仍显示勾选，切换只改变当前高亮。视频生成中或失败不显示第三步已完成，历史回看不改写任务状态或触发调用。

- 三个视频业务功能（拆解、同款、内容替换）的历史入口统一固定 164px 宽与 3ch 计数槽；空记录显示 0，100 条及以上显示“99+”，计数位始终保留，不影响菜单内部布局。

- 视频提示词拆解右上角历史生成记录按钮固定 164px 宽，计数预留 3ch 并采用等宽数字；0–99 显示真实数量，100 条及以上显示“99+”，位数变化不推动相邻按钮。

- 视频提示词拆解历史详情底部仅保留满宽“重新创作”，复用开始生成的 shot-submit-area/shot-recognize 样式及悬浮、聚焦、禁用细节，图标用 RefreshCw 循环箭头；替代重新加载与上传新视频两个按钮，点击回到空白新建界面，不直接调用模型或扣费。

- 视频提示词拆解、同款、视频内容替换的历史弹层顶部统一提供 Plus 加号图标与“重新创作”，回到新建输入界面且关闭弹层，不自动打开文件选择、不创建任务、不调用模型或扣费；原有历史不删除。列表仍在打开时加载，拆解不再显示“刷新列表”按钮。

- 同款历史弹层对齐视频提示词拆解的图文列表：真实归档关键帧缩略图、三行名称/分辨率时长/创建时间用户、独立状态标签，缺图明确占位；保留制作新同款入口，不显示逐条删除图标。两个功能的灵感切换按钮与右侧删除记录使用一致的 12px 字号和 500 字重。

- 视频提示词拆解历史条目使用三行信息：文件名（灰蓝色、省略超长名称）、视频分辨率与时长、记录创建时间与创建用户；不再显示记录短 ID，缺失元数据明确标注未记录。

- 一键做同款选择/更换原视频仅建立当前页面本地草稿，不创建服务端任务、不归档媒体、不增加历史记录；第一次明确点击“开始生成”并通过模型配置检查后，才创建记录、归档原视频并开始识别。创建成功前失败不产生本地虚假历史；已创建记录重试复用原 ID，本地未提交草稿不可作为历史记录删除。

- 同款、视频内容替换、视频提示词拆解的结果栏历史与删除按钮共用 video-workspace.css 的精确标题栏选择器：12px 字号、20px 行高、6px/9px 内边距、6px 图文间距、14px 图标、8px 圆角，数量无独立底色；删除的普通/悬浮/禁用颜色一致，不影响历史弹层内部条目。

- 视频内容替换右上角操作对齐同款：历史入口称“历史生成记录”，使用 History 图标、数量与下拉箭头；灵感选中态使用同款浅蓝底与浅蓝描边，删除按钮使用同款内边距和状态色。底部主操作为闪电图标加“开始生成”，沿用同款按钮尺寸与主题色，不修改模型和收费规则。

- 视频提示词拆解的“删除记录”使用产品内自定义确认对话框，不调用浏览器系统 `confirm`；对话框明确展示记录名称、归属与保留范围，提供取消和确认删除，点击遮罩空白处、关闭按钮或按 Escape 可退出，实际删除请求进行中不得重复提交或误关闭。

- 最新视频权限约定（覆盖下方旧的 owner-only/admin-only 删除约定）：所有已登录用户均可查看并显式确认删除共享的视频记录，包括视频生成/内容替换、同款/长视频、视频提示词拆解、爆款拆解、数字人口播和视频采集记录；保留原 owner、实际操作者审计及计费归属。他人记录的编辑、上传、刷新上游任务与付费续作不因此放开，非视频私有记录保持原规则。同款历史列表不显示逐条小垃圾桶，仅通过选中记录后的主“删除记录”按钮确认删除。

- 一键做同款与视频提示词拆解的历史入口统一命名“历史生成记录”；同款底部提交区与拆解保持相同满宽分隔线、14px 内边距及生成按钮高度。打开同款历史列表刷新服务端权限，每条记录提供独立删除入口，读取最新权限后进入确认，不绕过原 owner 与 admin 删除规则，不直接删除。

- 视频提示词拆解历史操作统一称为“重新加载”，仅重新读取已保存记录，不重新识别或扣费；右侧仿制提示词标题栏复用视频业务共享 80px 标题栏，与同款灵感的留白和分隔线对齐。视频提示词拆解与一键做同款的左上角介绍卡图标分别与导航的 ScanSearch、WandSparkles 保持一致。

- 一键做同款新计费规则：计费秒数 ceil(最终输出秒数)，整套积分 ceil((计费秒数 * 10 + 20) / 5) * 5，1 元 = 10 积分。默认 Wan 3.0、720P、短边 512 分镜请求不变。新规则首次模型处理收一次 20 积分基础费（识别、文案、分镜），最终视频扣剩余部分；同记录基础费不可重复收取，最终提交重复请求拒绝，不重算历史账单。账单记录项目、计费秒数、规则版本与整套金额。底部生成按钮使用闪电与“开始生成”，主题蓝默认、深蓝悬浮，绿点“鲸鱼AI”，具备生成条件才显示整套预计积分。

- 视频提示词拆解未上传视频或时长尚未就绪时，生成按钮下方仅显示小绿点与“鲸鱼AI”，不显示预计积分占位或分隔点；取得有效时长后才追加预计积分。

- 视频提示词拆解历史页“← 上传新视频”只返回空白上传初始页，不直接打开文件选择器；清理当前预览、识别结果与预计进度，保留服务端历史，用户再次点击上传区域才选择文件。

- 视频提示词拆解右上角以垃圾桶图标加“删除记录”替换复制入口；选中可删除记录时红色，未选中、他人只读记录或忙碌时灰色禁用。删除需确认记录与归属，服务端校验 owner；使用逻辑删除保留归档媒体、调用与审计，不重新调用模型，结果区内复制提示词功能保留。

- 视频提示词拆解预计积分先将原视频秒数按 15 秒向上取整，再按秒数 / 3 + 5 展示，即 ceil(秒数 / 15) * 5 + 5；仅展示估算，不改变实际扣费。历史说明卡删除“返回当前拆解”，底部“上传新视频”使用向左箭头；生成与上传按钮使用与视频生成一致的 brand-500 主色、brand-600 边框。

- 视频提示词拆解底部使用满宽钴蓝“小闪电 + 开始生成”按钮，删除左侧独立预计积分与调用量，下方居中显示小绿点与“鲸鱼AI · 预计消耗 x 积分”。展示估算按视频秒数 / 3 + 5，最多两位小数，未上传显示破折号；此展示调整不自动迁移后端扣费。读取历史失败后的重试保留不调用模型、不扣费的独立语义。

- 积分定价统一采用“1 人民币元 = 10 积分”；各功能正在分别重新核算人民币金额，先确定该功能的人民币费率，再换算为积分。不得把旧积分数直接当作人民币单价或据此批量重定价；未明确确认的功能费率只作为建议，不自动修改扣费、历史账单或余额。此为新的定价约定，不能把尚未迁移的旧实现描述为已生效。

- 视频提示词拆解提供右上角“拆解记录”图文历史入口；显式开始识别后先归档原视频，再保存识别出的关键帧、原始口播与时间戳、证据警告和最终原始提示词。历史持久化到本地后端，刷新或再次进入可回看；回看只读、可复制，不重新识别、不启动预计进度、不额外调用模型或扣积分。所有登录用户可按共享视频历史规则查看，原 owner 不变且他人记录不可修改。归档失败明确提示并允许只重试保存/读取，不能用重新识别掩盖失败或重复扣费；过去未归档的记录不伪造恢复。

- 视频生成时长条不做端点或刻度吸附：拖动、触控和键盘均按 1 秒调整，松开或失焦后保留已选值（如 19 秒、21 秒），仅受最短 2 秒与实际可选上限约束；5 秒刻度只作视觉参考。

- 视频生成时长条的展示轴固定从 0s 起到 30s，每 5 秒显示刻度；实际选择仍限制最短 2 秒，鼠标、触控和键盘均不得选到 0/1 秒，参考素材占用后的可选上限继续生效。轨道、滑块、浮动秒数与禁用区共用零起点坐标。“生成声音”整行开启时使用淡蓝底与浅蓝边框，关闭时恢复白底，颜色与实际 audio 开关同步；不改变其他功能的时长条或声音语义。

- 一键做同款的删除入口与视频内容替换一致，显示垃圾桶图标加“删除记录”：选中且有删除权限时红字、红图标和淡红边框，灵感页、未选中、无权限或操作中为灰色禁用；灵感页历史菜单不显示残留选中态。点击后先确认具体记录与归属，不立即删除；取消、切换记录和返回灵感清理确认状态，失败保留原记录且可重试，保留现有服务端删除权限与生成作品。

- 爆款视频拆解左上角功能说明卡不显示“AI 深度解析”状态标签，右侧解析结果标题栏不显示“拆解已完成”状态标签；保留拆解记录、删除记录、标题说明以及实际解析过程和错误状态。

- 视频生成时长条使用细滑轨、小圆形手柄和始终可见的刻度；当前秒数紧邻标题，只有拖动或键盘调节时在手柄上方轻量显示秒数气泡，松开、取消或失焦后收起。不得恢复常驻大圆数字、隐藏邻近刻度或交互时撑高面板；气泡与标题、轨道及刻度分层不遮挡，保持紧凑和减少动态效果支持。保留智能/固定与时长上限，键盘按 1 秒调整且不因失焦被吸附，不影响其他业务工具的时间条。

- 全局功能页顶部的页面标题与简介保持左对齐，并与下方工作区左边界对齐；标题容器不得因 `margin: auto` 在纵向 Flex 布局中按内容宽度收缩后整体居中。

- 常用输出的精简以原有结构为准：保留双列比例/画质、“智能 / 固定”切换、数值气泡和 5 秒间隔刻度时间条，智能跟随模式也保留禁用的时间条，不替换成说明段落；仅删除指定辅助说明与帧率说明框，声音独占一行，不借文案清理重排控件。

- 视频内容替换与一键做同款的时长采用“智能 / 固定”时间轴；新同款默认智能跟随原片，按接口整数秒要求取整并显式提交该时长，不用上游 duration=-1 冒充等长。固定模式按 1 秒调节并遵守参考与输出总时长限制，旧记录设置不改写。删除常用输出中的型号时长说明和帧率/批量数量说明框，视频时长标题 13px，声音设置独占一行；生成声音与保留原音轨含义不得混淆。

- 视频内容替换左侧“原视频”标题仅保留图标与名称，不显示“动作与镜头基准 / 仅支持 1 个”；“替换素材”标题不重复右侧类型参考图标签，“本次替换要求”不显示重复说明，保留实际类型切换、上传提示与输入占位文案。

- 视频内容替换与一键做同款的创建页上传后预览复用 SourceVideoPreview，与视频提示词拆解的新样式一致：4:3 黑底 contain 舞台、左文件名省略/右时长尺寸、满宽居中上传图标加“重新上传”；点击播放区域和文件名不触发文件选择，保留上传校验、忙碌禁用及历史只读流程。

- 视频提示词拆解上传预览的视频舞台固定为 4:3 宽高比，宽度跟随卡片、高度按比例计算，不再固定像素高度；视频完整居中 contain 展示，其他画幅用纯黑背景填充，不裁切或拉伸。

- 视频提示词拆解上传后的预览卡：视频下方左侧单行显示文件名，超长省略且悬停可查看全名；右侧显示时长与尺寸，保留独立间距，窄栏参数可换行但不得被文件名挤占。删除左侧文件装饰图标与误导性的叉号，下方使用满宽居中的上传图标加“重新上传”按钮；按钮仅打开文件选择，取消不移除当前视频，也支持重新选择同一文件。沿用统一正文、辅助信息和控件字号，不改变识别与计费逻辑。

- 数字人口播创建页左侧的主体人物、口播稿和生成参数使用三个同级独立输入卡片，直接放在工作区背景上，统一 16px 内边距、11px 圆角和 12px 卡间距，不再由大白卡嵌套包裹。顶部功能介绍卡与底部提交区保持独立，桌面仅输入卡片区域内部滚动；保留字段编号、上传与替换、字数限制、输出参数及真实生成流程，不改动记录详情页。

- 左侧上传、提示词和参数卡片复用 `InputCardHeading` 紧凑标题：17px 无大底座图标、14px 标题、12px 说明，统一标题间距与卡片内边距；用途说明放标题下方，数量/状态和操作放右侧，窄栏自然换行不挤压。功能介绍卡和右侧结果栏保留原有大图标与更高层级；数字人口播等有真实输入顺序的内部字段保留 22px 编号、13px 字段标题。素材限制、文案、步骤、模型刷新、上传与提交逻辑不因统一样式而改变。

- 视频提示词拆解与一键做同款复用 `ShotRecognitionProgress` 和 `RecognitionPipeline`，都呈现“本地处理 / 文案识别 / 画面分析与提示词整理”三个阶段及预计进度；保留真实处理映射、统一字体、序号与连接线，无额外步骤外框。未开始时不显示“点击下方按钮后开始识别”；识别与归档成功后才到 100%，失败停止、重试或换记录重置，历史回看不得启动计时或改写记录。

- 一键做同款左上角使用与视频提示词拆解一致的独立 `VideoWorkspaceHeading` 功能介绍卡，下方是独立制作面板；保留“1 识别原片 / 2 替换内容 / 3 设置与生成”原有顺序、权限与历史只读跳转，三个入口等宽居中占满一行，窄栏可将序号置于文字上方。第一步不重复显示“原视频 / 识别镜头、文案与原片节奏”标题，直接展示上传与识别流程；只读说明放功能介绍卡，步骤二、三保留对应操作标题。只调整展示，不改变素材、模型调用、计费或目标分镜审核逻辑。

- 视频提示词拆解的整体百分比明确标注“预计进度”：先按视频时长和调用量估算，后续参考当前浏览器会话内最近成功任务的归一化平均耗时平滑推进，90% 后减慢、未完成最高 98%，仅真实成功后显示 100%。失败停止、换文件或重试归零、卸载清理计时，遵守减少动态效果设置；仅保存匿名耗时样本，不保存内容或冒充模型真实进度，不改变实际识别、计费或任务完成逻辑。

- 文本模型调用、图像生成、视频生成通过 `model-tool-workspace.css` 和 `ModelResultHeader` 共用分栏和右侧记录标题栏：桌面左栏 430px，窄桌面 380px，900px 及以下统一单列，栏间距 14px。右侧标题分别为“对话记录 / 图像记录 / 视频记录”，字体、内边距、标题栏高度与响应式规则一致；窄结果区操作可只保留带可访问名称的图标。保留各自内容、记录、内部滚动、参数和提交逻辑，不改动其他业务工具的布局。

- 文本调用的用户/系统消息、图像生成和视频生成的主提示词共用编辑器：随内容和栏宽自动增高，超长内容达到适合视口的高度后内部滚动。底栏紧凑单行，左侧只显示“当前数字 / 已有上限数字”（没有既定统一上限时只显示当前数字，不虚构限制），右侧使用无底色、无描边的展开图标与“展开编辑”文字；不显示快捷键、粘贴说明或角色提示，图像提示词下方不放测试填入按钮。在大弹窗中编辑同一份文本，关闭、完成或 Escape 不丢修改；弹窗不触发模型调用，图像粘贴参考素材、行内快捷键及原有长度限制保留；不改变高级 JSON 参数等非提示词编辑行为。

- 所有业务功能的完整提示词输入与提示词结果以“视频生成”为视觉基准：在卡片内始终 `width: 100%` 且使用 `border-box` 和 `min-width: 0`，编辑态复用 `PromptEditor` 的“字数 + 展开编辑”结构，只读历史与生成结果复用同款满宽内容面。口播稿、URL、技术 JSON 和普通参数不得因此冒充提示词编辑器。

- 共享提示词卡片在字数与展开入口下方只保留 6px 底部内边距，不改变其他参数卡片的留白；展开编辑弹窗与遮罩使用约 160–180ms 的轻量淡入，遵守系统“减少动态效果”设置，不延迟编辑、焦点恢复或关闭。

- 视频内容替换的灵感卡不再显示案例标题、说明或装饰标题图标；顶部以“灵感品类”和“查看方式”两个同排控制栏呈现，窄区域可上下排列以防溢出。每次进入默认“原片对比”，仍可切换“素材与结果”；素材与结果的上下关系用简洁向下折线箭头表示，不显示“替换生成”标签。本规则不改变一键做同款的灵感界面或共享对比播放器默认行为。

- 一键做同款的记录删除与只读查看权限独立：管理员可显式确认删除任意账号的原版或目标分镜版同款记录，包括旧账号未完成草稿；普通用户仅能删除自己的。后端下发独立删除能力并再次鉴权，保留他人记录不可编辑、上传或付费续作的限制；确认框标明记录及归属，审计记录操作者和原 owner，删除失败不得改写制作状态，生成作品与模型调用保留。

- “视频提示词拆解”左上角使用独立的 `VideoWorkspaceHeading` 功能说明卡，标题为“视频提示词拆解”，与视频内容替换、数字人口播共用字体、图标、卡片尺寸及工作区栏宽和响应式断点；上传与识别操作置于下方独立面板，不重复显示原有“原视频”大标题，桌面保留内部滚动和固定提交区。

- 连接用户正在使用的浏览器做验收时，Puppeteer `connect` 必须显式设置 `defaultViewport: null`，保留真实窗口尺寸；不得在用户标签页执行 `setViewport` 或留下 CDP 尺寸模拟。桌面、手机等视口矩阵只在独立无头浏览器中验证。真实页面验收结束前检查实际视口与窗口匹配、左右区域均可见；若此前测试遗留尺寸模拟，清除该模拟后复核。

- 视频业务工具（一键做同款、视频内容替换、数字人口播）以一键做同款为共同视觉基准，通过 `VideoWorkspaceHeading` 与 `video-workspace.css` 共享标题、说明、图标、卡片、栏宽、间距与响应式断点。标题 15px、正文 14px、控件 13px、辅助文字至少 12px；数字人口播和视频内容替换左上角说明卡保持相同结构与尺寸。功能切换保持工作区边界、左右分栏及结果标题对齐，功能独有内容不改变全局布局规则。

- 视频内容替换的已完成普通记录复用同款的“仅看成片 / 原片对比”，优先使用归档的原视频与成片；原片缺失时说明原因并禁用对比。切换记录和离开功能停止播放，不将上一条记录的素材带入下一条。产品灵感使用用户指定的最新成功案例作为独立私有副本，更新时媒体 URL 携带版本，避免缓存继续显示旧案例。

- admin 可删除所有用户的爆款视频拆解记录，普通用户只能删除自己的；此权限仅扩展拆解记录的显式删除，不开放他人记录的编辑、重新分析或其他功能的跨账号删除。删除前确认记录与归属，审计保存实际操作者和原 owner；保留服务端原视频归档及模型调用，删除标记防止旧浏览器缓存重新同步已删除记录。删除他人记录不得清理管理员自己同名素材的缓存。

- “一键做同款”每次进入或再次点击导航时，右侧默认展示“灵感”的原片 / 成片同步对比，使用用户选定的车载香薰案例。保留左侧素材、草稿与历史；显式查看历史、操作制作步骤或提交新任务才切到工作结果，后台轮询不得抢占灵感。灵感视频保存为私有数据目录下的独立副本，经登录接口读取，不依赖可删除的制作记录或资产，不放入公开静态目录；切换功能时暂停播放。

- “一键做同款”只保留原 Turbo 的目标分镜编辑与确认流程，对外统一命名为“一键做同款”，删除原版独立入口与直接引用原片截图生成的界面路径。历史列表合并 `one-click-remake` 和 `one-click-remake-turbo`，保留原始 ID、workflowType、owner、任务、提示词、归档路径和时间，不复制记录、不改写审计、不自动补生成。新记录继续使用兼容的内部 `one-click-remake-turbo` 类型；旧浏览器入口自动映射到统一入口。原版记录只读回看、播放与对比，缺少目标分镜时说明其原流程未生成；普通用户隔离、admin 跨账号只读及显式删除权限保持不变。

- 同款的成片对比区沿用全站系统字体、冷白银灰底和钴蓝强调色；切换、播放、重播与音轨控件统一为 13px 中等字重，图标、按钮高度与圆角保持紧凑一致。进度条使用细灰轨、蓝色已播进度与小圆形手柄，不沿用浏览器默认粗边滑杆。组件字号不能被外层 `font: inherit` 重置放大；调整样式不得改变同步播放、音轨选择、完整画幅与历史只读行为。

- 同款历史回放优先读取真实存在的本地视频资产，任务详情提供独立的归档回放地址，保留原始上游 URL 和审计记录。切换记录时先获取对应任务的归档信息，不能抢先播放过期链接或前一条记录的成片；不存在的归档不得伪造为可播放结果。

- admin 默认可查看所有账号的已持久化业务历史，包含文本对话、音频转写、数字人口播、数据采集、爆款视频拆解以及一键做同款 / Turbo；详情与归档原视频、素材、分镜须同步可读，保留原始 owner、积分和审计归属。普通成员保留既有私有历史隔离与团队媒体共享规则。新增的跨账号历史查看为只读，不自动迁移为 admin 草稿、不触发保存、续写或付费生成；同一素材在不同账号下的拆解记录不得按 stableKey 合并。此规则只覆盖服务端已保存记录，不开放他人浏览器草稿、登录凭据或平台会话。

- Turbo 已提交的历史记录通过左上角“识别原片 / 替换内容 / 设置与生成”直接只读回看：第一步展示保存的识别结果与原片关键帧，第二步展示替换要求、原片截图与已生成目标分镜，第三步展示生成参数与成片。回看步骤仅保存在界面状态，不改写制作 stage/status、提示词或更新时间；不出现返回修改、重新上传、重新识别、重新编辑图片或重新生成操作。展示实际归档的分镜关联，不按当前策略重新选帧或重算历史提示词；缺失内容明确说明，不自动补生成或扣费。创建中的正常审核生成流程保持不变。

- Turbo 目标图审核的操作区采用紧凑完成数量、生成/继续按钮与确认按钮；图片齐备后突出确认动作，不保留横向占满的大生成按钮。已完成的 Turbo 视频提供“仅看成片 / 原片对比”，并排完整 contain 显示原视频和成片，共用播放、暂停、回到开头与拖动时间轴，按同一时间点播放至较短视频结束。默认只播放成片声音，可切换原片声音或全部静音；缓冲或加载失败时不能让另一段继续独播，离开功能或记录时停止对比播放。原片不可用时禁用对比并说明原因，不影响单独观看成片。

- “一键做同款”采用原 Turbo 流程：分析原片后按主要语义片段精选少量代表帧，先真实调用图像编辑替换产品、移除字幕，默认短边 512 的低清请求尺寸（竖屏 512×896），不承诺模型端提速或更低计费。图像编辑只能使用当前截图和产品要求，禁止注入整段 section.visual / section.prompt、镜头序列或口播；一张截图对应一张同一时刻、同一机位的修改后单幅照片，禁止分屏拼图。目标图归档并经用户确认后，视频仅引用编辑后的分镜，不混入原片截图。允许单图重新编辑且只重做该图；已成功图像在归档重试时复用，结果不确定时禁止自动重复计费。策略或尺寸更新必须使旧审核失效，旧图保留对照并提示手动重新生成，不能自动扣费。不得承诺必然无字幕或完全还原。

- 视频生成的提示词卡片不显示“填入基础商品视频测试提示词”快捷按钮，保留输入框与字数统计。

- 图像、视频模型工具的对外名称分别使用“图像生成”“视频生成”，同步导航、页面标题及指南名称，不改变内部路由与调用逻辑。

- 视频工具中的提示词拆解入口统一命名为“视频提示词拆解”，与“图像提示词拆解”区分。

- 视频参考素材的独立“更换”按钮在图片下方占满卡片宽度，图标与文字居中，避免窄小左对齐按钮。

- 视频模型调用的参考图片缩略图完整居中显示；点击图片打开大图预览，单独“更换”按钮才打开文件选择，删除独立。大图支持关闭按钮与 Escape，不裁切原图。

- 视频模型调用默认使用列表首位的“全模态参考”。重新创作必须将业务任务类型映射为实际输入模式：一键做同款、视频内容替换使用全模态参考，原生编辑、延长和首尾帧等保持原模式；参考素材可删除，不能让未知业务模式回退显示成文生视频。

- 视频模型调用的 audio 开关命名为“生成声音”，明确开启生成声音、关闭生成无声视频；不要用“同步音频”混淆是否生成声音与音轨来源。

- 视频内容替换创建成功后必须显式切到本次新任务记录，关闭历史弹层；后台轮询仍不能抢占用户主动打开的灵感页。数字人口播删除全局顶部标题、说明和使用指南，创建页左上角用独立紧凑功能说明卡片。

- 视频内容替换右侧输入预览使用有明确高度的居中 contain 舞台，图片与视频脱离固有尺寸布局，完整显示横竖素材；禁止因媒体固有高度撑开后被 overflow 裁切。

- 视频内容替换历史弹层使用较大图文列表，以替换素材缩略图、原视频与素材文件名、时间、状态和记录短编号区分任务，不依赖高度相似的模板提示词；无可用历史图片时显示真实缺失占位，不伪造预览。

- 视频内容替换的“替换记录”位于结果区右上角、灵感旁边，作为带数量的历史弹层按钮；不常驻占用预览空间，选择记录、点击外部或按 Escape 后关闭。

- 人物、产品、场景等同级短选项使用紧凑分段控件：浅灰底轨、白色轻阴影选中态、克制蓝色图标与文字；避免三个大号描边按钮，保持与视频时长切换的视觉语言一致。

- 视频内容替换的素材类型为人物、产品、场景三个互斥按钮，共用单图上传；各类模板及 AI 优化遵守对应替换范围，切换类型清除旧分析但保留素材。所有最终提示词禁止字幕、贴字、屏幕标题和继承原片字幕，口播仅通过音频呈现；真实产品包装标识不作为字幕移除。

- 视频内容替换不显示页面顶部标题、说明和使用指南；每次进入（包括再次点击当前导航）默认展示已有灵感案例，不清空上传素材、草稿或任务。历史选择与提交才主动展示结果，后台任务刷新不得抢占灵感视图。

- 视频内容替换的灵感卡右上角使用人物、产品、场景三个紧凑切换项；人物保留舞蹈换人案例，产品使用车载香薰真实替换案例，场景使用室内口播真实换景案例。每类均可在“素材与结果”（原视频、替换素材、模仿视频）和“原片对比”之间切换；原片对比复用一键做同款的同步播放、时间轴和音轨选择。产品与场景灵感保存为独立私有媒体副本，不依赖可删除的历史记录或过期上游链接。

- 视频内容替换的要求输入区不再提供手动“AI 优化提示词”按钮，显示不可点击的“已启用 AI 优化”状态；实际提交继续由固定模板自动整理替换边界、素材职责、音频与无字幕约束，不因状态文案额外发起文本模型调用或增加积分消耗。

- Keep one stable product shell across all current and future tools: global sidebar, page header, task-status pattern, typography, color, spacing, radii, and control language stay consistent.
- 功能页桌面外层留白统一收紧为上 14px、左右 18px、下 18px，窄屏按共享断点缩小，并让固定工作区占满剩余高度，不因缩小 padding 留出新的底部空白。同级的主面板、内容卡片和记录卡片统一使用“一键做同款”外层面板的 14px 圆角；按钮、输入框、标签、头像、开关、媒体本体和缩略图保留各自控件或圆形语义，不做全局 `*` 圆角覆盖。完整视觉规范维护在 `docs/ui-design-system.md`。
- 全站空上传框统一参考“一键做同款”：最小高度 190px、26px 顶部图标、14px 中间主文案、12px 底部必要说明、10px 纵向间距、11px 圆角和浅灰虚线边框；图标不增加方形底座。不同功能只替换主文案与格式、数量、大小、时长或建议说明。此规则只覆盖未选择文件的空状态，已上传预览、错误、禁用与重新上传状态保留各自媒体和交互语义；共享实现维护在 `src/upload-dropzone-system.css`。
- 全站功能页采用统一的语义排版层级，但统一不等于所有文字同号：页面标题、功能标题、正文、小标题/控件、简介和元数据必须保留清晰主次；技术参数名、参数提示与输入值使用更紧凑的独立层级，避免长字段挤压换行。各功能左侧输入、右侧主结果与外层工作区隐藏可见滚动条，保留滚轮、触控与键盘滚动，不改用 overflow:hidden 截断内容；弹层、下拉菜单、编辑框和代码/表格等内部滚动条不随之隐藏。
- Individual tools replace only the functional workspace: their inputs, settings, preview, timeline, and result states may differ without redesigning the entire application.
- Use selected direction 3 as the visual source of truth: cold white and silver surfaces, near-black typography and primary actions, restrained cobalt-blue selection states, sparse borders, compact professional density, and no decorative purple AI gradients.
- This is an internal employee production tool, not a chatbot or consumer inspiration gallery. Prioritize selection, input, upload, task status, preview, and output.
- The primary delivery form is a Windows Electron desktop application. Double-clicking the EXE must open a standalone application window rather than launching an external browser. Keep the React/Vite renderer reusable so a web deployment remains possible later without rebuilding the UI.
- Keep the primary tool order in the global navigation as text tools, image tools, then video tools. The first text tool is an AI copywriting assistant with a left-side task prompt, material upload, and model/options stack, plus a right-side multi-turn result workspace.
- Default the text assistant to the Alibaba Cloud Bailian OpenAI-compatible provider and model ID `qwen3.8-flash`. Provider URLs, Workspace ID, API Key, connection testing, and the default model belong in a dedicated Settings page; API keys must never be rendered after saving and must be encrypted in local storage.
- Persist local provider configuration and text conversation history in the desktop/local backend so the renderer remains reusable and does not expose secrets.
- Treat the first text tool as a developer-facing bare model playground rather than a copywriting workflow: send no hidden system prompt or appended writing instructions, expose raw compatible parameters, use SSE streaming, and persist messages plus request/response metrics in SQLite.
- Keep feature-workspace typography at the same perceptual scale as the global navigation; do not simulate density with sub-10px UI text. Compact model output for reading by collapsing empty lines between paragraphs while preserving the raw response in the database run record.
- The developer text playground has one visible, editable System Message before the fixed-role User Message. Its lightweight e-commerce AI sample is a starting value, never a hidden prompt. For models known to support `enable_thinking`, default to explicit `false`; unknown or unsupported models omit thinking fields. Other optional sampling and compatibility parameters remain absent until the user enters a value, because provider defaults vary by model.
- Global navigation group headers use transient hover feedback and a rotating chevron; expanding or collapsing a group must never leave a persistent gray fill. Lock the product shell to the viewport and keep any necessary scrolling inside the functional workspace so the sidebar never reveals an empty area below it.
- Keep only one text-playground quick-fill prompt in the right conversation empty state, not below User Message. Clicking it switches to Basic and fills the fixed user-message text without submitting. Settings typography must match the perceptual scale of the global navigation and the developer text workspace.
- Keep the developer text workspace concise: omit decorative labels such as “MODEL PLAYGROUND” and capability slogans when the surrounding controls already communicate them. Card descriptions should explain what the employee enters there, while technical request-shape details remain in parameter references and the persisted model-run data. Parameter names and their short compatibility hints must stay on one line at supported desktop widths.
- Keep the text result workspace as one complete, uncluttered conversation view. Do not show separate Chat, Request JSON, or Response/Metrics tabs in its header; request, response, reasoning, usage, latency, and stream metadata continue to be persisted in SQLite for local diagnostics.
- Replace the text playground's raw provider-wide model select with a compact image-tool-style popover. Curate a small available-model set from the synchronized catalog, group it into Recommended, Multimodal, Strong Capability, and High Value, and label each choice by its practical strength. Do not render the provider's hundreds of legacy, dated, media-only, or redundant model IDs in the normal selection menu.
- Conversation deletion must be an explicit, confirmed action and cascade from `conversations` to associated `messages` and `model_runs` in SQLite.
- Render assistant replies as safe GitHub-flavored Markdown, including headings, emphasis, lists, links, code blocks, task lists, and horizontally scrollable tables. Keep user messages plain and preserve the untouched model response in SQLite.
- The first image tool is a developer-facing image-model playground that mirrors the text playground's density and type scale. Keep the prompt, 1–3 reference-image upload, common Qwen-Image parameters, and call action on the left; keep real image outputs plus Request JSON and Response/Metrics inspection on the right. Expose provider-specific or OpenAI Images compatibility fields under the advanced section, omit blank optional fields, and persist successful run metadata in SQLite.
- Reuse the saved provider API Key for image calls, but do not send Qwen-Image models through the text `compatible-mode/v1` endpoint. Derive the workspace-native multimodal image endpoint for Bailian; use OpenAI `/images/generations` or `/images/edits` only when the selected provider/protocol supports them.
- The first video tool is a developer-facing Wan 3.0 All-in-One playground with the same perceptual type scale and result-header pattern as the text and image tools. Expose text, first-frame, first/last-frame, multimodal reference, video edit, video extend, and content-file modes; keep common public parameters visible and provider extensions under advanced compatibility. Send images as supported Base64 data, upload local video/audio/document inputs to Bailian temporary storage, create real asynchronous tasks, poll at a restrained interval, show only real video results, and persist task/request/response metadata in SQLite.
- Structure the text playground input as a two-stage workflow—basic parameters and advanced parameters—using a separate stage switcher above sibling white cards. Basic parameters contain reference materials followed by the user message; model selection, the editable system message, and all debugging/compatibility controls belong to Advanced. Use readable Chinese for user-facing message labels. Card headers use only the primary functional title without explanatory subtitles. On desktop, lock both text-tool columns to the workspace height: the left stage switcher and submit card remain fixed while only the cards between them scroll, and the right shell/history/footer remain fixed while only message content scrolls. Keep the conversation-history label and its horizontal record rail on one compact row, and scroll only the message viewport when a saved conversation opens so the application shell never shifts. The Settings local-data section must report real SQLite location and record statistics from the local backend.
- Keep the image playground's Basic stage minimal: place only two compact side-by-side popover selectors for aspect ratio and understandable image-quality presets before reference images and the prompt, using the selected model's recommended default quality. Put `model`, manually editable `size`, `n`, negative prompt, seed, prompt extension, watermark, protocol, provider compatibility, and passthrough fields in Advanced; the Basic quality selector may display the exact resolved dimensions but must not duplicate raw `size` or `n` inputs. Make the right workspace a pure “历史生成作品” browser with no Request/Response tabs, New Call action, or Delete Record action. Preserve the Asset Library entry, support four-grid and list views for different history volumes, and keep full parameters, Request, Response, metrics, and storage metadata inside the per-asset detail dialog without a manual archive primary action. Successful image outputs should continue to create SQLite asset indexes and automatically attempt local original-file archival, while gracefully falling back to upstream URLs when archival fails.
- In the image playground, employees may paste a copied image directly into the 图像提示词 textarea; intercept image clipboard items, convert them to the same local reference-file tiles as click/drag uploads, and keep ordinary text paste unchanged. Enforce the existing 1–3 image and 10MB-per-file limits.
- In the image playground, `从素材库选择` opens a large responsive reference picker instead of an embedded list inside the narrow input column. Separate image materials and character references into searchable tabs with large fixed-size thumbnails, clear selected/loading states, and the existing three-reference limit; direct local upload and drag-and-drop remain visible in the reference card.
- Keep the image aspect-ratio and quality selectors as two self-contained framed choices: their field title, selected preset, and resolved size all belong inside the clickable box. Do not place separate descriptive labels above those boxes.
- On image submission, immediately prepend one making-state card per requested output to the history gallery. Show restrained stage-based progress (submit, parse, generate, archive) when the upstream API has no trustworthy percentage; never present the staged estimate as provider telemetry. Keep Four-grid preview cards and List thumbnails at fixed dimensions regardless of output ratio; fit the complete image inside with white letterboxing/pillarboxing instead of cropping or changing card height. Image size separators must normalize consistently across native and OpenAI-compatible protocols.
- Vertically center the image-history title and count as one header row. Opening an image asset must always show the complete original inside the detail media stage with centered contain fitting; different aspect ratios may create dark stage padding but must never be cropped.
- In image history, keep the completed badge in the upper-left with a completion icon and make the hover affordance a standalone direct-download icon; clicking the image itself still opens detail. Image detail uses the same real output as a blurred glass-like backdrop with the uncropped original centered above it, keeps a download action at the media stage's lower-right, elevates the full prompt into a copyable card, and does not show a manual local-archive primary action.
- Use a light-gray glass treatment for the image-detail media shell rather than a dark outer frame. Keep the right title simply as `图像生成详情`; omit storage/output badges and the `IMAGE ASSET` eyebrow. Replace the upstream-link action with a confirmed per-asset delete action that removes the asset index and local original, preserves the model-run audit record, and records a tombstone so startup synchronization does not recreate the deleted work.
- Keep the image-detail media pane completely label-free and place the only close control in the upper-right of the detail information pane, aligned with the `图像生成详情` title.
- In image detail, keep the complete image fitted and centered at rest, then magnify only the foreground original to 150% on fine-pointer hover. The zoom origin follows the mouse position inside the media stage, resets to center on exit, leaves the blurred glass backdrop stationary, and does not apply to video or touch-only viewing.
- For image-edit runs, direct reference upload remains the primary workflow and must not require a prior Asset Library step. After a successful call, automatically archive each uploaded reference image as run-owned local input media, store only lightweight reference metadata in SQLite, and show the reference thumbnails directly below the core prompt in image detail with an in-app full-image viewer. Older runs that predate input archival may show retained filenames but must clearly state that their original reference bytes are unavailable.
- Keep automated desktop validation non-GUI by default on macOS because launching the unpackaged Electron helper from the agent host can abort during AppKit application registration and surface a system crash dialog. Preserve real Electron GUI smoke coverage for Windows and allow an explicit macOS opt-in rather than launching it after every renderer update.
- Render the image playground model control as the same compact popover language used by the other preset selectors. Synchronize the provider catalog but show only stable model IDs in the normal menu, never dated regression snapshots; group the stable list into recommended/general and specialized/compatibility sections, while retaining a directly editable raw model ID. Default to `qwen-image-3.0` as the general cost-performance choice because it supports both generation and editing at the same 1K/2K output price; label `z-image-turbo` as the lowest-cost text-to-image-only option rather than making it the universal default.
- Default `qwen-image-3.0` to `自动 · 智能构图`, implementing the official behavior by omitting `size` so the model recommends the output ratio and resolution from the prompt. Manual ratio and quality choices remain available and resolve to the provider's official 2K sizes where applicable: 2048×2048, 2368×1728, 1728×2368, 2688×1536, and 1536×2688.
- Apply the same two-stage input structure to the video playground. Basic contains only a compact call-mode popover, its conditional reference-material inputs, the video prompt, and high-frequency output controls: plain-language aspect-ratio and quality popovers, a dedicated duration slider with a visible smart-duration state, and audio. Put the controlled model-version popover and editable raw model ID, region, prompt extension, watermark, seed, and provider compatibility fields in Advanced, with clear Chinese explanations for every technical parameter. The Basic smart/fixed duration control is the single duration editor; do not duplicate raw `duration` in Advanced. Keep the stage switcher and submit card fixed while only the cards between them scroll. The right side is an asset-first “Recent generations” gallery with real video outputs, task-status banners, replay/detail actions, and an Asset Library entry; do not show persistent Preview, Request JSON, or Response/Metrics tabs there.
- Default the video playground to the plain-language Standard Quality preset (720P). In Basic duration settings, keep Smart and Fixed as the compact header control, use one thicker full-width fixed-duration axis below it, mark every 5 seconds, and magnetically snap values within one second of those marks. Do not show a prose sentence repeating the selected fixed duration or the 30-second reference-video constraint beneath the axis; keep technical duration constraints in Advanced only.
- Keep the video call-mode card free of redundant field-level descriptions when the selected mode already explains itself, and do not show the keyboard-submit hint below the video prompt. Every reference-material mode uses the same direct drag-or-click upload language as the image playground and never exposes URL-paste fields or separate image/video/audio add-button rows. Multimodal reference uses one multi-file drop zone followed by removable material tiles; first/last-frame mode uses two distinct required upload tiles; edit, extend, and content-file modes each use one required upload tile. Do not show Base64, temporary-storage, or reference-type compatibility prose beneath these upload areas. Name the frequent output card “Common Output,” keep its ratio and quality choices as self-contained popovers without redundant field labels such as picture ratio or orientation, and keep duration as its own control.
- Clicking video generation must immediately prepend a full-size task card inside the existing video gallery instead of inserting a separate status banner or changing the result layout. Before the real video exists, keep the same card anatomy and show a restrained generating-poster placeholder with task status; replace that card in place with the real video asset when complete, and render submission or generation failures as a stable failed card.
- Keep every unfinished video task—including submitting, queued, generating, finalizing, failed, canceled, and unknown outcomes—ahead of completed video assets in Recent Generations. Within unfinished tasks and completed assets, order newest creation time first, and reconstruct the same order after navigating away and returning.
- Keep failed video gallery cards concise and centered: never expose raw upstream errors or signed media URLs on the card. Open a dedicated task-detail dialog for the complete error, copy action, task metadata, parameters, and upstream response. Completed videos autoplay muted when their detail dialog opens.
- Follow the official Wan 3.0 duration rules rather than model-name assumptions: both `wan3.0-video` and `wan3.0-video-prime` support 2–30 second output, while Prime only improves generation speed. Inspect local reference-video duration before upload; reference videos are limited to 1–15 seconds each and 15 seconds total. When valid reference video is present, cap fixed output at the greatest whole second for which input video duration plus output does not exceed 30 seconds, show the remaining portion of the full 30-second axis as disabled gray with a hover explanation, retain invalid files as red tiles, and block submission until they are replaced.
- Keep every video work-card preview square regardless of the output ratio. Fit completed video media inside the square without cropping, and use the same footer anatomy for failed and completed cards: a text “Create again” action followed by a square detail icon.
- Use the image-gallery `CircleCheck` completion mark and the same cobalt-blue completion badge treatment for both generated image and generated video cards.
- Keep in-progress image cards visible when employees switch tools and return by restoring the tab-scoped pending marker and reconciling it with persisted runs/assets. Video runs already persist in SQLite; restore every running card on mount and background-poll all running video tasks, not only the most recently selected task.
- Image generation submission must support multiple concurrent calls. Each click immediately creates its own pending gallery cards and releases the call button after request dispatch, so employees can change parameters and submit another generation without waiting for earlier results; completion or failure updates only the matching task.
- Keep video generating-state status and refresh icons explicitly sized with stable square bounds and centered rotation origins; the central generating poster mark must remain large enough to read at gallery-card scale.
- In video card footers, apply square sizing only through an explicit detail-icon class; text actions such as Refresh and Create again must retain enough width for both icon and label and must never inherit a generic last-child square rule.
- Do not add semantic material-purpose selectors or automatically inject material-role instructions into video prompts. The identity/motion/scene/style role concept may be reconsidered later, but implementation or prompt rewriting requires explicit user confirmation first.
- In video asset detail, constrain every portrait, landscape, square, or adaptive output to a padded media stage using its intrinsic aspect ratio; center the complete video on both axes and never stretch or crop it below the dialog viewport.
- 视频内容替换的记录详情同时展示原视频、替换素材和生成视频；历史输入优先使用本地归档，未归档素材显示明确占位状态。
- 视频内容替换的默认灵感使用独立的真实舞蹈换人案例，按“原视频、居中目标人物素材、替换效果”展示，不绑定任何历史记录。
- 已移除“人物动作模仿”功能及其 Animate Mix 模型入口，以及独立的“长视频仿创”前端功能。保留一键做同款仍在使用的共享制作记录与素材存储接口，升级不能删除历史数据。
- Use compact visual frame glyphs alongside labels in both image and video aspect-ratio selectors, including portrait, landscape, square, classic ratios, and adaptive matching, so employees can identify the output shape before reading its ratio text.
- Never convert uploaded video, audio, or document materials to Base64 in the renderer. Stream their binary bodies through the local backend and temporary storage path, preserve each material's semantic reference type separately from its MIME type, and keep a retryable failed upload tile in place instead of allowing an upload error to crash or blank the page.
- Put a `重新创作` action immediately above deletion in both image and video detail. It closes detail and restores the original prompt, model, common controls, advanced parameters, and every still-available reference input. Permanently archive new video-run input images, videos, audio, and documents locally; video/audio/document recreation must silently obtain a fresh provider temporary URL from that local copy. Show archived video-run inputs as typed thumbnails below the prompt, while legacy inputs whose bytes were never archived remain honest filename-only placeholders that require re-upload.
- Keep `视频模型调用` as the complete developer-facing API playground, and add `数字人口播` as a separate business-facing workflow under Video Tools. The digital-human input exposes only the required subject/person image and oral script; prompt organization, natural-action planning, storyboard generation, future video segmentation, model parameters, and composition remain internal orchestration. Employees must review the generated fixed-camera storyboard before video production can proceed. Present production history as a vertical record list, and open each record in a full workspace detail page rather than a popover or modal so the original task is never lost when users inspect progress.
- The digital-human workflow must run a multimodal intent-analysis step before storyboard generation. Infer the content domain, speaker role, audience, tone, explicit prop actions, gesture policy, prohibited actions, missing materials, estimated duration, and segment plan from the person image, script, optional motion reference, and visible output settings; never replace this with one universal talking-head prompt. Show employees a concise, editable performance-rule review before the first billable storyboard call. Label and version every lineage item explicitly: uploaded person image `A`, optional motion video `V`, script `T`, user output settings `U`, analyzed rules `S`, generated storyboard sheets `B`, speech audio segments `AU`, generated video segments `C`, and composed final video `D`.
- Business automation does not mean hiding every consequential output choice. The digital-human creation page must visibly expose a compact Common Output card for aspect ratio, video quality, voice source or uploaded speech audio, speaking pace, estimated duration, and estimated segment count. The selected ratio applies consistently to storyboard composition, generated video segments, and final output; it must not be hard-coded to 9:16 or silently changed only at export.
- Digital-human revision controls must identify the invalidated layer. Replacing the person invalidates downstream rules, storyboards, and videos; changing role, gesture, prop action, script, or ratio regenerates only the affected storyboard/video groups; a technically flawed face or hand retries the current storyboard group with the same approved rules. Keep prior storyboard versions for comparison. `确认分镜` must create an immutable generation manifest and real queued video work before advancing status, rather than only changing a front-end badge.
- Keep the digital-human creation input ordered as subject/person image, plain-text oral script, then a visible generation-parameter card immediately above the system-orchestration note. That card reuses the video playground's common-output language for resolution, aspect ratio, storyboard duration, and audio, with synchronized audio enabled by default. A production record is a real gated sequence: multimodal content analysis first, then editable rule confirmation, then ratio-aware four-panel storyboard generation and confirmation, and only then a real video task. In the rule review, show AI-derived person/content/purpose context while keeping three concise employee-adjustable presets—speaker role, motion frequency (low/medium/high), and performance style—before any storyboard call.
- In the digital-human generation-parameter card, reuse the video playground's exact shared aspect-ratio and quality popover structure so frame glyphs remain optically centered and both tools stay visually consistent. Storyboard duration uses one 2–30 second full-width slider with five-second markers and near-marker snapping; do not replace it with fixed 5/10/15-second buttons. Keep synchronized audio enabled by default.
- Preserve the digital-human orchestration boundary exactly: `A1 + T1` first produce user-reviewable `S1` performance rules; after approval, a second text-model call converts `S1 + T1` into a four-panel `B1_Action_Script`, and the image API receives `A1 + B1_Action_Script + system layout constraints` to create the pure-visual `B1` contact sheet. Only after B1 approval may a third text-model call translate `A1 description + S1 + B1_Action_Script + T1` into the final natural-language video prompt `P2`, which is passed directly with A1 and B1 to the video API. B1 must contain no readable text, captions, labels, numbering, or script copy. P2 treats storyboard poses as an open performance range rather than a rigid timeline: never prescribe second-by-second actions unless T1 explicitly requires a particular display or object interaction.
- Use the provided whale AI brand lockup as the only top-left brand asset. The global shell uses a cobalt-blue palette for primary actions, selected states, and key utility marks; near-black remains for typography and media/code surfaces, not primary action buttons.
- Character Library includes six focused standard-character directions (e-commerce female presenter, serious GEO/AI male presenter, warm female narrator, casual female narrator, formal brand business, and lifestyle/product demonstrator). Each direction is presented as a full-body light-gray studio reference concept rather than the retired sprite sheet, alongside user-owned characters. Creating a user character from text creates its pending library entry immediately, then asynchronously generates and archives a gray-background reference image; completion updates the same entry and failures remain retryable without blocking the library.
- Upload reference tiles must keep loading and error content visually centered inside a fixed card; long filenames are single-line ellipsized with the full value available on hover, while size/duration metadata retains its own non-shrinking space.
- Keep the top-level sidebar order as Home, Asset Library, Material Library, Character Library, divider, then Text, Image, and Video tool groups. Place the sidebar expand/collapse control inside the lower-right footer area so it stays visible and clickable in both expanded and compact states. Keep Settings visibly clear of the bottom footer: preserve deliberate space below it and a softly separated footer rule rather than letting the button sit directly against the divider or window edge.
- Keep the global sidebar navigation viewport at a stable height whether its tool groups are collapsed or expanded. Keep Home, Asset Library, Material Library, Character Library, and their lower divider in a fixed upper region; only the tool-and-settings region may scroll. Submenu expansion must not resize the navigation region, let browser scroll anchoring shift the visible menu position at the moment of expansion, or allow either sidebar divider to shrink below its visible one-pixel rule.
- In Character Library, the create flow must accept either a direct local reference upload or an image-model-generated reference after the employee fills the basic identity fields. Character type filters and editors use the same accessible popover selector with explicit options and a visible selected state.
- When no valid session exists at startup, show an identity-selection gate with preset circular identities and a simple add action that creates another static identity from a name. This declared identity is a convenience label for attribution and filtering, not secure authentication or proof of the person operating the device.
- Persist the selected identity with a server-managed Cookie session. In the global sidebar footer, show only the current user's avatar and name as the account entry; its menu may sign out but must not suggest switching to another device-bound identity or add team, department, or audit-summary decoration.
- Every backend audit event must retain an identity snapshot together with the server-issued device identifier, browser-instance identifier, source IP, User-Agent, timestamp, operation, and outcome. Generation audit events additionally retain the prompt, sanitized reference-material metadata, effective parameters, and whether a billable API call occurred, without calculating cost yet.
- Keep every visited tool workspace mounted for the lifetime of the authenticated workspace so switching sidebar pages does not discard unsent text, selected parameters, uploaded files, or in-progress UI state. Persist the last active tool and text-workspace draft in user-ID-scoped `sessionStorage`. Drafts and current workspace state remain private to the authenticated user; members must reject cross-user conversation reads, writes, deletes, and continuation. Administrators may view persisted conversations across users, but must start their own conversation to continue a model call. Assets, materials, characters, and image/video generation records are team-readable and downloadable by every authenticated employee; modifying, archiving, refreshing, or deleting another employee's records remains restricted to the owner or an administrator.
- Treat audit data as append-oriented and privacy-sensitive. Redact secrets and large payloads: never record API keys, Cookie or Authorization values, Base64 data, or raw reference-image bytes; reference media is represented only by safe metadata and archival references.
- Attribute new runs and assets with `owner_user_id` so the Asset Library can support per-user filtering while preserving the immutable audit trail when a visible asset is deleted.
- Place a Data Tools group after the Text, Image, and Video tool groups in the global navigation. Its first implemented section is Data Collection, which opens directly into a single-page fixed-link video resolver rather than a search or keyword workflow. Keep one URL input with no manual platform selector or content-keyword field; parse the URL to identify the platform, link type, and content ID. Require a valid platform login session before visiting or rendering the source page; when the session is missing, expired, or blocked by a login wall, stop extraction and show a focused error dialog that opens a visible platform login window. Resume parsing only after the user completes login. When the authenticated page exposes a verified playable media stream for the exact requested content ID, archive and offer that real stream even if the page's native download control is disabled; retain the native permission flag as metadata, prefer playback addresses in that case, and never fabricate media or bypass login, verification, encryption, or DRM. Do not add an intermediate collection-task detail route for this version.
- Keep only two Data Tools workflows visible as direct left-sidebar entries: 数据采集 and 爆款视频拆解. 知识沉淀 has been removed from the product navigation and renderer; a stale saved `knowledge` mode must fall back to 数据采集. Preserve existing backend records for audit and recovery rather than destructively deleting historical data.
- In 数据采集, replace the old pre-login notice with an explicit 智能模式 / 传统模式 switch and a visible platform-login status probe. Both modes share the same owner-scoped persistent platform profile: 智能模式 uses the headless CDP browser's verified detail/network responses, while 传统模式 uses rendered-page/DOM extraction as a fallback. Let the employee clear only their current platform login profile and immediately restart QR login when the session is abnormal; never clear saved collection records or archived media. Normalize every identifiable Douyin entry URL to `https://www.douyin.com/video/{contentId}` before navigation, and never attempt to bypass CAPTCHA, platform risk controls, or DRM.
- 数据采集的右侧解析记录使用紧凑单行横向轨道：标题与数量在同一行，记录标题单行截断，作者、归属和时间作为次级信息，不得挤占视频预览区。解析模式说明在桌面宽度保持一行，小屏才换行。平台未提供可验证播放量时显示“暂不可用”，不把缺失值渲染为 `0`。详情卡和爆款要点卡必须保持“栏目标题 > 卡片小标题 > 正文 > 元数据”的字号、字重与颜色层级，正文不得与小标题等大等重。
- Keep the Data Collection resolver headerless: do not repeat the page title, descriptive copy, or usage-guide action above it. Its link-resolution workspace starts at the top of the main content area, while the other Data Tools workspaces retain their own page headers.
- For video-breakdown history and knowledge migration, keep the local free-first path independent from model calls. Persist writes sequentially with no tight automatic retry; on a 429, stop background migration, retain the local snapshot in the view, and show a clear manual-retry/free-mode message so rate limiting cannot erase history or consume model quota.
- Persist data-collection resolutions as owner-isolated records, deduplicated by platform and content ID and ordered by the latest resolution. Keep a compact selectable record rail above the existing single-page video detail so switching tools never loses an earlier result. Capture the available title, description, author profile, publish time, play/like/comment/collect/share counts, and original dimensions. Archive the highest-resolution trusted muxed MP4 for direct download, while using the highest compatible H.264 asset for inline Windows/Electron preview when the highest download is H.265; label preview and download quality separately and never persist signed upstream media URLs.
- Accept a verified numeric `modal_id` from any first-party Douyin page as the currently selected work, regardless of whether the background pathname is a feed, search page, profile, or a different `/video/{id}`. Resolve `modal_id` before interpreting IDs embedded in the pathname, normalize it to `/video/{modal_id}`, and retain the original entry context. Reject the link only when query parameters `modal_id` and `vid` disagree; a stale or unrelated ID in the background pathname must not override the modal work.
- Recognize a bare Douyin `/user/self?showTab=like` URL as a likes-list entry and normalize it to that stable list URL, but never invent or infer a single video ID from a multi-item page. Keep extraction disabled until the employee opens a concrete work whose URL includes a verified `modal_id`.
- Accept Xiaohongshu `/explore/{noteId}` links, `/discovery/item/{noteId}` web-share links, and full copied share text containing exactly one supported HTTPS URL. Normalize all of them to the stable path-only `/explore/{noteId}` URL before display or persistence, removing `xsec_token`, `xsec_source`, `source`, `xhsshare`, and other query tracking data. Use the extracted original URL only transiently inside the isolated backend browser when it is required to load that exact note. Support backend-managed Xiaohongshu QR login, extract verified video-note metadata and trusted `xhscdn.com`/`xhscdn.net` playback streams, archive the highest complete compatible video, and keep platform Cookies and signed media URLs out of React, logs, audit details, and saved collection records.
- A Xiaohongshu account-login QR must come from an explicit login dialog/container and must never reuse a note-detail, 404-page, share, or “open in app” QR. Treat an active account as verified only when both session and identity-token evidence are present and the page exposes the signed-in user's own profile; after a backend restart, reuse that verified isolated profile without asking the employee to scan again. If a requested note eventually redirects to `/login` or renders a delayed login wall, classify it as an expired session, open the dedicated account-login URL, and automatically retry the exact pending source after confirmation instead of reporting missing metadata.
- Distinguish a Xiaohongshu login wall from a true unavailable-note page. `/login` triggers reauthentication; `/404` with “当前笔记暂时无法浏览” reports an expired share token, deleted/private work, or platform access restriction and must not show a login or metadata-not-found error.
- Make Data Collection usable from the web renderer through a backend-managed, per-user platform browser session. Clicking Parse always attempts extraction first; only a verified missing/expired session, login wall, or platform challenge may open the login dialog. For Douyin, present a QR login inside the web dialog, poll for confirmation, and automatically resume the exact pending URL. Keep raw platform cookies entirely in the isolated backend browser profile—never return them to React, localStorage, logs, or audit records. Preserve the Electron session adapter as a compatible desktop path; static hosting without a trusted browser-capable backend must fail clearly rather than simulate login or extraction.
- Data Collection and application auth bootstrap must expose bounded waiting states: link parsing stops after 30 seconds, platform login checks after 12–15 seconds, page resolution after 90 seconds, and the initial shell session check after 12 seconds. On timeout, show a recoverable error instead of leaving “核对/正在解析” spinning indefinitely; never auto-submit a second platform request behind a timed-out one.
- Bind each server-issued device identifier to exactly one active identity. Keep all identities visible for roster and layout context, but only the identity bound to the current device may be selected; render every other identity disabled. A device with no binding may only create a new identity, and creating it immediately binds that device. Validate the binding on the backend for login and every resumed session so copying a session Cookie to another device does not bypass the rule.
- Never infer a permanent device binding from legacy, expired, or revoked sessions. Existing bindings require explicit provisioning. On a fresh deployment, remote devices may create only member identities; when no bound administrator exists, only a request originating from the deployment machine's loopback address may bootstrap the first administrator. Ignore client-supplied role fields.
- Keep the identity gate operational and concise: omit internal-workbench slogans and long identity-disclaimer copy, show only the essential selection or creation action plus a short app-generated device identifier. Large identity rosters scroll inside a bounded list rather than growing the login card beyond the viewport.
- Remove global notification controls and duplicate task-record navigation until they provide real distinct value. Keep one contextual usage-guide action on supported tool pages, with separate instructions for text generation, image generation, video generation, data collection, and video recreation rather than a generic shared guide.
- Present image and video aspect ratios with one shared lightweight vector-frame language: the visible frame must communicate landscape, portrait, square, and classic proportions before the employee reads the label. Use compact ratio-card grids with restrained cobalt selection states rather than heavy gray placeholder blocks. Name reference-driven sizing `自适应画幅` with the supporting phrase `跟随参考素材`; do not use the old `自动匹配素材` wording or stacked CSS-box illustration.
- Vertically center every aspect-ratio glyph within both its trigger and menu card; landscape glyphs such as 16:9 and 4:3 sit slightly lower optically instead of touching the top edge. For Bailian-native Qwen Image 3.0 and 3.0 Pro, expose an `自动 · 智能构图` ratio choice that implements the official behavior by omitting `size` from the request, never by sending a fabricated native `size: auto` value.
- Treat Asset Library, Material Library, and Character Library as three distinct domain layers. Asset Library indexes generated image and video outputs with type, time, and keyword filtering; Material Library owns reusable uploaded or collected image/video files; Character Library owns system and user-created character profiles. Collecting an asset must create an independent local material copy so later asset deletion or upstream URL expiry cannot break it.
- Keep both image-history cards and image-generation detail media stages equipped with adjacent direct-download and `添加到素材库` actions. Collecting is idempotent and never deletes, moves, or otherwise mutates the source generation asset.
- Material and character records use their own previews and detail experiences rather than reusing generation detail. Material detail supports editable title, description, and tags plus download and confirmed deletion; Character Library combines read-only built-in characters with filterable user-owned characters that can be uploaded, edited, and deleted.
- Make completed images in the image history directly draggable into the left reference-image drop zone. Treat the drop as a copy into the current 1–3 reference-image set, keep the source asset unchanged, reject duplicate asset references, and retain the same file-size and count limits as ordinary uploads.
- Add `图像提示词拆解` as an independent page under Image Tools. It must support ordinary images and unusually tall e-commerce detail images: read intrinsic dimensions locally, keep a scrollable full-height preview, analyze a whole-page overview plus ordered overlapping pixel slices, merge and deduplicate section text and selling points, and produce a reusable generation prompt. Clearly separate local file facts from visual-model inference, and never present model, Seed, sampler, or other pixel-inferable guesses as original parameters.
- In Image Decomposition, render the left input as independent cards directly on the workspace background instead of nesting them inside one outer white panel. After upload, show the source as a large square media stage inside the left `分析图片` card, fit the complete image in front, and fill unused space with a restrained iridescent liquid-glass treatment derived from the same image. Keep the right `拆解结果` workspace report-only with no duplicate source preview.
- In Image Generation, name the basic ratio/quality card `生成参数` and reuse the compact video parameter-card anatomy: equal two-column 64px controls, fixed ratio/quality icon columns, clear primary and secondary values, and the shared preset-menu treatment. Preserve image-specific intelligent composition and resolved-size behavior; do not add video duration or audio controls.
- In Image Generation advanced settings, do not expose the manual model-ID input, final-size transmission notice, seed field, or the entire compatibility/protocol/extra-parameters card. Keep the curated model selector, size/count controls, negative prompt, prompt expansion, and watermark controls; retain backend compatibility for historical records without surfacing these administrator-only fields.
- Keep the Image Decomposition waiting-result icon on a neutral white/silver surface with only the foreground glyph in cobalt; avoid blue-on-blue empty-state icon treatments. Loading may retain the pale-blue active treatment.
- Image Decomposition reuses the Video Prompt Decomposition result-header pattern: the right heading card aligns with the left intro card, followed by a fixed-width `历史生成记录` control and a confirmed `删除记录` action. Persist each completed owner-scoped result and its local source preview in SQLite/local media storage; history review never recalls the model, and the empty state directs employees to upload a picture or open saved history.
- This rule applies to every Codex conversation, task, agent, and worktree developing this repository, including parallel sessions: after completing and proportionately verifying one feature, automatically create a focused Git commit before starting another feature or handing off. Keep unrelated or unfinished work out of that commit, never wait to bundle several finished features into one broad checkpoint, and do not require the user to remind each conversation separately.
- Failed video task details and digital-human full record pages expose explicit, confirmed deletion. Deleting a failed video run removes that run and its archived inputs; deleting a digital-human record removes only the workflow record and its archived person image. Preserve linked model runs, generated assets, and append-only audit history unless the employee separately deletes those outputs.
- Add `音频转文字` as an independent tool directly below `文本模型调用` under Text Tools. It uses the same fixed two-stage shell: Basic contains transcription mode and direct audio/video upload, Advanced visibly contains only the active provider's grouped ASR model catalog while provider-specific defaults remain internal, and the right workspace contains persisted transcript results and horizontal run history.
- Treat every model capability as a shared tool contract plus a provider adapter. Common UI owns stable concepts such as source media, history, status, result, and local persistence; each provider template owns endpoint selection, model groups, accepted media, parameter schema, request-field mapping, defaults, and unsupported-field omission. Adding or switching providers must not overwrite reusable settings, archived inputs, or historical runs.
- For Bailian audio transcription, group the curated Qwen catalog by Recommended, File Transcription, Realtime Streaming, and Compatibility rather than exposing one unbounded model list. Only forward fields explicitly declared by the active provider template. Realtime ASR models use a separate session protocol and must never be submitted to the normal file-transcription endpoint; keep that category visible but clearly unavailable for file submission until its dedicated realtime adapter is implemented.
- Follow the official Bailian Qwen-ASR transport instead of assuming the generic OpenAI audio endpoint: `qwen3-asr-flash` uses the workspace `/compatible-mode/v1/chat/completions` endpoint with `input_audio` and `asr_options`, while Filetrans models use asynchronous submit/poll APIs and realtime/streaming models use session protocols. The generic provider adapter may use `/audio/transcriptions`, but Bailian must never inherit that endpoint or its unrelated `response_format`/`temperature` fields.
- Keep audio-model selection operationally linked to the provider's real limits and transport: Bailian short-file models allow 10MB / 5 minutes, Filetrans models allow 2GB / 12 hours and use temporary upload plus asynchronous polling, and realtime models switch the basic input to a proxied microphone session without exposing the API key. Preserve uploaded or recorded source media locally and show its audio/video player above the transcript in each owned result; the page shell stays fixed while only the result body scrolls.
- In the text playground, detect complete JSON object or array replies (including a single enclosing `json` Markdown fence) and render them as one formatted JSON code panel while preserving the untouched model response in SQLite. Conversation-history cards and the result footer show only the selected model ID, never an `n messages` count; the horizontal history rail must stay clipped to its own row and never overlap the message viewport.
- The text playground's visible default system message identifies 鲸鱼AI as a professional GEO (生成式引擎优化) enterprise assistant, and its single quick-fill prompt asks for a one-sentence introduction to the 鲸鱼AI GEO brand. These are editable starting values, never hidden prompt additions. The brand spelling is 鲸鱼AI, not 金鱼 AI; apply this correction locally without changing Docker deployments.
- Credits use a server-controlled, append-only ledger with micro-unit precision: 1 point equals 1 CNY and model calls are charged before upstream requests. The normal Settings page exposes only the current user's balance, activation-code redemption, ledger, and pricing rules. Activation-code generation and historical code management exist only in the administrator center; its global credit view aggregates every account's balance and usage from the ledger without rewriting historical entries or exposing stored code hashes.
- 视频内容替换必须同时提供原视频与替换素材上传，使用真实全模态参考任务；上传失败、参考视频时长校验失败和模型调用失败都要留在当前页面呈现，并支持修正素材后重试。
- 视频内容替换的每次调用必须进入独立的持久化历史记录；离开并重新进入工具后恢复记录列表与最近任务状态，生成中的任务继续轮询，完成结果可直接播放，历史卡片不暴露原始错误或签名 URL。
- 视频内容替换每次打开时只恢复历史列表，不自动选择任何记录；员工直接上传并提交就自动创建新记录，不提供多余的“新开记录”按钮。选择任一历史记录后可删除该记录，删除操作旁保留“灵感”入口，以真实完成任务的原视频、目标素材和输出视频展示替换效果。
- 视频内容替换的记录栏使用标题、数量与横向记录卡同一行，不显示“选择记录后查看详情或删除”提示；灵感页使用独立的默认示例卡，不绑定某一条历史记录，也不提供“查看记录”按钮。
- 视频内容替换采用“固定模板 + AI 意图整理”策略：用户可填写本次替换要求，文本模型仅整理替换对象、场景来源、保持项、修改项和禁止项；员工审核后由固定模板拼装最终视频提示词。未完成 AI 整理时仍可使用模板提交，避免 AI 自由改写导致素材职责漂移。
- 视频内容替换的常用输出默认使用“跟随原视频（自适应）”，同时提供 9:16、16:9、4:3、3:4、1:1 和 21:9 固定比例；上传后读取并显示原视频像素尺寸，固定比例由员工明确选择后才改变画幅。
- 爆款视频拆解结果保留五个主要板块：最上方固定显示浅蓝半透明底、蓝色边框的“最小内核”，随后依次为完整脚本 / 文案、强成立爆款要点总览、内核成立方式、剧情结构解析。五个大栏目标题均使用与“完整脚本 / 文案”一致的蓝色功能图标；“最小内核”标题不得使用小号标签字。不显示卖点与镜头占比，也不在板块右上角显示“待人工校准”、“本地推断”等判断标签。
- The canonical product brand is `鲸鱼 AI` in Chinese and `Jingyu AI` where an English filename or console label is required. Never expose `影研`, `Yingyan`, or `yingyan` as a user-facing product name. Preserve legacy `YINGYAN_*` environment variables, `yingyan.db`, Cookie names, storage keys, app ID, media scheme, repository path, and existing desktop user-data folder only as backward-compatible technical identifiers so upgrades keep existing data and sessions.
- `一键做同款` uses a headerless two-column workspace matching `提示词拆解`, without a page-level title, description, guide, or dedicated history sidebar. Keep history in a compact result-header menu. Its three steps are: (1) upload a real 2–30 second video and preview it in place of the upload box; only the explicit recognition button starts the shared real-cut detection, representative frames for every detected shot, timestamped ASR, batched visual analysis, and semantic-section prompt pipeline; (2) optionally replace `内容 / 产品` with an image and/or description, and independently replace `视频文案` with a new topic/product name or an editable prefilled original transcript; (3) review/edit the resulting prompt, choose real model, aspect ratio, quality, duration and audio controls, then explicitly submit a real video task. Unchanged content skips another model call; changed content uses one scoped revision call that preserves the original time axis and all unselected content. Do not restore the old fixed-five-frame recognition path or random person/scene selectors. Archive sources, all recognition evidence, chosen materials, revisions, submitted prompts and task IDs; retain old records and results without presenting their old analysis as the new pipeline. Recognition analyzes all detected shots, while video generation respects the provider's ten-image limit with the replacement product first and selected original scene evidence after it.
- `一键做同款` always uses a no-subtitle prompt contract across recognition, targeted revisions, reused drafts, copy actions, manual prompt review and the final server-side submission boundary. Remove positive subtitle/overlay directions; preserve spoken copy as audio only and explicitly exclude burned-in subtitles, promotional text layers and watermarks from every image reference. Keep original OCR evidence and historical submitted prompts truthful rather than rewriting audit history. Do not equate watermark=false with subtitle removal or invent an unsupported subtitle API flag. Keep this policy scoped to this business workflow, preserve actual product printing/branding, and never claim prompt constraints guarantee subtitle-free pixels when reference images still contain burned-in text.
- Keep the `爆款视频拆解` workspace flush to the functional area without a page-level title. Its left column starts with a separate compact white function card matching the video-content-replacement visual language: cobalt icon tile, `爆款视频拆解` title, one-line purpose text, and restrained `AI 深度解析` badge. In its left input, a selected video replaces the upload drop zone with the native-ratio player, followed by one explicit `重新上传` action; do not impose a product-level duration limit. Upload reads only basic media metadata and must not scan, split, extract frames, create a breakdown record, or call a model until the employee explicitly clicks `AI 深度解析`. Keep the analysis action as one standalone button without an outer action card.
- In `爆款视频拆解`, name the right workspace `解析结果` and keep the confirmed per-record delete action. Put `拆解记录` in a compact menu immediately beside that delete action instead of reserving a separate horizontal history rail. The complete-script card is a primary reading surface, so its title, transcript, timecodes, line height, and border hierarchy must remain visibly stronger and larger than compact metadata. Do not show a `保存整片方法` action. Members may delete only their own records; administrators may explicitly delete any breakdown record. Remove local cached source only for the current owner's deletion and preserve server media/run archives.
- Do not show the `界面模块与应用方式` report in `爆款视频拆解`. Its final cards are semantic content sections, never fixed five-second, fixed-count, or one-card-per-sentence slices: first obtain sentence-level ASR timestamps, let one text-model response group consecutive sentences by content purpose, map every section back to the first and last real ASR timestamps, and then choose a representative frame inside that interval. Visual cut detection is supporting evidence only and must not determine section boundaries. Clicking a section image seeks the source video to that section's start.
- Keep `爆款视频拆解` focused on automatic analysis output: do not show per-section manual tags, evidence editors, replication-review selectors, approval/reconsider/rejection actions, copy-fragment actions, or any knowledge-deposition/review handoff. Its colored content timeline is interactive; selecting a block seeks the source video to that section's real ASR-derived start time and starts playback.
- A `爆款视频拆解` history record must recover its original video across reloads and browser surfaces. Read the current owner-scoped IndexedDB key first, migrate legacy unscoped or `unbound` cache entries forward, and fall back to the owner-scoped archived media attached to its ASR run. Never claim the video is restored while only the text record is available; show an explicit re-upload state when no recoverable source bytes exist.
- Merge the `爆款视频拆解` narrative overview, colored timeline, and section frame/copy list into one read-only `剧情结构解析` card. Place concise section titles and real time ranges in the timeline above the frame/copy rows; never show editable title, summary, or purpose fields there. Selecting a timeline block must seek and play the source video, scroll its matching frame/copy row into view, and briefly highlight that row. Use the `完整脚本 / 文案` title and body scale for the three following report modules, reserving smaller type only for metadata and badges.
- Place `视频提示词拆解` in the `视频工具` sidebar group directly below `一键做同款`, and do not keep a separate `功能测试` group. It is a real video-to-prompt workflow, not a static demo: upload and preview the video on the left, detect real shot boundaries from adjacent-frame changes, extract at least one representative image per detected shot, run timestamped ASR in parallel, recognize people, products, scenes, actions, composition, lighting, subtitles, prices, and CTA text from grounded visual evidence, then merge adjacent shots into 3–5 large semantic sections and produce editable/copyable `仿制提示词` on the right. This workspace starts directly with its two-column functional surface and has no page-level title, description, `使用指南` action, or guide dialog. Never show the product name `即梦` in this workspace. The complete prompt uses a fixed timeline template: every section states its rounded start/end seconds with at most one decimal place, source aspect ratio rather than pixel dimensions, source-matched picture actions, and original spoken copy. Every `画面与动作` line and returned section prompt must use pure Chinese, translating camera, composition, lighting, and style terminology into standard Chinese and removing residual English. Never evenly split the video, evenly distribute an ASR transcript without sentence timecodes, rewrite the spoken copy, or invent unclear evidence. Keep OCR and other source text visible only as evidence; strip positive text-generation directions from section prompts and state the no-subtitle/readable-text contract once globally instead of repeating it in every segment. Keep a collapsible per-shot evidence view, explicit evidence warnings, and a cost breakdown based on ASR plus batched visual calls and final synthesis.
- Persist `爆款视频拆解` representative frames separately from the JSON record. Restore them from the owner-scoped browser media cache after restart, and automatically recapture any missing frame from the archived source video without another billable model call. In `剧情结构解析`, every left evidence preview uses the same fixed column width while its height stretches to match that individual content card; do not force every preview into the same square or fixed aspect ratio.
- In Data Collection video detail, keep a confirmed `删除记录` action immediately beside `下载视频`. Deletion is owner-scoped, selects the nearest remaining record, restores the empty state when none remain, and removes only locally archived media no longer referenced by another saved collection record.
- Data Collection deletion confirmation must use the product's own responsive dialog rather than the browser or operating system's native `confirm`. Keep keyboard focus contained, allow Escape/backdrop cancellation while idle, show the target record, and lock actions with visible progress during deletion.
- Data Collection accepts full platform share copy as well as bare URLs. For Douyin app shares, extract the single `https://v.douyin.com/...` URL, follow only allowlisted HTTPS redirects, accept the official `iesdouyin.com/share/video/<numeric-id>` intermediary, and normalize it to `https://www.douyin.com/video/<numeric-id>` before login or collection. Never broaden this redirect handling to arbitrary hosts or non-video paths.
