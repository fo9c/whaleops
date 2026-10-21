import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Check, CheckCircle2, ChevronDown, ChevronRight,
  CircleAlert, Clock3, FileText, Image as ImageIcon, LoaderCircle,
  History, Mic2, Monitor, RefreshCw, Settings2, SlidersHorizontal, Sparkles, UploadCloud,
  SquarePen, Trash2, UserRound, Video, X, Zap,
} from "lucide-react";
import { AspectRatioGlyph } from "./AspectRatioGlyph.jsx";
import { apiRequest, apiUrl, createClientId, fetchAuthenticatedMedia, getProvider } from "./api.js";
import { CreditCostGroup } from "./credit-preview.jsx";
import "./digital-human.css";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import { PromptEditor } from "./PromptEditor.jsx";
import { DigitalHumanVideo as GlassVideo, DigitalHumanImage } from "./DigitalHumanMedia.jsx";
import { RecordFilterSelect } from "./RecordSource.jsx";
import { VideoAudioSetting } from "./VideoAudioSetting.jsx";
import { TASK_MODELS } from "../shared/task-model-routing.mjs";
import { digitalHumanPrice } from "../shared/digital-human-pricing.mjs";
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";
import { requireNavigableRecord, useRecordNavigation } from "./useRecordNavigation.js";
import { createRecordSaveQueue, RecordSaveError, digitalHumanVideoPatch, hasUnresolvedVideo } from "./digital-human-persistence.mjs";
import { videoTaskFeedback } from "./video-task-feedback.mjs";

function DigitalHumanEstimate({ settings }) {
  const points = settings.smartDuration
    ? `${digitalHumanPrice(2, settings.resolution)}–${digitalHumanPrice(30, settings.resolution)}`
    : digitalHumanPrice(settings.storyboardDuration, settings.resolution);
  return <span title={settings.smartDuration ? "智能时长按最终成片时长结算" : "包含10积分基础费及视频生成费用"}>预计消耗 {points} 积分</span>;
}

const WORKSPACE_STORAGE_KEY = "whale-ai.digital-human-workspace.v2";
const PENDING_SAVES_KEY = `${WORKSPACE_STORAGE_KEY}.pending-saves`;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const DURATION_ADJUST_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
const STAGES = [
  ["确认规则", "演绎规则"],
  ["审核分镜", "动作分镜"],
  ["生成视频", "口播视频"],
];
const STATUS_META = {
  analyzing: ["内容整理中", "running"],
  "rules-review": ["规则待确认", "review"],
  storyboarding: ["分镜生成中", "running"],
  "storyboard-review": ["分镜待审核", "review"],
  "video-generating": ["视频生成中", "running"],
  completed: ["已完成", "completed"],
  failed: ["未完成", "failed"],
};
const RATIO_OPTIONS = [
  { id: "9:16", label: "竖屏短视频", hint: "手机全屏", size: "1536*2688" },
  { id: "16:9", label: "横屏视频", hint: "桌面与大屏", size: "2688*1536" },
  { id: "1:1", label: "方形画面", hint: "通用信息流", size: "2048*2048" },
  { id: "4:3", label: "经典横屏", hint: "产品与课程", size: "2368*1728" },
  { id: "3:4", label: "经典竖屏", hint: "人物与商品", size: "1728*2368" },
];
const RESOLUTION_OPTIONS = [
  { id: "720P", label: "标准画质", hint: "720P · 生成更快" },
  { id: "1080P", label: "高清输出", hint: "1080P · 优先保留细节" },
];
const ROLE_OPTIONS = ["专业讲解者", "企业负责人", "产品推荐官", "工厂技术人员", "生活分享者"];
const FREQUENCY_OPTIONS = ["低", "中", "高"];
const STYLE_OPTIONS = ["亲近平和", "专业克制", "沉稳可信", "热情有力", "轻松自然"];
const DEFAULT_SETTINGS = { ratio: "9:16", resolution: "720P", storyboardDuration: 10, smartDuration: false, audio: true };
const DEFAULT_RULES = {
  speakerRole: "专业讲解者", motionFrequency: "低", performanceStyle: "亲近平和",
  contentType: "知识介绍", purpose: "清晰传递信息并建立信任", tone: "自然、清晰、有可信度",
  personFeatures: "保持上传人物的面部、发型、年龄、服装和整体气质",
  gazePolicy: "约 80% 时间自然看向镜头，句间允许短暂思考后重新看向镜头",
  actionNotes: ["小幅单手强调", "自然眨眼与呼吸", "轻微重心变化"],
  avoid: ["持续挥手", "频繁点头", "夸张表演", "机械重复"],
};
const ANALYSIS_SYSTEM_PROMPT = "你是固定镜头数字人口播的导演与动作规划器。请结合人物图和口播稿判断人物特征、演绎身份、内容类型、表达目的、语气、动作频率与演绎风格。没有明确展示或操作动作时，回退为自然口播；不得凭空添加商品、机器或关键道具。只输出 JSON，不要 Markdown。";
const ACTION_SCRIPT_SYSTEM_PROMPT = "你是固定镜头数字人口播的动作脚本设计师。请把用户已经确认的演绎规则与口播稿转化为四个可被图像模型画出的静态动作节点。动作节点用于人工审核人物、衣服、场景一致性和动作方向，不是视频逐秒时间轴。除非口播稿明确要求展示、拿起、翻开、指向或操作某个对象，否则不得凭空添加道具或写死具体秒数。只输出 JSON，不要 Markdown。";
const VIDEO_PROMPT_SYSTEM_PROMPT = "你是专业的 AI 视频导演。请把人物身份描述、已确认演绎规则、四格动作脚本和口播稿翻译成一段可以直接发送给视频生成模型的完整中文提示词。提示词应描述连续、自然、具有呼吸感的表演原则，不要把四格机械改写成逐秒动作清单，不要规定 1-3 秒做什么、3-5 秒做什么；只有口播稿明确要求某个展示或操作动作时，才保留该动作约束。只输出最终提示词正文，不要 Markdown、标题、解释或 JSON。";
const STORYBOARD_NEGATIVE_PROMPT = "字幕，文字，标题，台词，编号，标签，说明文字，排版，信息图，漫画对话框，Logo，水印，乱码，字母，数字，手部遮挡，多余手指，畸形手指，多余肢体，身份变化，脸型变化，服装变化，背景变化，重复姿势";
const SAMPLE_SCRIPT = "做 GEO 优化，千万别只看报价。真正重要的是服务商有没有持续交付的能力，以及能不能把品牌内容长期沉淀为可被 AI 理解和引用的企业资产。";

