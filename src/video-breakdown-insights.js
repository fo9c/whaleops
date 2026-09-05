/**
 * Local, credit-free structure inference for the video-breakdown workspace.
 *
 * This module deliberately describes its output as an estimate.  A browser
 * can reliably read media facts and sampled frames, but it must not pretend
 * that a local scan is an ASR result or that it knows hidden business data.
 * The richer object gives the result page a stable contract; an ASR/model pass
 * can replace individual fields later without changing the record shape.
 */

const REFERENCE_SOURCE_NAME = "AI做的虚拟IP，一个月卖货4000万.mp4";

// The reference walkthrough shows more than a timeline: it exposes the
// layers that turn one analysed video into a repeatable production asset.
// Keep this as structured data so the report can render the same architecture
// for the reference file and an honest "待人工补充" scaffold for any other
// upload.  These are product/workflow modules, not claims that a local frame
// scan has discovered hidden platform data.
const REFERENCE_ARCHITECTURE = {
  modules: [
    {
      id: "production",
      label: "生产层",
      summary: "把原始视频变成可定位、可编辑的拆解任务",
      items: ["原始视频", "拆解任务", "镜头时间线", "导入任务 / 工单任务"],
      application: "先保存原片事实与时间码，再把每个镜头交给学习层和人工审核。",
    },
    {
      id: "learning",
      label: "学习层",
      summary: "统一镜头、主体、动作与需求的命名",
      items: ["单帧打标", "镜头标签", "要素学习", "观察记录"],
      application: "以第一眼画面、停留画面、触发条件和口播证据为最小标注单元，避免只抄标题。",
    },
    {
      id: "sample-library",
      label: "样本库",
      summary: "承载已审核的样本与待迁移记录",
      items: ["待迁移样本", "已审核样本", "案例记录", "README / SKILL"],
      application: "只把通过审核的镜头和方法纳入可检索样本，保留来源时间码与适用条件。",
    },
    {
      id: "asset",
      label: "资产层",
      summary: "管理复刻所需的可替换素材",
      items: ["人物 / 数字人", "商品图", "场景图", "关键帧 / 证据帧"],
      application: "把必须保留的构图证据与可替换的主体素材分开归档，后续生产才能安全换素材。",
    },
    {
      id: "rules",
      label: "规则",
      summary: "明确哪些经验可以复用、哪些内容必须避开",
      items: ["必须保留", "可替换", "加分项", "不适合 / 禁止复用"],
      application: "规则与样本绑定适用范围，未经人工确认的推断、敏感数据或未授权素材不进入自动化。",
    },
    {
      id: "human-review",
      label: "人工审核",
      summary: "让 AI 初步标注回到可解释的人工决策",
      items: ["待讨论", "通过", "复议", "不符合"],
      application: "逐镜头核对主体、USP、场景与证据；审核结论回流学习层，并保留复议理由。",
    },
  ],
  applicationFlow: [
    { step: 1, label: "采集事实", detail: "读取时长、尺寸、关键帧和可用口播", output: "事实层" },
    { step: 2, label: "拆成镜头", detail: "建立连续镜头、承接范围和剧情时间码", output: "镜头时间线" },
    { step: 3, label: "单帧打标", detail: "标记主体、商品、场景、动作、USP 与触发条件", output: "学习层" },
    { step: 4, label: "人工校准", detail: "统一概念命名并选择通过、复议或不符合", output: "审核结论" },
    { step: 5, label: "沉淀回流", detail: "将通过样本与带条件规则送回后续生产", output: "可复用资产" },
  ],
};

