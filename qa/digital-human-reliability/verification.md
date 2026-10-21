# 数字人口播局部可靠性验收

日期：2026-10-20。所有新增测试使用临时数据库或内存 mock，无真实模型调用、正式数据读写或扣费。前端仍是实际 DigitalHumanWorkspace，不是重写的示意页。

## 自动回归

以下命令 61/61 通过（包括嵌套测试）：

```sh
node --test tests/digital-human-reliability-api.test.mjs tests/digital-human-reliability-client.test.mjs tests/digital-human-ui.test.mjs tests/digital-human-smart-duration.test.mjs tests/digital-human-pricing.test.mjs tests/remake-retry-api.test.mjs tests/shared-history-store.test.mjs tests/remake-saved-process.test.mjs tests/asset-download.test.mjs tests/remake-video-playback.test.mjs
```

覆盖：跨账号并发只一次调用/扣费、同提交复用、网络/非法响应未知状态、明确失败重试、保存队列最新修订、刷新恢复绑定、旧分镜迟到、删除保护、本地文件读取、桌面鉴权 Blob 释放、智能时长、原定价和相邻同款行为。临时回环监听需要执行环境允许本地端口；首次沙箱 EPERM 不是业务测试失败，允许监听后全数通过。

`npm run build` 通过；现有大 JS chunk 提示保留，不在本次扩大为构建架构改造。另跑旧 `video-inputs.test.mjs` 因既有测试积分不足而返回 402，未改无关测试或产品费率。

## 实际页面操作

隔离入口由 `node qa/digital-human-reliability/fixture.mjs` 提供，默认 127.0.0.1:5193；所有 `/api` 均拦截为内存测试实现。

1. 新建模拟口播，故意让解析结果的 PUT 失败：结果仍展示，主按钮变“重试保存”，不显示预计生成积分。点击重试后恢复“确认规则，生成分镜”；模拟模型调用仍为 1，视频提交仍为 0。
2. 查看 UNKNOWN 任务并点击查询：仍是状态待确认，不出现重新生成按钮。模拟分镜提交返回受控 409 后保持第三步，查询/切换功能没有增加模型或视频提交计数。
3. 已完成历史含失效上游链接与有效本地路径：video.currentSrc 为 `/api/qa/completed.mp4`，readyState=4，无 media error；1→2→3 回看后可按空格播放，实测 paused=false、currentTime=8.346 秒。视频内容为随包隔离样本，不是新生成的口播。
4. 补齐正式样式作用域和 CSS 后新开最终预览，规则保存失败、保存重试、本地视频和三步回看均验证；最终计数停在 2 次模拟文本调用、1 次模拟视频提交，真实调用/扣费始终为 0。

截图：

- `save-failed.png`：完整结果与明确的保存失败/重试说明。
- `local-playback.png`：最终组件使用本地地址播放样本视频。

## Web Interface Guidelines 审查

- src/DigitalHumanWorkspace.jsx：通过。语义按钮、inline 保存反馈、polite 状态播报、未保存关闭保护；不新增快捷生成。实际页面验证真实结果仍可读。
- src/DigitalHumanMedia.jsx：通过。图片 alt/尺寸保留，原生视频控制与口播描述保留，媒体失败有重读入口，历史按钮内不嵌套重试按钮；不新增动画或第二路视频。
- src/digital-human.css：通过。提示正文自然换行、固定行高、窄处自动换行、focus-visible 沿用共享规则；修复提示与下一张卡片的间距，并为视频加载/错误占位保留原尺寸。
- src/App.jsx：仅两处成功判定加入 archivedVideoUrl，不修改布局、模型或任务流程。

## 交付限制

本轮是源码修复与隔离验收，不是已安装 Mac 应用升级。没有重启原有 5174/8234 服务，没有重打安装包。上游没有返回任务编号的未知提交仍需人工核对，不能承诺自动推断其真实结果或绝对无故障。