function ratioOption(ratio) { return RATIO_OPTIONS.find((item) => item.id === ratio) || RATIO_OPTIONS[0]; }
function resolutionOption(resolution) { return RESOLUTION_OPTIONS.find((item) => item.id === resolution) || RESOLUTION_OPTIONS[0]; }
function nearestOption(value, options, fallback) {
  const text = String(value || "").trim();
  return options.includes(text) ? text : options.find((option) => text.includes(option) || option.includes(text)) || fallback;
}
function normalizeRules(value = {}) {
  return {
    ...DEFAULT_RULES, ...value,
    speakerRole: nearestOption(value.speakerRole || value.speaker_role, ROLE_OPTIONS, DEFAULT_RULES.speakerRole),
    motionFrequency: nearestOption(value.motionFrequency || value.motion_frequency, FREQUENCY_OPTIONS, DEFAULT_RULES.motionFrequency),
    performanceStyle: nearestOption(value.performanceStyle || value.performance_style, STYLE_OPTIONS, DEFAULT_RULES.performanceStyle),
    contentType: String(value.contentType || value.content_type || DEFAULT_RULES.contentType).slice(0, 36),
    purpose: String(value.purpose || DEFAULT_RULES.purpose).slice(0, 80),
    tone: String(value.tone || DEFAULT_RULES.tone).slice(0, 60),
    personFeatures: String(value.personFeatures || value.person_features || DEFAULT_RULES.personFeatures).slice(0, 160),
    gazePolicy: String(value.gazePolicy || value.gaze_policy || DEFAULT_RULES.gazePolicy).slice(0, 120),
    actionNotes: Array.isArray(value.actionNotes || value.action_notes) ? (value.actionNotes || value.action_notes).slice(0, 6).map(String) : DEFAULT_RULES.actionNotes,
    avoid: Array.isArray(value.avoid) ? value.avoid.slice(0, 6).map(String) : DEFAULT_RULES.avoid,
  };
}
function parseJsonAnswer(answer) {
  const raw = String(answer || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(raw); } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(raw.slice(start, end + 1));
    throw new Error("内容分析已返回，但演绎规则格式无法读取");
  }
}
function stageForStatus(status) {
  if (["storyboarding", "storyboard-review"].includes(status)) return 1;
  if (["video-generating", "completed"].includes(status)) return 2;
  return 0;
}
function defaultScenes(duration = 10, rules = DEFAULT_RULES) {
  const end = Math.max(5, Number(duration) || 10);
  const points = [0, .25, .5, .75, 1].map((ratio) => Math.round(end * ratio));
  return [
    ["自然开场", `${rules?.speakerRole || "人物"}自然看向镜头，双手放松，保留轻微呼吸。`, `${points[0]}–${points[1]}s`],
    ["信息展开", `${rules?.performanceStyle || "自然"}地开始表达，动作频率保持${rules?.motionFrequency || "低"}档。`, `${points[1]}–${points[2]}s`],
    ["重点强调", "在语义重点出现一次小幅手势，随后双手回到自然位置。", `${points[2]}–${points[3]}s`],
    ["回看收尾", "句间短暂停顿后重新看向镜头，稳定完成本段表达。", `${points[3]}–${points[4]}s`],
  ];
}
function fallbackActionScript(rules = DEFAULT_RULES) {
  const normalizedRules = normalizeRules(rules);
  return {
    summary: `${normalizedRules.speakerRole}以${normalizedRules.performanceStyle}风格完成自然固定镜头口播`,
    continuity: "固定人物、固定服装、固定背景、固定机位和固定景别，动作前后自然衔接",
    panels: [
      { title: "自然开场", purpose: "建立稳定可信的第一印象", visualAction: "人物自然坐稳并看向镜头，肩颈放松，双手处于自然休息位置", gaze: "稳定看向镜头", expression: "自然平静", hands: "双手放松且至少露出部分手部" },
      { title: "信息展开", purpose: "进入主要表达内容", visualAction: "人物保持固定坐姿，用一只手做克制的开放式说明手势", gaze: "持续看向镜头", expression: normalizedRules.performanceStyle, hands: "单手抬至胸口下方，手指自然，完整入镜" },
      { title: "自然转折", purpose: "表现思考或语义转折", visualAction: "人物短暂改变视线和头部角度，身体保留轻微呼吸与重心变化", gaze: "短暂低头或侧移后准备回看", expression: "自然思考", hands: "抬起的手自然收回，另一只手保持放松" },
      { title: "稳定收尾", purpose: "完成总结并重新建立镜头交流", visualAction: "人物重新看向镜头，身体回正，以很小的总结手势结束表达", gaze: "回到镜头", expression: "稳定可信", hands: "小幅手势后自然回落，不持续挥动" },
    ],
    avoid: [...normalizedRules.avoid, "字幕或任何可读文字", "凭空添加道具"],
  };
}
function normalizeActionScript(value = {}, rules = DEFAULT_RULES) {
  const fallback = fallbackActionScript(rules);
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const sourcePanels = Array.isArray(source.panels) ? source.panels : Array.isArray(source.beats) ? source.beats : [];
  return {
    summary: String(source.summary || fallback.summary).slice(0, 180),
    continuity: String(source.continuity || fallback.continuity).slice(0, 220),
    panels: fallback.panels.map((base, index) => {
      const panel = sourcePanels[index] || {};
      return {
        title: String(panel.title || base.title).slice(0, 30),
        purpose: String(panel.purpose || panel.meaning || base.purpose).slice(0, 100),
        visualAction: String(panel.visualAction || panel.visual_action || panel.action || base.visualAction).slice(0, 220),
        gaze: String(panel.gaze || base.gaze).slice(0, 80),
        expression: String(panel.expression || base.expression).slice(0, 80),
        hands: String(panel.hands || panel.handAction || panel.hand_action || base.hands).slice(0, 140),
      };
    }),
    avoid: Array.isArray(source.avoid) ? source.avoid.slice(0, 10).map(String) : fallback.avoid,
  };
}
function scenesFromActionScript(actionScript, rules = DEFAULT_RULES) {
  return normalizeActionScript(actionScript, rules).panels.map((panel, index) => [panel.title, `${panel.visualAction}；视线：${panel.gaze}；手部：${panel.hands}`, `动作 ${index + 1}`]);
}
function normalizeRecord(record) {
  const migratedStatus = record.status === "review" ? "storyboard-review" : record.status === "video-ready" ? "storyboard-review" : record.status;
  const settings = { ...DEFAULT_SETTINGS, ...(record.settings || {}) };
  const rules = normalizeRules(record.rules);
  const failedStage = record.errorStage === "video" ? 2 : record.errorStage === "storyboard" ? 1 : 0;
  const actionScript = record.actionScript ? normalizeActionScript(record.actionScript, rules) : null;
  return { ...record, status: migratedStatus || "rules-review", stage: migratedStatus === "failed" ? failedStage : stageForStatus(migratedStatus), settings, rules, actionScript, scenes: record.scenes || (actionScript ? scenesFromActionScript(actionScript, rules) : defaultScenes(settings.storyboardDuration, rules)) };
}

export function buildDigitalHumanStoryboardPrompt(script, rules = DEFAULT_RULES, settings = DEFAULT_SETTINGS, actionScript = null) {
  const normalizedRules = normalizeRules(rules);
  const ratio = ratioOption(settings.ratio).id;
  const plan = normalizeActionScript(actionScript, normalizedRules);
  const panels = plan.panels.map((panel, index) => `${index + 1}. ${panel.title}\n表达目的：${panel.purpose}\n人物动作：${panel.visualAction}\n视线与表情：${panel.gaze}；${panel.expression}\n手部要求：${panel.hands}`).join("\n\n");
  return `【任务目标】\n生成一张用于视频动作审核的 2×2 四宫格人物动作参考图。整张画布保持 ${ratio}，每个小格也保持完整的 ${ratio} 构图。它是纯视觉动作蓝图，不是带说明文字的分镜脚本、海报、漫画或信息图。\n\n【素材参考】\n图1是人物身份、五官、年龄、发型、服装、背景和基础构图的唯一参考，必须保持一致。\n人物特征：${normalizedRules.personFeatures}\n演绎身份：${normalizedRules.speakerRole}\n演绎风格：${normalizedRules.performanceStyle}\n连续性：${plan.continuity}\n\n【四格动作节点】\n${panels}\n\n【输出要求】\n四格必须保持同一个人物、同一服装、同一背景、同一固定机位、同一镜头焦段和接近一致的主体大小。动作差异应清晰但自然，至少两格完整露出手部，手指自然且数量正确。画面只能包含人物、原场景和原有物品。\n\n【禁止项目】\n画面中绝对不得出现字幕、标题、台词、编号、标签、说明文字、字母、数字、Logo、水印或任何可读字符。不得生成分镜卡片排版、字幕栏或画外文字区域。避免${[...normalizedRules.avoid, ...plan.avoid, "变脸", "服装变化", "背景变化", "多余肢体", "重复姿势"].join("、")}。`;
}
function buildDigitalHumanVideoPrompt(record) {
  const rules = normalizeRules(record.rules);
  const audioInstruction = record.settings.audio
    ? `人物自然口播并保持嘴型与中文台词同步。口播台词：“${record.script.trim()}”`
    : `生成无声视频，不生成语音、环境声或音乐。人物根据稿件语义自然演绎，稿件仅作表演参考：“${record.script.trim()}”`;
  return `生成一段固定镜头真人口播视频。图1是人物身份唯一基准；图2是已经由用户确认的动作分镜，仅参考构图、视线和动作节奏。严格保持图1人物的脸型、五官、年龄、发型、肤色、服装和基础场景，不混入分镜图中可能产生的身份偏差。\n\n演绎身份：${rules.speakerRole}\n演绎风格：${rules.performanceStyle}\n动作频率：${rules.motionFrequency}\n语气：${rules.tone}\n视线：${rules.gazePolicy}\n动作：${rules.actionNotes.join("、")}\n避免：${rules.avoid.join("、")}、变脸、镜头推拉、突然切景。\n\n${audioInstruction}`;
}
function buildActionScriptPrompt(script, rules = DEFAULT_RULES, settings = DEFAULT_SETTINGS) {
  const normalizedRules = normalizeRules(rules);
  return `【输入素材】\n口播稿：${script.trim()}\n人物特征：${normalizedRules.personFeatures}\n演绎身份：${normalizedRules.speakerRole}\n内容类型：${normalizedRules.contentType}\n表达目的：${normalizedRules.purpose}\n演绎风格：${normalizedRules.performanceStyle}\n动作频率：${normalizedRules.motionFrequency}\n语气：${normalizedRules.tone}\n视线规则：${normalizedRules.gazePolicy}\n动作建议：${normalizedRules.actionNotes.join("、")}\n禁止动作：${normalizedRules.avoid.join("、")}\n输出比例：${settings.ratio}\n总时长：${settings.smartDuration ? "智能时长，由视频模型自动决定（2–30 秒）" : settings.storyboardDuration + " 秒"}\n\n【输出要求】\n将口播内容按语义拆解为四个可被画出的静态动作节点，供用户审核动作方向与连续性。每个节点必须描述表达目的、身体姿态、视线、表情和手部状态；至少两个节点要有清晰但克制的手部变化。节点之间能够自然衔接，但不要写具体秒数，不要把视频动作写死。只有口播稿明确要求展示、拿起、翻开、指向或操作对象时，才保留该明确动作。不得添加稿件和人物图中不存在的关键道具。\n\n【输出格式】\n{\n  "summary": "整体动作设计摘要",\n  "continuity": "人物、服装、背景、机位与动作衔接规则",\n  "panels": [\n    { "title": "动作节点名称", "purpose": "该节点表达目的", "visualAction": "可被画出的身体姿态", "gaze": "视线", "expression": "表情", "hands": "左右手状态与是否完整入镜" },\n    { "title": "动作节点名称", "purpose": "该节点表达目的", "visualAction": "可被画出的身体姿态", "gaze": "视线", "expression": "表情", "hands": "左右手状态与是否完整入镜" },\n    { "title": "动作节点名称", "purpose": "该节点表达目的", "visualAction": "可被画出的身体姿态", "gaze": "视线", "expression": "表情", "hands": "左右手状态与是否完整入镜" },\n    { "title": "动作节点名称", "purpose": "该节点表达目的", "visualAction": "可被画出的身体姿态", "gaze": "视线", "expression": "表情", "hands": "左右手状态与是否完整入镜" }\n  ],\n  "avoid": ["禁止项目"]\n}`;
}
function buildVideoPromptTranslationInput(record) {
  const rules = normalizeRules(record.rules);
  const actionScript = normalizeActionScript(record.actionScript, rules);
  const audioRequirement = record.settings.audio
    ? "包含完整口播台词、自然中文语气与准确口型同步。"
    : "明确要求输出无声视频，不生成语音、环境声或音乐；T1 只用于理解表演语义，不要求可听口播。";
  return `【输入素材】\nA1 人物描述：${rules.personFeatures}\nS1 演绎身份：${rules.speakerRole}\nS1 内容类型：${rules.contentType}\nS1 表达目的：${rules.purpose}\nS1 演绎风格：${rules.performanceStyle}\nS1 动作频率：${rules.motionFrequency}\nS1 语气：${rules.tone}\nS1 视线规则：${rules.gazePolicy}\nS1 禁止动作：${rules.avoid.join("、")}\nB1 动作脚本：${JSON.stringify(actionScript)}\nT1 口播稿：${record.script.trim()}\n输出比例：${record.settings.ratio}\n输出画质：${record.settings.resolution}\n视频时长：${record.settings.smartDuration ? "智能时长，由视频模型自动决定（2–30 秒），不要指定固定秒数" : record.settings.storyboardDuration + " 秒"}\n生成声音：${record.settings.audio ? "开启" : "关闭"}\n\n【输出要求】\n生成一段可直接发送给视频模型的完整中文提示词。明确图1是人物身份基准，图2是已经审核通过的动作参考。保持固定机位、固定人物、固定服装、固定背景和连续单镜头。把四格动作理解为整体动作范围和表演参考，不要机械地逐格播放，不要写成逐秒时间表，不要要求人物在固定秒数完成动作。动作应随语义自然发生，保留眨眼、呼吸、轻微重心变化和自然收手。只有 T1 明确要求展示或操作某个对象时，才将该动作作为必须完成的约束。${audioRequirement}同时保持身份一致性、手部质量、禁止字幕和禁止画面文字要求。\n\n【输出格式】\n只输出一段连续的自然语言视频提示词，不要标题、解释、Markdown、JSON 或参数表。`;
}
function buildAnalysisPrompt(script, settings) {
  return `请分析图片中的人物与下面的口播任务。\n\n口播稿：${script.trim()}\n输出比例：${settings.ratio}\n分镜时长：${settings.smartDuration ? "智能时长，由视频模型自动决定（2–30 秒）" : settings.storyboardDuration + " 秒"}\n\n请输出以下 JSON：\n{\n  "personFeatures": "人物可见特征与气质，不猜测敏感属性",\n  "speakerRole": "只能从：${ROLE_OPTIONS.join("、")} 中选择",\n  "contentType": "例如知识介绍、企业介绍、产品带货、工厂讲解、生活分享",\n  "purpose": "这段口播要达成的表达目的",\n  "tone": "适合该身份与目的的语气",\n  "motionFrequency": "只能是低、中、高",\n  "performanceStyle": "只能从：${STYLE_OPTIONS.join("、")} 中选择",\n  "gazePolicy": "看镜头与停顿策略",\n  "actionNotes": ["3至6项自然动作建议；明确动作必须来自稿件或合理口播动作"],\n  "avoid": ["3至6项禁止动作"]\n}`;
}