const GENERIC_ARCHITECTURE = {
  modules: [
    {
      id: "production",
      label: "生产层",
      summary: "承载原视频、拆解任务和镜头时间线",
      items: ["原始视频", "拆解任务", "镜头时间线"],
      application: "待人工补充本条视频的生产任务与镜头承接关系。",
    },
    {
      id: "learning",
      label: "学习层",
      summary: "承载单帧打标与镜头要素学习",
      items: ["单帧打标", "镜头标签", "要素学习"],
      application: "待人工补充主体、商品、场景、动作和需求标签。",
    },
    {
      id: "sample-library",
      label: "样本库",
      summary: "保存可检索的已审核样本",
      items: ["待迁移样本", "已审核样本", "案例记录"],
      application: "完成审核后再决定是否进入独立的知识沉淀与样本库。",
    },
    {
      id: "asset",
      label: "资产层",
      summary: "管理关键帧和后续复刻素材",
      items: ["关键帧", "人物素材", "商品 / 场景素材"],
      application: "待人工确认哪些画面是证据，哪些素材可以替换。",
    },
    {
      id: "rules",
      label: "规则",
      summary: "记录复刻边界与禁止项",
      items: ["必须保留", "可替换", "待校准"],
      application: "本地扫描不会自动生成业务规则，需人工审核后补齐。",
    },
    {
      id: "human-review",
      label: "人工审核",
      summary: "确认 AI 或本地推断能否复用",
      items: ["待讨论", "通过", "复议", "不符合"],
      application: "逐镜头完成标注和审核，保留判断依据。",
    },
  ],
  applicationFlow: [
    { step: 1, label: "采集事实", detail: "本地读取视频时长、尺寸与关键帧", output: "事实层" },
    { step: 2, label: "建立时间线", detail: "按画面变化生成可编辑镜头段", output: "镜头时间线" },
    { step: 3, label: "补充标签", detail: "人工填写口播证据、主体、场景和动作", output: "学习层" },
    { step: 4, label: "审核判断", detail: "选择通过、复议或不符合并记录原因", output: "审核结论" },
    { step: 5, label: "安全复用", detail: "仅将已审核内容回流后续生产", output: "可复用资产" },
  ],
};

const REFERENCE_PROFILE = {
  id: "virtual-ip-commerce-loop",
  architecture: REFERENCE_ARCHITECTURE,
  overview: {
    coreKernel: "结果承诺 → 真人反差 → 成本与案例证据 → 细粒度拆解 → 规则回流",
    contentMechanism: [
      "先用可验证的高结果数字建立观看理由，再追问结果是怎么做出来的。",
      "用真人访谈承载案例与可信度，让数字人样片成为可核对的视觉证据。",
      "通过皮肤、服装、动作和场景变化，证明同一套能力可以批量生成不同形象。",
      "补充规模、成本和效率信息，把‘看起来很酷’转成可评估的商业价值。",
      "把成片拆成镜头、人物、商品、场景、动作和需求，说明成功不是偶然。",
      "经过单帧打标与人工校准后，把经验沉淀成样本、规则，再回流下一轮生产。",
    ],
    hook: "一个月卖货 4000 万的虚拟 IP：先给结果，再追问它是怎么做出来的。",
    emotionalDriver: "好奇（真假反差）+ 商业机会感 + 对低成本高规模的期待",
    conversionMechanism: "结果证据 → 规模/成本证明 → 方法拆解 → 企业级闭环，逐步把兴趣转成对系统能力的信任。",
  },
  narrative: [
    { key: "result-hook", label: "结果钩子", start: 0, end: 60, purpose: "用 4000 万结果和真假反差建立观看理由" },
    { key: "proof", label: "样片与证据", start: 60, end: 180, purpose: "展示数字人形象、皮肤、服装与真实感" },
    { key: "scale", label: "规模与成本", start: 180, end: 300, purpose: "用 100+ 形象、案例与单条低成本证明可复制" },
    { key: "orchestration", label: "编排与拆解", start: 300, end: 420, purpose: "展示 AI Harness、任务节点和镜头级拆分" },
    { key: "learning", label: "学习与校准", start: 420, end: 540, purpose: "单帧打标、人工校准并形成样本/规则库" },
    { key: "loop", label: "企业级闭环", start: 540, end: 598, purpose: "拆解爆款、AI 强化、沉淀复用并回流生产" },
  ],
  replication: {
    mustKeep: ["先给可验证结果，再解释方法", "真人访谈与样片/界面交替作为证据", "把镜头、人物、场景、动作和需求拆到可标注粒度", "人工校准后再回流规则库"],
    replaceable: ["数字人形象", "商品与场景", "案例数字", "平台界面与品牌视觉"],
    bonus: ["真假对比", "成本或效率量化", "前后状态对照", "可复用的命名与标签体系"],
    avoid: ["只复述结果不解释原因", "把推断数据写成真实业务数据", "跳过人工审核直接自动复用"],
    selectionReference: {
      mustHave: "能被画面直接证明的核心卖点，优先选择有前后对比或可量化结果的商品。",
      strengthen: "补充细节近景、使用动作、包装/规格与真实场景，让卖点有证据可复刻。",
      optional: "可加入成本、效率、颜色/款式变化和真人反应，作为停留与记忆点。",
      unsuitable: "只有抽象口号、无法在镜头中验证，或依赖未授权素材与敏感数据的内容。",
    },
    replicationAdvice: [
      "先复刻信息顺序与证据关系，再替换人物、商品和场景。",
      "每个镜头至少保留一个可验证的画面触发点，并在人工通过后进入样本库。",
      "将不确定的业务数字和模型推断标为待校准，不直接写入自动化规则。",
    ],
    materialChecklist: [
      { name: "真人/数字人演示片段", purpose: "承载结果、反差和可信度", required: true },
      { name: "产品图与场景图", purpose: "复刻商品、环境与构图", required: true },
      { name: "关键帧与证据帧", purpose: "核对镜头与卖点是否成立", required: true },
      { name: "口播转写", purpose: "保留真实文案与节奏", required: false },
      { name: "镜头标签表", purpose: "统一主体、动作、需求命名", required: true },
      { name: "规则/经验条目", purpose: "通过审核后回流知识沉淀", required: false },
    ],
  },
  knowledgeDraft: {
    domain: "AI 内容生产 / 电商视频",
    audience: "需要批量生产并持续优化短视频的企业团队",
    need: "降低拍摄与试错成本，同时解释爆款为什么有效",
    // Knowledge is a method for the complete source video, not a saved hook
    // or an isolated shot. Keep the dimensions explicit so the UI and future
    // automation can distinguish the whole-video logic from segment evidence.
    overallLogic: "先以结果建立观看理由，再用证据证明方法，最后把拆解与审核回流生产",
    hookPattern: "高结果数字 + 真假反差 + 追问实现方式",
    sellingPointPattern: "样片证据 + 成本/规模证明 + 细节拆解",
    stylePattern: "真人访谈承载可信度，数字人样片与界面证据交替，信息密度逐步上升",
    contentRoute: "结果证明 → 商业价值 → 方法拆解 → 人工校准 → 生产回流",
    structurePattern: "结果 → 证据 → 方法 → 拆解 → 校准 → 回流",
    reuseRule: "先让观看者相信结果，再公开可验证的过程，最后把过程沉淀成带条件的规则。",
    reuseConditions: "仅复用已核对的证据、信息顺序和镜头规则；替换主体与业务数字前需重新审核",
    applicability: "适合 AI 数字人、电商素材工厂、内容运营系统等需要规模化复用的主题。",
  },
};

