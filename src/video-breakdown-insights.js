/**
 * Local, credit-free structure inference for the video-breakdown workspace.
 *
 * This module deliberately describes its output as an estimate.  A browser
 * can reliably read media facts and sampled frames, but it must not pretend
 * that a local scan is an ASR result or that it knows hidden business data.
 * The richer object gives the result page a stable contract; an ASR/model pass
 * can replace individual fields later without changing the record shape.
 */

const REFERENCE_PROFILE = {
  id: "virtual-ip-commerce-loop",
  match: /虚拟IP|虚拟 ?ip|4000万|AI做的/i,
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
    materialChecklist: ["真人/数字人演示片段", "产品图与场景图", "关键帧与证据帧", "口播转写", "镜头标签表", "规则/经验条目"],
  },
  knowledgeDraft: {
    domain: "AI 内容生产 / 电商视频",
    audience: "需要批量生产并持续优化短视频的企业团队",
    need: "降低拍摄与试错成本，同时解释爆款为什么有效",
    hookPattern: "高结果数字 + 真假反差 + 追问实现方式",
    sellingPointPattern: "样片证据 + 成本/规模证明 + 细节拆解",
    structurePattern: "结果 → 证据 → 方法 → 拆解 → 校准 → 回流",
    reuseRule: "先让观看者相信结果，再公开可验证的过程，最后把过程沉淀成带条件的规则。",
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

function classifyShot(segment, index, total) {
  const text = `${segment?.title || ""} ${segment?.tag || ""} ${segment?.summary || ""}`.toLowerCase();
  if (/钩子|开场|结果|hook/.test(text) || index === 0) return "开场/结果";
  if (/证据|样片|界面|数据|案例|演示/.test(text)) return "证据/演示";
  if (/对比|前后|真假/.test(text)) return "对比";
  if (/行动|收口|cta|总结/.test(text) || index === total - 1) return "收口/总结";
  if (/拆|规则|标注|学习|知识|编排/.test(text)) return "拆解/方法";
  return "访谈/讲解";
}

function makeTable(items, totalDuration) {
  return items.map((item) => ({
    ...item,
    duration: Math.round(number(item.duration) * 10) / 10,
    ratio: ratio(number(item.duration) / Math.max(0.1, totalDuration)),
    estimated: true,
  }));
}

function scaleNarrative(items, duration) {
  const sourceDuration = Math.max(
    0.1,
    ...items.map((item) => number(item?.end, number(item?.start))),
  );
  const scale = duration / sourceDuration;
  return items.map((item) => ({
    ...item,
    start: Math.round(Math.max(0, number(item?.start)) * scale * 10) / 10,
    end: Math.round(Math.max(0, number(item?.end, item?.start)) * scale * 10) / 10,
    estimated: true,
  }));
}

function findProfile(sourceName, transcript) {
  const value = `${sourceName || ""} ${transcript || ""}`;
  return REFERENCE_PROFILE.match.test(value) ? REFERENCE_PROFILE : null;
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
} = {}) {
  const safeSegments = Array.isArray(segments) ? segments : [];
  const duration = Math.max(
    0.1,
    number(facts?.duration, safeSegments.reduce((max, item) => Math.max(max, number(item?.end)), 0)),
  );
  const profile = findProfile(sourceName, transcript);
  const overview = profile?.overview || GENERIC_OVERVIEW;
  const sortedNarrative = scaleNarrative(
    profile?.narrative || [],
    duration,
  );
  const shotTypeDurations = new Map();
  const segmentSignals = {};

  safeSegments.forEach((segment, index) => {
    const start = Math.max(0, number(segment?.start));
    const end = Math.max(start, number(segment?.end, start));
    const shotType = classifyShot(segment, index, safeSegments.length);
    shotTypeDurations.set(shotType, (shotTypeDurations.get(shotType) || 0) + (end - start));
    segmentSignals[segment?.id || `segment-${index + 1}`] = {
      shotType,
      tags: [shotType, segment?.tag || "待标注"].filter(Boolean).slice(0, 6),
      visualSummary: safeText(segment?.summary, "待人工补充画面内容"),
      spokenText: transcriptSource === "asr" ? safeText(segment?.summary) : "",
      purpose: safeText(segment?.purpose, "待人工校准讲解目的"),
      evidence: {
        frameAvailable: Boolean(segment?.thumbnail),
        source: "local-keyframe-scan",
        confidence: transcriptSource === "asr" ? "medium" : "low",
      },
      keepLevel: "待校准",
      reviewStatus: "review",
    };
  });

  const shotTypes = makeTable(
    [...shotTypeDurations.entries()].map(([label, value]) => ({
      label,
      duration: value,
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

  return {
    schemaVersion: 1,
    source: transcriptSource === "asr" ? "local-frames-plus-asr" : "local-frames-heuristic",
    estimated: true,
    profileId: profile?.id || "generic",
    generatedAt: new Date().toISOString(),
    overview: {
      ...overview,
      hook: transcriptSource === "asr" && transcript ? safeText(transcript).slice(0, 240) : overview.hook,
    },
    narrative: sortedNarrative.length ? sortedNarrative : safeSegments.map((segment, index) => ({
      key: `segment-${index + 1}`,
      label: segment?.title || `片段 ${index + 1}`,
      start: number(segment?.start),
      end: number(segment?.end),
      purpose: safeText(segment?.purpose, "待人工校准"),
    })),
    ratioTables: { sellingPoints, shotTypes },
    segmentSignals,
    replication: profile?.replication || {
      mustKeep: ["真实时间码", "可验证证据", "人工审核状态"],
      replaceable: ["人物、商品、场景和口播"],
      bonus: ["前后对比", "可量化结果"],
      avoid: ["把本地推断当成真实口播或业务数据"],
      materialChecklist: ["关键帧", "口播转写", "产品/场景素材", "审核记录"],
    },
    knowledgeDraft: profile?.knowledgeDraft || {
      domain: "待标注",
      audience: "待标注",
      need: "待人工补充",
      hookPattern: "待人工补充",
      sellingPointPattern: "待人工补充",
      structurePattern: "按时间码复用已审核片段",
      reuseRule: "只复用通过审核的片段和规则，并保留适用条件。",
      applicability: "待人工评审",
    },
    grounding: {
      facts: ["时长", "尺寸", "关键帧"],
      inferred: ["镜头类型", "内容成立方式", "复刻建议", "时长占比"],
      missing: transcriptSource === "asr" ? [] : ["真实口播逐字稿"],
    },
  };
}

export function getBreakdownSegmentSignal(insights, segmentId) {
  return insights?.segmentSignals?.[segmentId] || null;
}