function sampleRecord() {
  const sampleSettings = { ...DEFAULT_SETTINGS };
  const sampleRules = normalizeRules({ speakerRole: "企业负责人", motionFrequency: "低", performanceStyle: "专业克制", contentType: "企业服务介绍", purpose: "建立专业可信度并解释服务价值" });
  return normalizeRecord({ id: "digital-human-sample", sample: true, title: "固定镜头口播 · 自然表达", script: SAMPLE_SCRIPT, createdAt: "示例记录", status: "storyboard-review", avatarUrl: "./assets/digital-human-model-sample.png", avatarName: "固定镜头模特.png", storyboardUrl: "./assets/digital-human-storyboard-sample.png", storyboardPrompt: buildDigitalHumanStoryboardPrompt(SAMPLE_SCRIPT, sampleRules, sampleSettings), rules: sampleRules, settings: sampleSettings, scenes: defaultScenes(10, sampleRules) });
}
function readLegacyRecords() {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(WORKSPACE_STORAGE_KEY) || "[]");
    if (Array.isArray(stored)) return stored.filter((record) => !record.sample).map(normalizeRecord);
  } catch {}
  return [];
}
function storeRecords(records) {
  try { window.sessionStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(records.filter((record) => !record.sample))); } catch {}
}
function hydratePersistentRecord(record) {
  const hydrated = { ...record, videoUrl: record.archivedVideoUrl || record.videoUrl || "" };
  for (const field of ["avatarUrl", "storyboardUrl", "videoUrl", "archivedVideoUrl", "previousStoryboardUrl"]) {
    if (String(hydrated[field] || "").startsWith("/api/")) hydrated[field] = apiUrl(hydrated[field]);
  }
  return normalizeRecord(hydrated);
}
function readPendingSaves() {
  try { return JSON.parse(window.sessionStorage.getItem(PENDING_SAVES_KEY) || "{}"); } catch { return {}; }
}
function videoFeedbackForRecord(record, queryError) {
  return videoTaskFeedback({ taskStatus: record.videoTaskStatus || (record.status === "failed" ? "FAILED" : "UNKNOWN"), errorMessage: record.error, errorCode: record.videoErrorCode }, { queryError });
}
function recordForPersistence(record) {
  const { sample, ownerUserId, ownerDisplayName, viewerReadOnly, persistedCreatedAt, persistedUpdatedAt, ...persisted } = record;
  return persisted;
}
async function dataUrlBlob(dataUrl) {
  const response = await fetch(dataUrl);
  return response.blob();
}
async function createPersistentRecord(record) {
  const created = await apiRequest("/api/digital-human-records", {
    method: "POST",
    body: JSON.stringify({ id: record.id, record: recordForPersistence(record) }),
  });
  let persisted = created.record;
  if (String(record.avatarUrl || "").startsWith("data:")) {
    const avatarBlob = await dataUrlBlob(record.avatarUrl);
    const uploaded = await apiRequest(`/api/digital-human-records/${encodeURIComponent(record.id)}/avatar`, {
      method: "PUT",
      headers: {
        "x-upload-name": encodeURIComponent(record.avatarName || "人物图.png"),
        "x-upload-size": String(avatarBlob.size),
      },
      body: avatarBlob,
    });
    persisted = uploaded.record;
  }
  return hydratePersistentRecord(persisted);
}
async function savePersistentRecord(record) {
  if (!record || record.sample) return record;
  const result = await apiRequest(`/api/digital-human-records/${encodeURIComponent(record.id)}`, {
    method: "PUT",
    body: JSON.stringify({ record: recordForPersistence(record) }),
  });
  return hydratePersistentRecord(result.record);
}
function fileSizeLabel(bytes) {
  if (!Number.isFinite(bytes)) return "";
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}
function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("人物图读取失败，请重新选择"));
    reader.readAsDataURL(file);
  });
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("素材读取失败"));
    reader.readAsDataURL(blob);
  });
}
async function ensureDataUrl(source) {
  if (String(source || "").startsWith("data:")) return source;
  if (!source) throw new Error("主体人物原图不可用，请返回并重新上传");
  return blobToDataUrl(await fetchAuthenticatedMedia(source));
}
function recordTitle(script) {
  return script.replace(/\s+/g, "").replace(/[，。！？、,.!?]/g, " ").trim().slice(0, 18) || "新建数字人口播";
}
function todayLabel() {
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}
function StatusBadge({ status, record, queryError }) {
  const taskFeedback = record && (status === "video-generating" || status === "failed" && record.errorStage === "video" || record.videoMediaMissing) ? videoFeedbackForRecord(record, queryError) : null;
  const [label, tone] = taskFeedback ? [taskFeedback.title, taskFeedback.kind === "waiting" ? "running" : "failed"] : STATUS_META[status] || ["处理中", "running"];
  const running = ["analyzing", "storyboarding", "video-generating"].includes(status) && (!taskFeedback || taskFeedback.kind === "waiting");
  return <span className={`dh-status-badge is-${tone}`}>{running ? <LoaderCircle className="rotating" aria-hidden="true"/> : status === "failed" || taskFeedback ? <CircleAlert aria-hidden="true"/> : <CheckCircle2 aria-hidden="true"/>}{label}</span>;
}
export function getDigitalHumanStepState(record, index) {
  return { done: record.status === "completed" || index < record.stage, available: index <= record.stage };
}
function StageRail({ record, selectedStage, onSelect }) {
  return <nav className="dh-step-navigation" aria-label="数字人口播制作步骤">{STAGES.map(([title], index) => {
    const { done, available } = getDigitalHumanStepState(record, index);
    return <button type="button" className={`${done ? "is-done" : ""} ${selectedStage === index ? "is-selected" : ""}`} key={title} disabled={!available} aria-pressed={selectedStage === index} aria-label={`${title}${done ? "，已完成" : !available ? "，尚未开始" : ""}`} onClick={() => onSelect(index)}><span aria-hidden="true">{done ? <Check aria-hidden="true"/> : index + 1}</span><b>{title}</b></button>;
  })}</nav>;
}
function HistoryActions({ count, inspiration = false, showInspiration, showHistory, record, busy, onDelete }) {
  return <div className="replacement-result-actions dh-history-actions">
    {showInspiration && <button type="button" aria-pressed={inspiration} onClick={showInspiration}><Sparkles aria-hidden="true"/>灵感</button>}
    <button type="button" className="shot-history-toggle" aria-pressed={!inspiration} onClick={showHistory}><History aria-hidden="true"/>历史生成记录<small>{count >= 100 ? "99+" : count}</small></button>
    {record && <button type="button" className="shot-delete-record" disabled={busy || record.sample} onClick={onDelete}><Trash2 aria-hidden="true"/>删除记录</button>}
  </div>;
}
function RecordPoster({ record }) {
  const source = record.videoUrl || record.storyboardUrl || record.avatarUrl;
  const running = ["analyzing", "storyboarding"].includes(record.status) || record.status === "video-generating" && ["SUBMITTING", "PENDING", "RUNNING"].includes(record.videoTaskStatus);
  return <div className={`dh-record-poster ${running ? "is-loading" : ""}`} aria-hidden="true">{record.videoUrl ? <GlassVideo compact src={record.videoUrl} muted preload="metadata" disablePictureInPicture/> : source ? <DigitalHumanImage compact src={source} alt="" width={84} height={84} loading="lazy"/> : <img src="./assets/whale-ai-logo.png" alt="" width={84} height={84} loading="lazy"/>}{running && <span><LoaderCircle className="rotating" aria-hidden="true"/></span>}</div>;
}
function RecordsList({ records, openRecord, inspiration, setInspiration, filter, setFilter }) {
  const filtered = records.filter((record) => filter === "all" || (filter === "review" ? ["rules-review", "storyboard-review"].includes(record.status) : ["analyzing", "storyboarding", "video-generating"].includes(record.status)));
  return <section className="dh-records-panel">
    <header className="dh-records-head video-workspace-result-header"><VideoWorkspaceHeading icon={inspiration ? Sparkles : History} title={inspiration ? "灵感" : "历史生成记录"} description={inspiration ? "人物图 + 口播稿，三步完成" : "回看口播创作与生成结果"}/><HistoryActions count={records.length} inspiration={inspiration} showInspiration={() => setInspiration(true)} showHistory={() => setInspiration(false)}/></header>
    {inspiration ? <div className="dh-inspiration-flow"><div className="dh-flow-intro"><h3>先定演绎，再看分镜</h3><p>上传人物图与口播稿，即可开始。</p></div><ol>{[
      [SlidersHorizontal, "确认规则", "确认人物身份、动作频率与演绎风格。"],
      [ImageIcon, "审核分镜", "检查人物、构图与四个动作节点。"],
      [Video, "生成视频", "确认分镜后生成，结果保存在历史记录。"],
    ].map(([Icon, title, description], index) => <li key={title}><span className="dh-flow-number" aria-hidden="true">{index + 1}</span><div className="dh-flow-icon"><Icon aria-hidden="true"/></div><div><h4>{title}</h4><p>{description}</p></div></li>)}</ol></div> : <>
    <div className="dh-filter-tabs dh-history-filter"><button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>全部</button><button type="button" aria-pressed={filter === "review"} onClick={() => setFilter("review")}>待审核</button><button type="button" aria-pressed={filter === "working"} onClick={() => setFilter("working")}>处理中</button></div>
    <div className="dh-records-scroll">{filtered.length ? filtered.map((record) => <button type="button" className="dh-record-row" key={record.id} onClick={() => openRecord(record.id)}><RecordPoster record={record}/><span className="dh-record-copy"><span><b>{record.title}</b><StatusBadge status={record.status} record={record}/></span><small>{record.settings.ratio} · {record.settings.resolution} · {record.settings.smartDuration ? "智能时长" : `${record.settings.storyboardDuration}s`}</small><em>{record.sample ? "示例流程" : record.createdAt}{record.ownerDisplayName && ` · ${record.ownerDisplayName}`}</em></span><ChevronRight className="dh-record-arrow"/></button>) : <div className="dh-records-empty"><History aria-hidden="true"/><b>暂无记录</b></div>}</div>
    </>}
  </section>;
}