const GENERIC_OVERVIEW = {
  coreKernel: "问题/结果 → 证据 → 方法拆解 → 复用建议",
  contentMechanism: "用画面变化和可验证证据推进信息，再把镜头要点整理成可审核的结构。",
  hook: "待补充：需要真实口播或人工填写开场承诺。",
  emotionalDriver: "待校准：根据口播、画面和评论反馈确认主要情绪驱动。",
  conversionMechanism: "证据建立信任，方法说明降低理解成本，行动收口负责推动下一步。",
};

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function ratio(value) {
  return Math.round(Math.max(0, Math.min(1, value)) * 1000) / 10;
}

function safeText(value, fallback = "") {
  return String(value ?? fallback).trim().slice(0, 1600);
}

function insightList(value, limit = 12, itemLimit = 320) {
  const source = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/\n+|[；;]/u)
      : [];
  return source
    .map((item) => safeText(item, "").slice(0, itemLimit))
    .filter(Boolean)
    .slice(0, limit);
}

function insightObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/**
 * Accept only the report fields that the text-model is allowed to enrich.
 * The model sees the real ASR transcript, but it cannot prove platform
 * metrics, hidden UI state, or business outcomes.  Keeping this boundary
 * explicit lets us persist useful copy/structure analysis without replacing
 * the locally measured timeline, ratios, or product workflow architecture.
 */
export function normalizeBreakdownModelAnalysis(value, durationSeconds = 0, segmentRanges = []) {
  const input = insightObject(value);
  if (!Object.keys(input).length) return null;
  const duration = Math.max(0.1, number(durationSeconds, 0.1));
  const overviewInput = insightObject(input.overview);
  const overview = {};
  ["coreKernel", "hook", "emotionalDriver", "conversionMechanism"].forEach((key) => {
    const text = safeText(overviewInput[key] ?? input[key], "");
    if (text) overview[key] = text;
  });
  const mechanism = insightList(overviewInput.contentMechanism ?? input.contentMechanism, 12, 600);
  if (mechanism.length) overview.contentMechanism = mechanism;

  const ranges = Array.isArray(segmentRanges) ? segmentRanges : [];
  const rawNarrative = Array.isArray(input.narrative) ? input.narrative : [];
  const narrative = rawNarrative.slice(0, 24).map((item, index) => {
    const raw = insightObject(item);
    const refIndex = Number(raw.segmentIndex ?? raw.segment_index ?? raw.index);
    const fallback = Number.isInteger(refIndex) && refIndex > 0
      ? ranges[refIndex - 1]
      : ranges[index];
    const rawStart = Number(raw.start ?? raw.startSeconds ?? raw.start_seconds);
    const rawEnd = Number(raw.end ?? raw.endSeconds ?? raw.end_seconds);
    const start = Number.isFinite(rawStart)
      ? Math.max(0, Math.min(duration, rawStart))
      : Number.isFinite(Number(fallback?.start)) ? Math.max(0, Math.min(duration, Number(fallback.start))) : null;
    const end = Number.isFinite(rawEnd)
      ? Math.max(start ?? 0, Math.min(duration, rawEnd))
      : Number.isFinite(Number(fallback?.end)) ? Math.max(start ?? 0, Math.min(duration, Number(fallback.end))) : null;
    const label = safeText(raw.label ?? raw.title, "");
    const purpose = safeText(raw.purpose ?? raw.detail ?? raw.summary, "");
    if (!label && !(Number.isFinite(start) && Number.isFinite(end) && end > start)) return null;
    return {
      key: safeText(raw.key, `model-stage-${index + 1}`).slice(0, 100),
      label: label || `阶段 ${index + 1}`,
      start: Number.isFinite(start) ? Math.round(start * 1000) / 1000 : 0,
      end: Number.isFinite(end) ? Math.round(end * 1000) / 1000 : 0,
      purpose: purpose || "待人工校准",
      estimated: true,
    };
  }).filter((item) => item.end > item.start || item.label);

  const replicationInput = insightObject(input.replication);
  const selectionInput = insightObject(replicationInput.selectionReference ?? input.selectionReference);
  const selectionReference = {};
  ["mustHave", "strengthen", "optional", "unsuitable"].forEach((key) => {
    const text = safeText(selectionInput[key], "");
    if (text) selectionReference[key] = text;
  });
  const replication = {};
  ["mustKeep", "replaceable", "bonus", "avoid", "replicationAdvice"].forEach((key) => {
    const list = insightList(replicationInput[key] ?? input[key], 16, 500);
    if (list.length) replication[key] = list;
  });
  const materialsSource = replicationInput.materialChecklist ?? input.materialChecklist;
  if (Array.isArray(materialsSource)) {
    const materialChecklist = materialsSource.slice(0, 20).map((item) => {
      if (typeof item === "string") return { name: safeText(item, "").slice(0, 160), purpose: "待人工补充用途", required: false };
      const raw = insightObject(item);
      const name = safeText(raw.name ?? raw.title, "").slice(0, 160);
      return name ? {
        name,
        purpose: safeText(raw.purpose ?? raw.detail, "待人工补充用途").slice(0, 500),
        required: Boolean(raw.required),
      } : null;
    }).filter(Boolean);
    if (materialChecklist.length) replication.materialChecklist = materialChecklist;
  }
  if (Object.keys(selectionReference).length) replication.selectionReference = selectionReference;

  const knowledgeInput = insightObject(input.knowledgeDraft);
  const knowledgeDraft = {};
  // These fields describe one complete video's reusable method. Keep the
  // older aliases (`reuseRule`, `applicability`, `logicPattern`) for model
  // compatibility, while normalizing the canonical names used by the
  // knowledge library.
  const knowledgeAliases = {
    domain: ["domain"],
    audience: ["audience", "targetAudience"],
    need: ["need", "painPoint"],
    overallLogic: ["overallLogic", "logicPattern", "videoLogic", "coreKernel"],
    hookPattern: ["hookPattern", "hookUse", "hookUsage"],
    sellingPointPattern: ["sellingPointPattern", "sellingPointLogic"],
    stylePattern: ["stylePattern", "visualStyle", "style", "tone"],
    contentRoute: ["contentRoute", "route", "contentStrategy"],
    structurePattern: ["structurePattern", "structure", "narrativePattern"],
    reuseRule: ["reuseRule", "reuseConditions"],
    reuseConditions: ["reuseConditions", "reuseRule", "reuseMethod"],
    applicability: ["applicability", "contentRoute"],
  };
  Object.entries(knowledgeAliases).forEach(([key, aliases]) => {
    const value = aliases
      .map((alias) => knowledgeInput[alias] ?? input[alias])
      .find((item) => String(item ?? "").trim());
    const text = safeText(value, "");
    if (text) knowledgeDraft[key] = text;
  });

  // A model often puts the one-line method in `overview.coreKernel` rather
  // than repeating it under `knowledgeDraft`. Promote it to the canonical
  // whole-video field without inventing a new claim.
  if (!knowledgeDraft.overallLogic) {
    const overviewLogic = safeText(overview.coreKernel, "");
    if (overviewLogic) knowledgeDraft.overallLogic = overviewLogic;
  }
  if (!knowledgeDraft.contentRoute && knowledgeDraft.applicability) {
    knowledgeDraft.contentRoute = knowledgeDraft.applicability;
  }
  if (!knowledgeDraft.applicability && knowledgeDraft.contentRoute) {
    knowledgeDraft.applicability = knowledgeDraft.contentRoute;
  }
  if (!knowledgeDraft.reuseConditions && knowledgeDraft.reuseRule) {
    knowledgeDraft.reuseConditions = knowledgeDraft.reuseRule;
  }
  if (!knowledgeDraft.reuseRule && knowledgeDraft.reuseConditions) {
    knowledgeDraft.reuseRule = knowledgeDraft.reuseConditions;
  }

  if (!Object.keys(overview).length && !narrative.length && !Object.keys(replication).length && !Object.keys(knowledgeDraft).length) return null;
  return {
    source: "text-model",
    generatedAt: new Date().toISOString(),
    ...(Object.keys(overview).length ? { overview } : {}),
    ...(narrative.length ? { narrative } : {}),
    ...(Object.keys(replication).length ? { replication } : {}),
    ...(Object.keys(knowledgeDraft).length ? { knowledgeDraft } : {}),
  };
}