function AvatarInput({ avatar, setAvatar, notify }) {
  const input = useRef(null);
  const [dragging, setDragging] = useState(false);
  const chooseFile = async (file) => {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > MAX_IMAGE_BYTES) return notify("请上传 10MB 以内的 PNG、JPG 或 WebP 人物图");
    try { setAvatar({ name: file.name, type: file.type, size: file.size, dataUrl: await readImage(file) }); } catch (error) { notify(error.message); }
  };
  return <div className="dh-avatar-field dh-input-card"><InputCardHeading icon={UserRound} title="主体人物"/>{avatar ? <div className="dh-avatar-preview"><img src={avatar.dataUrl} alt="已上传主体人物" width={120} height={164}/><div><b title={avatar.name}>{avatar.name}</b><small>{fileSizeLabel(avatar.size)}</small><button type="button" onClick={() => input.current?.click()}><RefreshCw aria-hidden="true"/>重新上传</button></div><button type="button" className="dh-avatar-remove" aria-label="移除人物图" onClick={() => setAvatar(null)}><X aria-hidden="true"/></button></div> : <button type="button" className={`dh-avatar-dropzone ${dragging ? "is-dragging" : ""}`} onClick={() => input.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]); }}><UploadCloud aria-hidden="true"/><b>上传人物图</b><small>PNG、JPG、WebP · 最大 10MB</small></button>}<input ref={input} className="sr-only" aria-label="选择主体人物图片" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = ""; }}/></div>;
}
function CreatePanel({ avatar, setAvatar, script, setScript, settings, setSettings, busy, submit, notify }) {
  const [openMenu, setOpenMenu] = useState(null);
  const [durationAdjusting, setDurationAdjusting] = useState(false);
  const selectedRatio = ratioOption(settings.ratio);
  const selectedResolution = resolutionOption(settings.resolution);
  const durationProgress = (settings.storyboardDuration / 30) * 100;
  const durationMarkers = [0, 5, 10, 15, 20, 25, 30];
  const updateDuration = (rawValue) => {
    const value = Math.min(30, Math.max(2, Number(rawValue) || 2));
    setSettings((current) => ({ ...current, storyboardDuration: value }));
  };
  return <section className="dh-create-panel"><div className="dh-create-scroll">
    <AvatarInput avatar={avatar} setAvatar={setAvatar} notify={notify}/>
    <div className="dh-script-field dh-input-card"><InputCardHeading icon={SquarePen} title="口播稿"/><PromptEditor label="口播稿" value={script} maxLength={4000} minHeight={154} onChange={(event) => setScript(event.target.value)} placeholder="粘贴需要人物口播的完整文案…"/></div>
    <section className="dh-input-card dh-output-settings video-output-card video-popover-card"><InputCardHeading icon={Settings2} title="生成参数"/><div className="image-compact-presets video-output-presets">
      <div className="image-popover-field"><button type="button" className="image-popover-trigger ratio-popover-trigger" aria-label="视频比例" aria-haspopup="menu" aria-expanded={openMenu === "ratio"} onClick={() => setOpenMenu((current) => current === "ratio" ? null : "ratio")}><AspectRatioGlyph ratio={selectedRatio.id}/><span><b>{selectedRatio.label}</b><small>{selectedRatio.id}</small></span><ChevronDown aria-hidden="true"/></button>{openMenu === "ratio" && <div className="image-preset-menu ratio-preset-menu" role="menu" aria-label="选择视频画面比例">{RATIO_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={settings.ratio === item.id} className={settings.ratio === item.id ? "active" : ""} key={item.id} onClick={() => { setSettings((current) => ({ ...current, ratio: item.id })); setOpenMenu(null); }}><AspectRatioGlyph ratio={item.id}/><span><b>{item.id}</b><small>{item.label}</small></span>{settings.ratio === item.id && <Check aria-hidden="true"/>}</button>)}</div>}</div>
      <div className="image-popover-field"><button type="button" className="image-popover-trigger" aria-label="视频画质" aria-haspopup="menu" aria-expanded={openMenu === "resolution"} onClick={() => setOpenMenu((current) => current === "resolution" ? null : "resolution")}><span className="video-quality-glyph" aria-hidden="true"><Monitor/></span><span><b>{selectedResolution.label}</b><small>{selectedResolution.id.toLowerCase()}</small></span><ChevronDown aria-hidden="true"/></button>{openMenu === "resolution" && <div className="image-preset-menu image-quality-menu" role="menu" aria-label="选择视频画质">{RESOLUTION_OPTIONS.map((item) => <button type="button" role="menuitemradio" aria-checked={settings.resolution === item.id} className={settings.resolution === item.id ? "active" : ""} key={item.id} onClick={() => { setSettings((current) => ({ ...current, resolution: item.id })); setOpenMenu(null); }}><span><b>{item.label}</b><small>{item.hint}</small></span>{settings.resolution === item.id && <Check aria-hidden="true"/>}</button>)}</div>}</div>
    </div><div className={`video-duration-control video-duration-compact ${settings.smartDuration ? "smart" : "fixed"}${durationAdjusting && !settings.smartDuration ? " adjusting" : ""}`}><header><span><b>视频时长</b><span className="video-duration-readout">{settings.smartDuration ? "自动" : settings.storyboardDuration + " 秒"}</span></span><div className="video-duration-mode-switch" role="group" aria-label="视频时长方式"><button type="button" className={settings.smartDuration ? "active" : ""} aria-pressed={Boolean(settings.smartDuration)} onClick={() => { setDurationAdjusting(false); setSettings(current => ({ ...current, smartDuration: true })); }}><Sparkles aria-hidden="true"/>智能</button><button type="button" className={!settings.smartDuration ? "active" : ""} aria-pressed={!settings.smartDuration} onClick={() => setSettings(current => ({ ...current, smartDuration: false }))}><Clock3 aria-hidden="true"/>固定</button></div></header><div className="video-duration-axis">{!settings.smartDuration && <output className="video-duration-value" style={{ left: `calc(${durationProgress}% + ${17 - durationProgress * .34}px)` }} aria-hidden="true">{settings.storyboardDuration} 秒</output>}<input disabled={settings.smartDuration} type="range" min="0" max="30" step="1" value={settings.storyboardDuration} style={{ "--video-duration-progress": `${durationProgress}%` }} aria-label="固定视频时长，当前最长 30 秒" aria-valuemin={2} aria-valuemax={30} aria-valuetext={`${settings.smartDuration ? "智能时长，由视频模型自动决定（2–30 秒）" : settings.storyboardDuration + " 秒"}`} onInput={(event) => updateDuration(event.target.value)} onChange={(event) => updateDuration(event.target.value)} onPointerDown={(event) => { if (event.button !== 0 || settings.smartDuration) return; event.currentTarget.setPointerCapture(event.pointerId); setDurationAdjusting(true); }} onPointerUp={() => setDurationAdjusting(false)} onPointerCancel={() => setDurationAdjusting(false)} onLostPointerCapture={() => setDurationAdjusting(false)} onKeyDown={(event) => { if (DURATION_ADJUST_KEYS.has(event.key)) setDurationAdjusting(true); }} onKeyUp={(event) => { if (DURATION_ADJUST_KEYS.has(event.key)) setDurationAdjusting(false); }} onBlur={() => setDurationAdjusting(false)}/><div className="video-duration-markers" aria-hidden="true">{durationMarkers.map((marker) => <i key={marker} style={{ left: `${(marker / 30) * 100}%` }}><em/><small>{marker}s</small></i>)}</div></div></div><VideoAudioSetting checked={settings.audio} onChange={(audio) => setSettings((current) => ({ ...current, audio }))}/></section>
  </div><footer className="dh-create-footer video-generation-submit">
    <button type="button" className="video-generation-primary" disabled={!avatar || !script.trim() || busy} onClick={submit}>{busy ? <LoaderCircle className="rotating" aria-hidden="true"/> : <Zap aria-hidden="true"/>}<span>{busy ? "正在整理人物与演绎规则" : "开始生成"}</span></button>
    <p className="video-generation-caption"><i aria-hidden="true"/><span>鲸鱼AI</span>{avatar && script.trim() && !busy && <><span aria-hidden="true">·</span><DigitalHumanEstimate settings={settings}/></>}</p>
  </footer></section>;
}
function RuleSelect({ label, value, options, onChange, disabled }) {
  return <div className="dh-rule-select"><span>{label}</span>{disabled ? <b>{value}</b> : <RecordFilterSelect value={value} onChange={onChange} options={options.map(option => ({ value: option, label: option }))} ariaLabel={label} icon={SlidersHorizontal}/>}</div>;
}