function classifyShot(segment, index, total) {
  const text = `${segment?.title || ""} ${segment?.tag || ""} ${segment?.summary || ""}`.toLowerCase();
  if (/钩子|开场|结果|hook/.test(text) || index === 0) return "开场/结果";
  if (/证据|样片|界面|数据|案例|演示/.test(text)) return "证据/演示";
  if (/对比|前后|真假/.test(text)) return "对比";
  if (/行动|收口|cta|总结/.test(text) || index === total - 1) return "收口/总结";
  if (/拆|规则|标注|学习|知识|编排/.test(text)) return "拆解/方法";
  return "访谈/讲解";
}

const SHOT_TYPES = new Set(["开场/结果", "证据/演示", "对比", "收口/总结", "拆解/方法", "访谈/讲解"]);

function makeTable(items, totalDuration) {
  const normalizedItems = Array.isArray(items) ? items : [];
  const rawTotal = normalizedItems.reduce((sum, item) => sum + Math.max(0, number(item?.duration)), 0);
  const ratioBase = rawTotal > 0 ? rawTotal : Math.max(0.1, number(totalDuration, 0.1));
  const rows = normalizedItems.map((item) => ({
    ...item,
    duration: Math.round(number(item.duration) * 10) / 10,
    // Segment edits can temporarily overlap or leave gaps.  Ratios are
    // normalized against the rows represented in this table so the visible
    // percentages remain a coherent 100% instead of silently exceeding the
    // total video duration while a curator is editing.
    ratio: ratio(Math.max(0, number(item.duration)) / ratioBase),
    estimated: true,
  }));
  // Rounded percentages can otherwise add up to 99.9/100.1. Keep the table
  // mathematically legible by applying the rounding remainder to the largest
  // row; this is still an estimate and never changes the underlying duration.
  if (rows.length) {
    const total = rows.reduce((sum, item) => sum + Number(item.ratio || 0), 0);
    const largest = rows.reduce((index, item, candidate) => (
      Number(item.duration || 0) > Number(rows[index]?.duration || 0) ? candidate : index
    ), 0);
    const corrected = Math.round((Number(rows[largest].ratio || 0) + (100 - total)) * 10) / 10;
    rows[largest] = { ...rows[largest], ratio: Math.max(0, Math.min(100, corrected)) };
  }
  return rows;
}

const REVIEW_STATUSES = new Set(["review", "approved", "reconsider", "rejected"]);
const KEEP_LEVELS = new Set(["必须保留", "可替换", "加分", "不适合", "待校准"]);

function previousSignalFields(previous = {}) {
  const labels = previous?.labels && typeof previous.labels === "object" && !Array.isArray(previous.labels)
    ? previous.labels
    : {};
  return {
    shotType: SHOT_TYPES.has(previous?.shotType) ? previous.shotType : "",
    labels: {
      subject: safeText(labels.subject),
      product: safeText(labels.product),
      scene: safeText(labels.scene),
      action: safeText(labels.action),
      style: safeText(labels.style),
      audience: safeText(labels.audience),
      need: safeText(labels.need),
      contentModel: safeText(labels.contentModel),
    },
    replicableElements: Array.isArray(previous?.replicableElements)
      ? previous.replicableElements.map((item) => safeText(item)).filter(Boolean).slice(0, 12)
      : [],
    holdVisual: safeText(previous?.holdVisual, ""),
    trigger: safeText(previous?.trigger, ""),
    kernelLearning: safeText(previous?.kernelLearning, ""),
    keepLevel: KEEP_LEVELS.has(previous?.keepLevel) ? previous.keepLevel : "待校准",
    reviewStatus: REVIEW_STATUSES.has(previous?.reviewStatus) ? previous.reviewStatus : "review",
    reviewNote: safeText(previous?.reviewNote, ""),
  };
}

function scaleNarrative(items, duration) {
  const sourceDuration = Math.max(
    0.1,
    ...items.map((item) => number(item?.end, number(item?.start))),
  );
  const scale = duration / sourceDuration;
  return items.map((item) => {
    // Clamp after rounding as well as before it. A 1.2345-second source can
    // otherwise become a visible 1.235-second narrative end and overshoot the
    // actual media by one millisecond. Millisecond precision also keeps
    // sub-second uploads from collapsing every narrative row to 0.0.
    const clampRounded = (value) => Math.min(duration, Math.max(0, Math.round(value * 1000) / 1000));
    const start = clampRounded(Math.max(0, number(item?.start)) * scale);
    const end = Math.max(start, clampRounded(Math.max(0, number(item?.end, item?.start)) * scale));
    return { ...item, start, end, estimated: true };
  }).filter((item) => item.end > item.start || item.label);
}

function sourceBasename(value) {
  return String(value || "").trim().split(/[\\/]/u).at(-1) || "";
}

function findProfile(sourceName) {
  // The supplied MP4 is a reference for the product walkthrough, not a
  // universal template.  Never select its fixed 4000 万/AI-IP claims merely
  // because another file name or transcript happens to contain those words.
  return sourceBasename(sourceName) === REFERENCE_SOURCE_NAME ? REFERENCE_PROFILE : null;
}

/**
 * Build a persisted, editable analysis scaffold from local facts.
 * No network request and no model/token usage occur here.
 */