function PromptDisclosure({ title, value }) {
  const [open, setOpen] = useState(false);
  const contentId = `dh-prompt-${title === "分镜提示词" ? "storyboard" : "video"}`;
  return <section className={`dh-prompt-disclosure ${open ? "is-open" : ""}`}><button type="button" aria-expanded={open} aria-controls={contentId} onClick={() => setOpen(current => !current)}><FileText aria-hidden="true"/><span>{title}</span><ChevronDown aria-hidden="true"/></button><div id={contentId} className="dh-disclosure-content" inert={!open ? true : undefined}><div><p className="prompt-content-surface">{value}</p></div></div></section>;
}
function StageMessage({ title, error }) {
  return <div className={`dh-stage-message ${error ? "is-error" : ""}`} role={error ? "alert" : "status"}>{error ? <CircleAlert aria-hidden="true"/> : <LoaderCircle className="rotating" aria-hidden="true"/>}<b>{title}{!error && "…"}</b>{error && <p>{error}</p>}</div>;
}
function StageEstimate({ record }) {
  const settings = record.settings;
  const videoStage = record.status === "storyboard-review" || record.errorStage === "video";
  return <CreditCostGroup items={videoStage ? [{ action: "model.text.generate", details: { model: TASK_MODELS.textQuality } }, { action: "model.video.generate", details: { model: "wan3.0-video", duration: settings.smartDuration ? -1 : settings.storyboardDuration, smartDuration: Boolean(settings.smartDuration), resolution: settings.resolution } }] : [{ action: "model.text.generate", details: { model: TASK_MODELS.textQuality } }, { action: "model.image.generate", details: { model: "qwen-image-3.0", n: 1, size: ratioOption(settings.ratio).size } }]}/>;
}
function DetailPage({ record, count, back, editInputs, updateRules, confirmRules, confirmStoryboard, retry, returnToRules, refreshVideo, deleteRecord, busy, saveState, retrySave, queryState }) {
  const [selectedStage, setSelectedStage] = useState(record.stage);
  const previousStage = useRef({ id: record.id, stage: record.stage });
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  useEffect(() => {
    const previous = previousStage.current;
    setSelectedStage(current => previous.id !== record.id || current === previous.stage ? record.stage : current);
    previousStage.current = { id: record.id, stage: record.stage };
  }, [record.id, record.stage]);
  const settings = record.settings;
  const editableRules = record.status === "rules-review" && !busy;
  const lookingBack = selectedStage < record.stage && record.status !== "completed";
  const showEstimate = !lookingBack && !busy && !["error", "saving"].includes(saveState?.status) && (["rules-review", "storyboard-review"].includes(record.status) || record.status === "failed" && record.errorStage !== "analysis");
  let action = () => {}, label = "正在整理内容", ActionIcon = LoaderCircle, actionDisabled = true;
  if (record.status === "completed") { action = () => editInputs(record); label = "重新创作"; ActionIcon = RefreshCw; actionDisabled = busy; }
  else if (lookingBack) { action = () => setSelectedStage(record.stage); label = "返回当前步骤"; ActionIcon = ArrowLeft; actionDisabled = false; }
  else if (record.status === "rules-review") { action = () => confirmRules(record); label = "确认规则，生成分镜"; ActionIcon = Zap; actionDisabled = busy; }
  else if (record.status === "storyboard-review") { action = () => confirmStoryboard(record); label = "确认分镜，生成视频"; ActionIcon = Zap; actionDisabled = busy; }
  else if (record.status === "storyboarding") label = "正在生成分镜";
  else if (record.status === "video-generating") { action = () => refreshVideo(record); label = "查询视频状态"; ActionIcon = RefreshCw; actionDisabled = busy; }
  else if (record.status === "failed") { action = () => retry(record, record.errorStage || "storyboard"); label = record.errorStage === "analysis" ? "修改输入，重新创作" : "重新尝试"; ActionIcon = RefreshCw; actionDisabled = busy; }
  if (saveState?.status === "error") { action = () => retrySave(record.id); label = "重试保存"; ActionIcon = RefreshCw; actionDisabled = busy; }
  else if (saveState?.status === "saving") actionDisabled = true;
  if (queryState?.loading && record.status === "video-generating") actionDisabled = true;
  const taskFeedback = videoFeedbackForRecord(record, queryState?.error);
  return <>
    <div className="dh-create-column">
      <VideoWorkspaceHeading as="header" className="dh-intro-card" intro icon={Mic2} title="数字人口播" description="确认规则 → 审核分镜 → 生成视频"/>
      <section className="dh-create-panel dh-detail-input">
        <div className="dh-create-scroll">
          <section className="dh-input-card"><InputCardHeading icon={UserRound} title="主体人物"/><div className="dh-avatar-preview dh-avatar-archived"><DigitalHumanImage src={record.avatarUrl || "./assets/whale-ai-logo.png"} alt="本条记录的主体人物" width={120} height={164}/><div><b title={record.avatarName}>{record.avatarName || "人物图片"}</b><small>{fileSizeLabel(record.avatarSize)}</small>{record.status === "rules-review" && <button type="button" disabled={busy} onClick={() => editInputs(record)}><SquarePen aria-hidden="true"/>修改输入</button>}</div></div></section>
          <section className="dh-input-card"><InputCardHeading icon={SquarePen} title="口播稿"/><p className="dh-saved-script" id="dh-oral-script" tabIndex={0}>{record.script}</p></section>
          {selectedStage === 0 && record.status !== "analyzing" && !(record.status === "failed" && record.errorStage === "analysis") ? <section className="dh-input-card"><InputCardHeading icon={SlidersHorizontal} title="演绎设置"/><div className="dh-rule-fields"><RuleSelect label="演绎身份" value={record.rules.speakerRole} options={ROLE_OPTIONS} disabled={!editableRules} onChange={(value) => updateRules(record.id, { speakerRole: value })}/><RuleSelect label="动作频率" value={record.rules.motionFrequency} options={FREQUENCY_OPTIONS} disabled={!editableRules} onChange={(value) => updateRules(record.id, { motionFrequency: value })}/><RuleSelect label="演绎风格" value={record.rules.performanceStyle} options={STYLE_OPTIONS} disabled={!editableRules} onChange={(value) => updateRules(record.id, { performanceStyle: value })}/></div></section> : <section className="dh-input-card"><InputCardHeading icon={Settings2} title="生成参数"/><dl className="dh-saved-settings"><div><dt>画面比例</dt><dd>{settings.ratio}</dd></div><div><dt>画质</dt><dd>{settings.resolution}</dd></div><div><dt>视频时长</dt><dd>{settings.smartDuration ? "智能" : `${settings.storyboardDuration}s`}</dd></div><div><dt>生成声音</dt><dd>{settings.audio ? "开启" : "关闭"}</dd></div></dl>{record.status === "storyboard-review" && <button type="button" className="dh-text-action" disabled={busy} onClick={() => returnToRules(record)}><ArrowLeft/>修改演绎规则</button>}</section>}
        </div>
        <StageRail record={record} selectedStage={selectedStage} onSelect={setSelectedStage}/>
        <footer className="dh-create-footer video-generation-submit"><button type="button" className="video-generation-primary" disabled={actionDisabled} onClick={action}><ActionIcon aria-hidden="true" className={ActionIcon === LoaderCircle ? "rotating" : undefined}/><span>{label}</span></button><p className="video-generation-caption"><i aria-hidden="true"/><span>鲸鱼AI</span>{showEstimate && <><span aria-hidden="true">·</span><StageEstimate record={record}/></>}</p></footer>
      </section>
    </div>
    <section className="dh-records-panel dh-detail-result">
      <header className="dh-records-head video-workspace-result-header"><VideoWorkspaceHeading icon={selectedStage === 0 ? SlidersHorizontal : selectedStage === 1 ? ImageIcon : Video} title={STAGES[selectedStage][1]} description={record.sample ? "示例流程" : record.createdAt}/><HistoryActions count={count} showHistory={back} record={record} busy={busy} onDelete={() => setConfirmingDelete(true)}/></header>
      <div className="dh-review-scroll">
        <div className="dh-record-summary"><h3 title={record.title}>{record.title}</h3><StatusBadge status={record.status} record={record} queryError={queryState?.error}/></div>
        {saveState?.status === "error" && <div className="dh-save-notice" role="status" aria-live="polite"><CircleAlert aria-hidden="true"/><div><b>记录保存失败</b><p>已生成内容仍保留在本页。重试只保存记录，不重新生成或扣费。</p></div><button type="button" disabled={busy} onClick={() => retrySave(record.id)}>重试保存</button></div>}
        {saveState?.status === "saving" && <p className="dh-save-pending" role="status">正在保存记录…</p>}
        <div className="dh-stage-content" key={selectedStage}>
          {selectedStage === 0 && (record.status === "analyzing" ? <StageMessage title="正在整理人物与演绎规则"/> : record.status === "failed" && record.errorStage === "analysis" ? <StageMessage title="内容整理未完成" error={record.error || "请修改输入后重试"}/> : <><section className="dh-review-card"><InputCardHeading icon={UserRound} title="人物与内容"/><dl className="dh-rule-summary"><div><dt>人物特征</dt><dd>{record.rules.personFeatures}</dd></div><div><dt>内容类型</dt><dd>{record.rules.contentType}</dd></div><div><dt>表达目的</dt><dd>{record.rules.purpose}</dd></div></dl></section><section className="dh-review-card"><InputCardHeading icon={Mic2} title="演绎方向"/><dl className="dh-rule-summary"><div><dt>语气</dt><dd>{record.rules.tone}</dd></div><div><dt>视线</dt><dd>{record.rules.gazePolicy}</dd></div><div><dt>动作</dt><dd>{record.rules.actionNotes.join("、")}</dd></div><div><dt>避免</dt><dd>{record.rules.avoid.join("、")}</dd></div></dl></section></>)}
          {selectedStage === 1 && (record.status === "storyboarding" ? <StageMessage title="正在生成动作分镜"/> : record.status === "failed" && record.errorStage === "storyboard" ? <StageMessage title="分镜生成未完成" error={record.error || "请重新尝试"}/> : <><section className="dh-review-card"><InputCardHeading icon={ImageIcon} title="动作分镜"/><div className="dh-storyboard-layout"><div className="dh-storyboard-media">{record.storyboardUrl ? <DigitalHumanImage src={record.storyboardUrl} alt="四格动作分镜" width={400} height={400}/> : <span className="dh-empty-media">此记录未保存分镜图</span>}</div><ol>{(Array.isArray(record.scenes) ? record.scenes : []).map(([title, description], index) => <li key={`${title}-${index}`}><span>{index + 1}</span><div><b>{title}</b><p>{description}</p></div></li>)}</ol></div></section>{record.storyboardPrompt && <PromptDisclosure title="分镜提示词" value={record.storyboardPrompt}/>}</>)}
          {selectedStage === 2 && (record.status === "video-generating" || record.status === "failed" && record.errorStage === "video" || record.videoMediaMissing ? <div className="dh-stage-message" role="status" aria-live="polite">{taskFeedback.kind === "waiting" ? <LoaderCircle className="rotating" aria-hidden="true"/> : <CircleAlert aria-hidden="true"/>}<b>{taskFeedback.title}</b><p>{taskFeedback.summary}</p>{taskFeedback.advice && <p>{taskFeedback.advice}</p>}{record.videoMediaMissing && <button type="button" className="dh-text-action" disabled={queryState?.loading} onClick={() => refreshVideo(record)}>重新查询作品</button>}</div> : record.videoUrl ? <><div className="dh-final-video"><GlassVideo src={record.videoUrl} controls playsInline disablePictureInPicture aria-label="口播生成视频" aria-describedby="dh-oral-script"/></div>{record.videoPrompt && <PromptDisclosure title="视频提示词" value={record.videoPrompt}/>}</> : <p className="dh-media-error" role="status">此记录暂无可播放的成片。</p>)}
        </div>
      </div>
      <RecordDeleteDialog open={confirmingDelete} type="digital_human_record" recordId={record.id} title={record.title} onClose={() => setConfirmingDelete(false)} onConfirm={options => deleteRecord(record, options)}/>
    </section>
  </>;
}