export function buildBreakdownInsights({
  sourceName = "",
  facts = {},
  segments = [],
  transcript = "",
  transcriptSource = "none",
  previousInsights = null,
  // `undefined` means keep a previously persisted model pass; `null` is an
  // intentional clear (used when an employee switches back to the free local
  // structure pass).
  modelInsights = undefined,
} = {}) {
  const safeSegments = Array.isArray(segments) ? segments : [];
  const duration = Math.max(
    0.1,
    number(facts?.duration, safeSegments.reduce((max, item) => Math.max(max, number(item?.end)), 0)),
  );
  const profile = findProfile(sourceName);
  const overview = profile?.overview || GENERIC_OVERVIEW;
  const architecture = profile?.architecture || GENERIC_ARCHITECTURE;
  const segmentRanges = safeSegments.map((segment, index) => ({
    index: index + 1,
    start: Math.min(duration, Math.max(0, number(segment?.start))),
    end: Math.min(duration, Math.max(0, number(segment?.end, segment?.start))),
  }));
  const modelCandidate = modelInsights === undefined ? previousInsights?.modelAnalysis : modelInsights;
  const normalizedModelAnalysis = normalizeBreakdownModelAnalysis(modelCandidate, duration, segmentRanges);
  const sortedNarrative = scaleNarrative(
    profile?.narrative || [],
    duration,
  );
  const shotTypeDurations = new Map();
  const shotTypeMembers = new Map();
  const segmentSignals = {};

  safeSegments.forEach((segment, index) => {
    const start = Math.min(duration, Math.max(0, number(segment?.start)));
    const end = Math.min(duration, Math.max(start, number(segment?.end, start)));
    const segmentId = segment?.id || `segment-${index + 1}`;
    const previous = previousInsights?.segmentSignals?.[segmentId] || {};
    const shotType = SHOT_TYPES.has(previous?.shotType)
      ? previous.shotType
      : classifyShot(segment, index, safeSegments.length);
    shotTypeDurations.set(shotType, (shotTypeDurations.get(shotType) || 0) + (end - start));
    const manual = previousSignalFields(previous);
    shotTypeMembers.set(shotType, [...(shotTypeMembers.get(shotType) || []), segmentId]);
    segmentSignals[segmentId] = {
      sampleId: String(previous.sampleId || `sample-${segmentId}`).slice(0, 120),
      shotId: segmentId,
      continuity: String(previous.continuity || "连续镜头").slice(0, 40),
      range: { start, end },
      shotType,
      tags: [shotType, segment?.tag || "待标注"].filter(Boolean).slice(0, 6),
      visualSummary: safeText(segment?.summary, "待人工补充画面内容"),
      spokenText: transcriptSource === "asr" ? safeText(segment?.summary) : "",
      textEvidence: safeText(previous.textEvidence, ""),
      firstLook: safeText(previous.firstLook, segment?.summary || "待人工补充第一眼画面"),
      holdVisual: safeText(previous.holdVisual, "待人工补充停留画面"),
      trigger: safeText(previous.trigger, "待人工补充触发条件"),
      kernelLearning: safeText(previous.kernelLearning, "待人工补充最小内核学习说明"),
      purpose: safeText(segment?.purpose, "待人工校准讲解目的"),
      evidence: {
        frameAvailable: Boolean(segment?.thumbnail),
        source: "local-keyframe-scan",
        confidence: transcriptSource === "asr" ? "medium" : "low",
        frameTime: Math.round((start + (end - start) * .35) * 10) / 10,
      },
      ...manual,
    };
  });

  const shotTypes = makeTable(
    [...shotTypeDurations.entries()].map(([label, value]) => ({
      label,
      duration: value,
      shots: shotTypeMembers.get(label) || [],
      reuse: {
        "开场/结果": "复用结果承诺与第一眼画面",
        "证据/演示": "复用界面、样片或可验证证据",
        对比: "复用前后状态或真假反差",
        "拆解/方法": "复用步骤、规则与讲解节奏",
        "收口/总结": "复用行动提示与记忆点",
        "访谈/讲解": "复用人物讲解与观点承接",
      }[label] || "待人工补充复用用途",
    })),
    duration,
  );
  const defaultSelling = profile && sortedNarrative.length
    ? sortedNarrative.map((item, index) => ({
        label: item.label,
        duration: Math.max(0, number(item.end) - number(item.start)),
        keepLevel: index < 2 ? "必须保留" : "加分",
      }))
    : [
        { label: "结果/收益", duration: duration * 0.2, keepLevel: "必须保留" },
        { label: "证据/演示", duration: duration * 0.3, keepLevel: "必须保留" },
        { label: "方法/拆解", duration: duration * 0.35, keepLevel: "加分" },
        { label: "总结/行动", duration: duration * 0.15, keepLevel: "加分" },
      ];
  const sellingPoints = makeTable(defaultSelling, duration);

  const result = {
    schemaVersion: 1,
    source: transcriptSource === "asr" ? "local-frames-plus-asr" : "local-frames-heuristic",
    estimated: true,
    analysisSource: transcriptSource === "asr" ? "asr+local-structure" : "local-frames-heuristic",
    profileId: profile?.id || "generic",
    generatedAt: new Date().toISOString(),
    overview: {
      ...overview,
      hook: transcriptSource === "asr" && transcript ? safeText(transcript).slice(0, 240) : overview.hook,
    },
    narrative: sortedNarrative.length ? sortedNarrative : safeSegments.map((segment, index) => {
      const start = Math.min(duration, Math.max(0, number(segment?.start)));
      const end = Math.min(duration, Math.max(start, number(segment?.end, start)));
      return {
        key: `segment-${index + 1}`,
        label: segment?.title || `片段 ${index + 1}`,
        start,
        end,
        purpose: safeText(segment?.purpose, "待人工校准"),
      };
    }),
    ratioTables: { sellingPoints, shotTypes },
    segmentSignals,
    // `interfaceModules` is the renderer-facing name; keep the nested
    // `architecture` object as a stable contract for API consumers and older
    // persisted records. Both contain only workflow descriptions and never
    // imply that a local scan discovered unavailable business data.
    interfaceModules: architecture.modules,
    applicationFlow: architecture.applicationFlow,
    architecture,
    replication: profile?.replication || {
      mustKeep: ["真实时间码", "可验证证据", "人工审核状态"],
      replaceable: ["人物、商品、场景和口播"],
      bonus: ["前后对比", "可量化结果"],
      avoid: ["把本地推断当成真实口播或业务数据"],
      selectionReference: {
        mustHave: "可在画面中验证的核心卖点或结果。",
        strengthen: "补充产品细节、使用动作和真实场景证据。",
        optional: "可加入前后对比、成本或效率数字。",
        unsuitable: "只有口号、无法验证或缺少授权的素材。",
      },
      replicationAdvice: [
        "先保留时间顺序和证据关系，再替换主体素材。",
        "人工通过后才将镜头和规则回流到知识沉淀。",
      ],
      materialChecklist: [
        { name: "关键帧", purpose: "核对镜头证据", required: true },
        { name: "口播转写", purpose: "保留真实文案", required: false },
        { name: "产品/场景素材", purpose: "替换主体与环境", required: true },
        { name: "审核记录", purpose: "记录复刻边界", required: true },
      ],
    },
    knowledgeDraft: profile?.knowledgeDraft || {
      domain: "待标注",
      audience: "待标注",
      need: "待人工补充",
      overallLogic: "待人工补充整条视频的内容逻辑",
      hookPattern: "待人工补充",
      sellingPointPattern: "待人工补充",
      stylePattern: "待人工补充",
      contentRoute: "待人工补充",
      structurePattern: "按时间码复用已审核片段",
      reuseRule: "只复用通过审核的片段和规则，并保留适用条件。",
      reuseConditions: "仅在素材已授权、证据已核对且人工审核通过时复用",
      applicability: "待人工评审",
    },
    grounding: {
      facts: ["时长", "尺寸", "关键帧"],
      inferred: ["镜头类型", "内容成立方式", "复刻建议", "时长占比"],
      missing: transcriptSource === "asr" ? ["人工镜头标签与审核结论"] : ["真实口播逐字稿", "人工镜头标签与审核结论"],
    },
  };

  // Merge the model pass into the measured/local report without allowing it
  // to replace the product's fixed workflow architecture or locally-derived
  // duration ratios.  This keeps the rich report useful for arbitrary uploads
  // while preserving a clear boundary between evidence and interpretation.
  if (normalizedModelAnalysis) {
    const modelReplication = normalizedModelAnalysis.replication || {};
    result.analysisSource = "asr+text-model";
    result.modelAnalysis = normalizedModelAnalysis;
    result.overview = { ...result.overview, ...(normalizedModelAnalysis.overview || {}) };
    if (Array.isArray(normalizedModelAnalysis.narrative) && normalizedModelAnalysis.narrative.length) {
      result.narrative = normalizedModelAnalysis.narrative;
      // The model narrative is tied back to the measured visual segments by
      // `segmentIndex`; use those bounded ranges for the selling-point table
      // instead of leaving arbitrary uploads on the generic 20/30/35/15 split.
      result.ratioTables = {
        ...result.ratioTables,
        sellingPoints: makeTable(normalizedModelAnalysis.narrative.map((item, index) => ({
          label: item.label || `阶段 ${index + 1}`,
          duration: Math.max(0, number(item.end) - number(item.start)),
          keepLevel: index === 0 ? "必须保留" : "加分",
        })), duration),
      };
    }
    result.replication = {
      ...result.replication,
      ...modelReplication,
      ...(modelReplication.mustKeep ? { mustKeep: modelReplication.mustKeep } : {}),
      ...(modelReplication.replaceable ? { replaceable: modelReplication.replaceable } : {}),
      ...(modelReplication.bonus ? { bonus: modelReplication.bonus } : {}),
      ...(modelReplication.avoid ? { avoid: modelReplication.avoid } : {}),
      ...(modelReplication.replicationAdvice ? { replicationAdvice: modelReplication.replicationAdvice } : {}),
      ...(modelReplication.materialChecklist ? { materialChecklist: modelReplication.materialChecklist } : {}),
      selectionReference: {
        ...(result.replication.selectionReference || {}),
        ...(modelReplication.selectionReference || {}),
      },
    };
    result.knowledgeDraft = {
      ...result.knowledgeDraft,
      ...(normalizedModelAnalysis.knowledgeDraft || {}),
    };
    result.grounding = {
      ...result.grounding,
      inferred: [...new Set([...result.grounding.inferred, "脚本钩子", "情绪驱动", "转化机制"])],
    };
  }
  return result;
}

export function getBreakdownSegmentSignal(insights, segmentId) {
  return insights?.segmentSignals?.[segmentId] || null;
}

export { KEEP_LEVELS, REVIEW_STATUSES };