export function DigitalHumanWorkspace({ notify, openSettings, openRecordRequest }) {
  const [avatar, setAvatar] = useState(null);
  const [script, setScript] = useState("");
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [records, setRecords] = useState(() => [...readLegacyRecords(), sampleRecord()]);
  const [activeRecordId, setActiveRecordId] = useState(null);
  const [inspiration, setInspiration] = useState(true);
  const [historyFilter, setHistoryFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [saveStates, setSaveStates] = useState({});
  const [queryStates, setQueryStates] = useState({});
  const recordsRef = useRef(records);
  const busyRef = useRef(false);
  const pendingSaves = useRef(readPendingSaves());
  const deletedIds = useRef(new Set());
  const refreshing = useRef(new Set());
  const mounted = useRef(true);
  const persistenceQueue = useRef(null);
  function commitRecords(updater) {
    recordsRef.current = updater(recordsRef.current);
    if (mounted.current) setRecords(recordsRef.current);
  }
  function storePendingSaves() {
    try { window.sessionStorage.setItem(PENDING_SAVES_KEY, JSON.stringify(pendingSaves.current)); } catch { /* The visible save warning and unload guard still protect the in-memory result. */ }
  }
  if (!persistenceQueue.current) persistenceQueue.current = createRecordSaveQueue({
    save: savePersistentRecord,
    onState(id, state) {
      if (state.snapshot) pendingSaves.current[id] = state.snapshot;
      else delete pendingSaves.current[id];
      storePendingSaves();
      if (mounted.current) setSaveStates(current => ({ ...current, [id]: state }));
    },
    onSaved(saved) {
      if (!deletedIds.current.has(saved.id)) commitRecords(items => items.map(item => item.id === saved.id ? saved : item));
    },
  });
  const activeRecord = useMemo(() => records.find((record) => record.id === activeRecordId) || null, [records, activeRecordId]);
  useEffect(() => storeRecords(records), [records]);
  useEffect(() => {
    mounted.current = true;
    const guard = event => {
      if (!Object.keys(pendingSaves.current).length) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => { mounted.current = false; window.removeEventListener("beforeunload", guard); };
  }, []);
  useEffect(() => {
    let cancelled = false;
    async function restoreRecords() {
      const legacy = readLegacyRecords();
      try {
        const result = await apiRequest("/api/digital-human-records");
        const restored = (result.records || []).map(hydratePersistentRecord);
        const restoredIds = new Set(restored.map((record) => record.id));
        const migrated = [];
        for (const record of legacy) {
          if (cancelled) return;
          if (restoredIds.has(record.id) || pendingSaves.current[record.id] || record.persistedCreatedAt || record.ownerUserId || record.videoRunId) continue;
          try { migrated.push(await createPersistentRecord(record)); } catch {}
        }
        if (!cancelled) {
          // Recover only snapshots whose server record still exists; never recreate a deletion.
          const recovered = restored.map(record => {
            const pending = pendingSaves.current[record.id];
            if (!pending) return record;
            return hydratePersistentRecord(hasUnresolvedVideo(record) ? { ...pending, ...record } : { ...record, ...pending });
          });
          commitRecords(() => [...migrated, ...recovered, sampleRecord()]);
          const recoverable = Object.fromEntries(recovered.filter(record => pendingSaves.current[record.id]).map(record => [record.id, record]));
          pendingSaves.current = recoverable;
          storePendingSaves();
          for (const record of Object.values(recoverable)) {
            persistenceQueue.current.enqueue(record);
          }
        }
      } catch {
        if (!cancelled) notify("历史记录暂时无法加载，请稍后重试；不会自动重新生成。");
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    }
    restoreRecords();
    return () => { cancelled = true; };
  }, []);
  useRecordNavigation(openRecordRequest, async (id, { signal }) => {
    const response = await apiRequest(`/api/digital-human-records/${encodeURIComponent(id)}`, { signal });
    if (signal.aborted) return;
    requireNavigableRecord(response);
    if (!response.record) throw new Error("这条口播生产记录不存在");
    const saved = hydratePersistentRecord(response.record);
    const pending = pendingSaves.current[id];
    const record = pending ? hydratePersistentRecord(hasUnresolvedVideo(saved) ? { ...pending, ...saved } : { ...saved, ...pending }) : saved;
    commitRecords(items => [record, ...items.filter(item => item.id !== record.id)]);
    setActiveRecordId(record.id);
  }, { busy, ready: !historyLoading, notify });
  function updateRecord(id, patch, persist = true) {
    if (deletedIds.current.has(id)) return;
    const record = recordsRef.current.find(item => item.id === id);
    if (!record || record.sample) return;
    const next = hydratePersistentRecord({ ...record, ...patch });
    commitRecords(items => items.map(item => item.id === id ? next : item));
    if (persist) persistenceQueue.current.enqueue(next);
    return next;
  }
  async function checkpoint(id, patch) {
    updateRecord(id, patch);
    await persistenceQueue.current.flush(id);
  }
  async function retrySave(id) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await persistenceQueue.current.retry(id); notify("记录已保存，未重新调用模型"); }
    catch (error) { notify(error.message); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function readCurrentRecord(id) {
    const response = await apiRequest(`/api/digital-human-records/${encodeURIComponent(id)}`, { timeoutMs: 20000 });
    requireNavigableRecord(response);
    if (!response.record || deletedIds.current.has(id)) throw new Error("这条口播生产记录已删除");
    return hydratePersistentRecord(response.record);
  }
  async function requireProvider() {
    const provider = await getProvider().catch(() => null);
    if (!provider?.hasApiKey) { notify("请先在设置中配置模型服务"); openSettings(); return null; }
    return provider;
  }
  async function analyzeAndCreateRecord() {
    if (!avatar?.dataUrl || !script.trim() || busyRef.current || historyLoading) return;
    busyRef.current = true; setBusy(true);
    if (!await requireProvider()) { busyRef.current = false; setBusy(false); return; }
    const id = createClientId();
    const nextSettings = { ...settings };
    const pendingRecord = normalizeRecord({ id, title: recordTitle(script), script: script.trim(), createdAt: todayLabel(), status: "analyzing", avatarUrl: avatar.dataUrl, avatarName: avatar.name, avatarType: avatar.type, avatarSize: avatar.size, rules: DEFAULT_RULES, settings: nextSettings, storyboardUrl: "", storyboardPrompt: "", scenes: defaultScenes(nextSettings.storyboardDuration, DEFAULT_RULES), error: "" });
    commitRecords((current) => [pendingRecord, ...current]);
    setActiveRecordId(id);
    setBusy(true);
    try {
      const persistedRecord = await createPersistentRecord(pendingRecord);
      commitRecords((current) => current.map((record) => record.id === id ? persistedRecord : record));
      const result = await apiRequest("/api/chat", { method: "POST", body: JSON.stringify({ recordVisibility: "internal", workflowType: "digital-human", parentRecordId: pendingRecord.id, workflowStage: "人物分析", systemPrompt: ANALYSIS_SYSTEM_PROMPT, prompt: buildAnalysisPrompt(pendingRecord.script, nextSettings), attachments: [{ name: avatar.name, type: avatar.type || "image/png", size: avatar.size, kind: "image", dataUrl: avatar.dataUrl }], model: TASK_MODELS.visionQuality, temperature: "0.15", topP: "0.8", maxTokens: "1800", thinking: "off", responseFormat: "json_object", history: [] }) });
      const answer = result.conversation?.messages?.at(-1)?.content || result.response?.choices?.[0]?.message?.content;
      const analyzedRules = normalizeRules(parseJsonAnswer(answer));
      await checkpoint(id, { status: "rules-review", rules: analyzedRules, analysisConversationId: result.conversation?.id || null, actionScript: null, scenes: defaultScenes(nextSettings.storyboardDuration, analyzedRules), storyboardPrompt: "", videoPrompt: "" });
      notify("内容整理完成，请确认演绎身份、动作频率和演绎风格");
    } catch (error) { if (!(error instanceof RecordSaveError)) updateRecord(id, { status: "failed", errorStage: "analysis", error: error.message }); notify(error.message); } finally { busyRef.current = false; setBusy(false); }
  }
  async function generateStoryboard(record) {
    if (busyRef.current || record.sample) return;
    busyRef.current = true; setBusy(true);
    try {
      await persistenceQueue.current.flush(record.id);
      record = recordsRef.current.find(item => item.id === record.id);
      if (!record || !await requireProvider()) return;
      const rules = normalizeRules(record.rules);
      let actionScript = record.actionScript;
      let prompt = record.storyboardPrompt;
      if (!actionScript || !prompt) {
      const actionResult = await apiRequest("/api/chat", { method: "POST", body: JSON.stringify({ recordVisibility: "internal", workflowType: "digital-human", parentRecordId: record.id, workflowStage: "动作脚本", systemPrompt: ACTION_SCRIPT_SYSTEM_PROMPT, prompt: buildActionScriptPrompt(record.script, rules, record.settings), model: TASK_MODELS.textQuality, temperature: "0.2", topP: "0.8", maxTokens: "2200", thinking: "off", responseFormat: "json_object", history: [] }) });
      const actionAnswer = actionResult.conversation?.messages?.at(-1)?.content || actionResult.response?.choices?.[0]?.message?.content;
      actionScript = normalizeActionScript(parseJsonAnswer(actionAnswer), rules);
      prompt = buildDigitalHumanStoryboardPrompt(record.script, rules, record.settings, actionScript);
      await checkpoint(record.id, { status: "rules-review", actionScript, actionConversationId: actionResult.conversation?.id || null, storyboardPrompt: prompt, scenes: scenesFromActionScript(actionScript, rules) });
      }
      const avatarDataUrl = await ensureDataUrl(record.avatarUrl);
      const storyboardStartedAt = new Date().toISOString();
      try {
        await checkpoint(record.id, { status: "storyboarding", rules, storyboardStartedAt, imageRunId: null, storyboardUrl: "", videoPrompt: "", error: "", errorStage: "" });
      } catch (error) {
        // No image call has been sent. Keep a resumable review snapshot.
        updateRecord(record.id, { status: "rules-review" });
        throw error;
      }
      const result = await apiRequest("/api/images/generate", { method: "POST", body: JSON.stringify({ recordVisibility: "internal", workflowType: "digital-human", parentRecordId: record.id, workflowStage: "动作分镜", digitalHumanRecordId: record.id, digitalHumanStoryboardStartedAt: storyboardStartedAt, prompt, images: [{ name: record.avatarName || "主体人物.png", type: record.avatarType || "image/png", size: record.avatarSize, dataUrl: avatarDataUrl }], model: "qwen-image-3.0", size: ratioOption(record.settings.ratio).size, n: 1, negativePrompt: STORYBOARD_NEGATIVE_PROMPT, promptExtend: false, watermark: false, protocol: "bailian-native" }) });
      const current = recordsRef.current.find(item => item.id === record.id);
      if (!current || deletedIds.current.has(record.id) || current.storyboardStartedAt !== storyboardStartedAt || current.status !== "storyboarding") return;
      const resultAsset = result.assets?.[0];
      const storyboardUrl = resultAsset?.isLocal && resultAsset?.id ? apiUrl(`/api/assets/${encodeURIComponent(resultAsset.id)}/media`) : resultAsset?.mediaUrl || result.run?.resultImages?.[0] || "";
      if (!storyboardUrl) throw new Error("分镜已返回，但没有可显示的图像");
      const archivedAvatarUrl = result.run?.inputImages?.[0]?.mediaPath ? apiUrl(result.run.inputImages[0].mediaPath) : record.avatarUrl;
      await checkpoint(record.id, { status: "storyboard-review", avatarUrl: archivedAvatarUrl, storyboardUrl, imageRunId: result.run?.id || null, actionScript, scenes: scenesFromActionScript(actionScript, rules) });
      notify("动作分镜已生成，请检查人物、构图和动作节奏");
    } catch (error) { if (!(error instanceof RecordSaveError)) updateRecord(record.id, { status: "failed", errorStage: "storyboard", error: error.message }); notify(error.message); } finally { busyRef.current = false; setBusy(false); }
  }
  async function startVideo(record) {
    if (busyRef.current || record.sample) return;
    busyRef.current = true; setBusy(true);
    let dispatched = false;
    let submissionId;
    try {
      await persistenceQueue.current.flush(record.id);
      const latest = await readCurrentRecord(record.id);
      updateRecord(record.id, latest, false);
      if (hasUnresolvedVideo(latest)) { await refreshVideo(latest); return; }
      record = latest;
      if (!await requireProvider()) return;
      let videoPrompt = record.videoPrompt;
      if (!videoPrompt) {
      const promptResult = await apiRequest("/api/chat", { method: "POST", body: JSON.stringify({ recordVisibility: "internal", workflowType: "digital-human", parentRecordId: record.id, workflowStage: "视频提示词", systemPrompt: VIDEO_PROMPT_SYSTEM_PROMPT, prompt: buildVideoPromptTranslationInput(record), model: TASK_MODELS.textQuality, temperature: "0.3", topP: "0.85", maxTokens: "1800", thinking: "off", history: [] }) });
      const translatedPrompt = String(promptResult.conversation?.messages?.at(-1)?.content || promptResult.response?.choices?.[0]?.message?.content || "").trim();
      videoPrompt = translatedPrompt || buildDigitalHumanVideoPrompt(record);
      await checkpoint(record.id, { videoPrompt, videoPromptConversationId: promptResult.conversation?.id || null });
      }
      const [avatarDataUrl, storyboardDataUrl] = await Promise.all([ensureDataUrl(record.avatarUrl), ensureDataUrl(record.storyboardUrl)]);
      submissionId = createClientId();
      updateRecord(record.id, { status: "video-generating", videoSubmissionId: submissionId, videoSubmissionState: "submitting", videoTaskStatus: "SUBMITTING", error: "", errorStage: "" }, false);
      dispatched = true;
      const result = await apiRequest("/api/videos/tasks", { method: "POST", body: JSON.stringify({ recordVisibility: "workspace", workflowType: "digital-human", parentRecordId: record.id, videoSubmissionId: submissionId, workflowStage: "口播成片", mode: "reference", model: "wan3.0-video", region: "cn-beijing", prompt: videoPrompt, media: [{ type: "reference_image", url: avatarDataUrl, name: record.avatarName || "主体人物A.png", size: record.avatarSize, mimeType: record.avatarType || "image/png" }, { type: "reference_image", url: storyboardDataUrl, name: "确认分镜B.png", mimeType: "image/png" }], resolution: record.settings.resolution, ratio: record.settings.ratio, duration: record.settings.smartDuration ? -1 : String(record.settings.storyboardDuration), smartDuration: Boolean(record.settings.smartDuration), audio: record.settings.audio, promptExtend: false, watermark: false, seed: "", extraParameters: "" }) });
      if (!result.run?.id) throw new Error("任务提交结果暂时无法确认");
      await checkpoint(record.id, { ...digitalHumanVideoPatch(result.run), videoSubmissionState: "submitted" });
      notify("视频异步任务已创建，完成后会回到当前生产记录");
    } catch (error) {
      if (error instanceof RecordSaveError) { notify(error.message); return; }
      if (dispatched) {
        const recovered = await readCurrentRecord(record.id).catch(() => null);
        if (recovered && (recovered.videoRunId || recovered.videoSubmissionState)) updateRecord(record.id, recovered, false);
        else if (error.status >= 400 && error.status < 500 && error.status !== 408 && error.payload?.code !== "DIGITAL_HUMAN_SUBMISSION_UNCERTAIN") updateRecord(record.id, { status: "failed", errorStage: "video", error: error.message, videoSubmissionState: "rejected", videoTaskStatus: "SUBMIT_FAILED" });
        else updateRecord(record.id, { status: "video-generating", videoSubmissionId: submissionId, videoSubmissionState: "uncertain", videoTaskStatus: "UNKNOWN", error: "" });
        notify("已保留当前记录，请查询任务状态；不会自动重新生成。");
      } else { updateRecord(record.id, { status: "failed", errorStage: "video", error: error.message }); notify(error.message); }
    } finally { busyRef.current = false; setBusy(false); }
  }
  async function refreshVideo(record, silent = false) {
    if (refreshing.current.has(record.id) || deletedIds.current.has(record.id)) return;
    refreshing.current.add(record.id);
    setQueryStates(current => ({ ...current, [record.id]: { loading: true } }));
    try {
      await persistenceQueue.current.flush(record.id);
      const latest = await readCurrentRecord(record.id);
      if (latest.status === "completed" && latest.videoUrl) updateRecord(record.id, latest, false);
      else if (latest.videoRunId) {
        const run = await apiRequest(`/api/video-runs/${encodeURIComponent(latest.videoRunId)}/refresh`, { method: "POST", timeoutMs: 30000 });
        updateRecord(record.id, { ...latest, ...digitalHumanVideoPatch(run) }, false);
        // Read the same archived source that history uses, including local media.
        const archived = await readCurrentRecord(record.id);
        updateRecord(record.id, archived, false);
      } else if (!["submitting", "uncertain"].includes(record.videoSubmissionState)) updateRecord(record.id, latest, false);
      if (!silent) notify(recordsRef.current.find(item => item.id === record.id)?.status === "completed" ? "数字人口播视频已完成" : "已查询任务状态，未重新生成");
      setQueryStates(current => ({ ...current, [record.id]: { loading: false } }));
    } catch (error) {
      setQueryStates(current => ({ ...current, [record.id]: { loading: false, error: error.message } }));
      if (!silent) notify(error instanceof RecordSaveError ? error.message : "暂时无法确认任务状态，请稍后重新查询，不要重复生成。");
    } finally { refreshing.current.delete(record.id); }
  }
  const runningVideoKey = records.filter((record) => record.status === "video-generating" && record.videoRunId).map((record) => `${record.id}:${record.videoRunId}`).join("|");
  useEffect(() => {
    if (!runningVideoKey) return undefined;
    const timer = window.setInterval(() => recordsRef.current.filter((record) => record.status === "video-generating" && record.videoRunId).forEach((record) => refreshVideo(record, true)), 15000);
    return () => window.clearInterval(timer);
  }, [runningVideoKey]);
  function updateRules(id, patch) {
    const record = recordsRef.current.find(item => item.id === id);
    if (!record || busyRef.current) return;
    updateRecord(id, { rules: normalizeRules({ ...record.rules, ...patch }), actionScript: null, scenes: defaultScenes(record.settings.storyboardDuration, { ...record.rules, ...patch }), storyboardPrompt: "", videoPrompt: "" });
  }
  async function editInputs(record) {
    setScript(record.script || ""); setSettings({ ...DEFAULT_SETTINGS, ...record.settings });
    try { setAvatar({ name: record.avatarName || "人物图.png", type: record.avatarType || "image/png", size: record.avatarSize, dataUrl: await ensureDataUrl(record.avatarUrl) }); setActiveRecordId(null); notify("人物、口播稿和生成参数已带回创建区"); }
    catch (error) { setActiveRecordId(null); notify(`${error.message}，请重新选择人物图`); }
  }
  function returnToRules(record) { updateRecord(record.id, { status: "rules-review", previousStoryboardUrl: record.storyboardUrl, storyboardUrl: "", imageRunId: null, actionScript: null, storyboardPrompt: "", videoPrompt: "" }); notify("演绎规则已重新开放，确认后会重新设计动作脚本与分镜"); }
  async function retry(record, stage) { if (stage === "analysis") return editInputs(record); if (stage === "video") return startVideo(record); return generateStoryboard(record); }
  async function deleteRecord(record, { deleteLocalFiles = false } = {}) {
    if (!record || record.sample || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      await persistenceQueue.current.flush(record.id).catch(() => {});
      await apiRequest(`/api/digital-human-records/${encodeURIComponent(record.id)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
      deletedIds.current.add(record.id);
      persistenceQueue.current.remove(record.id);
      delete pendingSaves.current[record.id]; storePendingSaves();
      commitRecords((current) => current.filter((item) => item.id !== record.id));
      setActiveRecordId(null);
      notify("口播生产记录已删除，账单与审计保留，不退还积分");
    } catch (error) { notify(error.message); throw error; } finally { busyRef.current = false; setBusy(false); }
  }
  return <div className="dh-workspace video-business-workspace">{activeRecord ? <DetailPage record={activeRecord} count={records.length} back={() => { setActiveRecordId(null); setInspiration(false); }} editInputs={editInputs} updateRules={updateRules} confirmRules={generateStoryboard} confirmStoryboard={startVideo} retry={retry} returnToRules={returnToRules} refreshVideo={refreshVideo} deleteRecord={deleteRecord} busy={busy} saveState={saveStates[activeRecord.id]} retrySave={retrySave} queryState={queryStates[activeRecord.id]}/> : <><div className="dh-create-column"><VideoWorkspaceHeading as="header" className="dh-intro-card" intro icon={Mic2} title="数字人口播" description="确认规则 → 审核分镜 → 生成视频"/><CreatePanel avatar={avatar} setAvatar={setAvatar} script={script} setScript={setScript} settings={settings} setSettings={setSettings} busy={busy || historyLoading} submit={analyzeAndCreateRecord} notify={notify}/></div><RecordsList records={records} openRecord={setActiveRecordId} inspiration={inspiration} setInspiration={setInspiration} filter={historyFilter} setFilter={setHistoryFilter}/></>}</div>;
}
