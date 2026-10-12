// Presentation-only feedback. Never changes task state, retries, or billing.
const WAITING_STATUSES = new Set(["SUBMITTING", "PENDING", "RUNNING"]);
const FAILED_STATUSES = new Set(["FAILED", "SUBMIT_FAILED"]);
const ERROR_KEYS = [
  "errorCode", "errorMessage", "code", "message", "internal_name", "name", "type",
  "error", "errors", "response", "output", "data", "details", "detail", "body", "cause",
];
const MAX_ERROR_TEXT = 32_000;

function feedback(kind, title, summary, advice, tone, state) {
  return { kind, title, summary, advice, tone, state };
}

function errorEvidence(run) {
  const queue = [run?.errorCode, run?.errorMessage, run?.error, run?.response]
    .map((value) => ({ value, depth: 0 }));
  const seen = new Set();
  const parts = [];
  let remaining = MAX_ERROR_TEXT;
  let visited = 0;
  while (queue.length && remaining > 0 && visited < 80) {
    const { value, depth } = queue.shift();
    visited += 1;
    if (typeof value === "string") {
      const part = value.slice(0, Math.min(12_000, remaining));
      // URLs may contain misleading filenames or signed credentials. Neither is evidence.
      parts.push(part.replace(/(?:https?|ftp):\/\/[^\s"'<>]+/gi, "[素材链接]"));
      remaining -= part.length;
      if (depth < 6) {
        const start = part.indexOf("{");
        const end = part.lastIndexOf("}");
        if (start >= 0 && end > start) {
          try { queue.push({ value: JSON.parse(part.slice(start, end + 1)), depth: depth + 1 }); }
          catch { /* Malformed diagnostics still remain usable plain-text evidence. */ }
        }
      }
    } else if (value && typeof value === "object" && depth < 6 && !seen.has(value)) {
      seen.add(value);
      if (Array.isArray(value)) {
        for (const item of value.slice(0, 8)) queue.push({ value: item, depth: depth + 1 });
      } else {
        for (const key of ERROR_KEYS) {
          if (Object.hasOwn(value, key)) queue.push({ value: value[key], depth: depth + 1 });
        }
      }
    }
  }
  return parts.join("\n");
}

function dimensions(text, prefix) {
  const result = text.match(new RegExp(`(?:${prefix})[\\s\\S]{0,40}?(\\d{1,5})\\s*[x×*]\\s*(\\d{1,5})(?!\\d)`, "i"));
  if (!result) return null;
  const width = Number(result[1]);
  const height = Number(result[2]);
  return width > 0 && height > 0 ? { width, height } : null;
}

function pair(value) {
  return `${value.width}×${value.height}`;
}

function failedFeedback(run) {
  const text = errorEvidence(run);
  const imageMentioned = /\b(?:image|picture)\b|Image(?:Resolution|Size|Dimension|Format)|图片|图像|参考图/i.test(text);
  const dimensionMentioned = /resolution|dimensions?|\bwidth\b|\bheight\b|pixels?|分辨率|像素|宽度|高度|\d\s*[x×]\s*\d/i.test(text);
  const minimum = dimensions(text, "at\\s+least|minimum|no\\s+less\\s+than|not\\s+less\\s+than|至少|最低|最小|不小于");
  const maximum = dimensions(text, "at\\s+most|maximum|must\\s+not\\s+exceed|no\\s+larger\\s+than|最多|最大|不得超过|不能超过");
  const actual = dimensions(text, "\\bgot\\b|actual|received|当前|实际|尺寸为");
  const failed = (kind, title, summary, advice, tone = "warning") => feedback(kind, title, summary, advice, tone, "failed");

  if (/DataInspectionFailed|ContentModeration|ContentPolicyViolation|inappropriate\s+content|content\s+(?:safety|policy|moderation)|内容.{0,16}(?:审核|违规|安全)|(?:素材|提示词).{0,16}未通过审核/i.test(text)) {
    return failed("content_review", "内容未通过审核", "提示词、参考素材或生成结果未通过模型服务的内容审核。", "检查提示词和素材中的敏感内容，调整后再提交；现有信息不能确定具体被拒绝的片段。");
  }

  if (imageMentioned && dimensionMentioned) {
    if (minimum && actual && (actual.width < minimum.width || actual.height < minimum.height)) {
      return failed("image_too_small", "参考图片尺寸不足", `参考图片实际为 ${pair(actual)} 像素，要求宽至少 ${minimum.width}、高至少 ${minimum.height} 像素（最低 ${pair(minimum)}）。`, "请上传更高清的原图，或按原比例放大到宽、高都符合要求；输出视频的画质设置不能替代输入图片尺寸。");
    }
    if (maximum && actual && (actual.width > maximum.width || actual.height > maximum.height)) {
      return failed("image_too_large", "参考图片尺寸过大", `参考图片实际为 ${pair(actual)} 像素，允许宽不超过 ${maximum.width}、高不超过 ${maximum.height} 像素。`, "请按原比例缩小图片，使宽和高都在允许范围内，再重新上传。");
    }
    if (minimum && !actual) {
      return failed("image_too_small", "参考图片尺寸不符合要求", `模型服务要求参考图片宽至少 ${minimum.width}、高至少 ${minimum.height} 像素；未返回实际尺寸。`, "请检查原图尺寸，上传更高清的原图，或等比调整到宽和高都符合要求。");
    }
    if (maximum && !actual) {
      return failed("image_too_large", "参考图片尺寸不符合要求", `模型服务要求参考图片宽不超过 ${maximum.width}、高不超过 ${maximum.height} 像素；未返回实际尺寸。`, "请检查原图尺寸，按原比例缩小到宽和高都符合要求后再上传。");
    }
    if (/invalid|unsupported|out\s+of\s+range|must\s+be|exceed|不支持|不符合|超出|必须/i.test(text)) {
      return failed("image_dimensions", "参考图片尺寸不符合要求", "参考图片的尺寸或宽高比例未通过模型服务校验。", "请检查原图的宽、高与比例，换用符合当前模式要求的原图；具体限制可在技术信息中核对。");
    }
  }

  if (/InvalidImageFormat|UnsupportedImageFormat|(?:image|picture|图片|图像).{0,80}(?:format|codec|encoding|格式|编码).{0,40}(?:invalid|unsupported|not\s+support|must\s+be|不支持|不符合|必须)|(?:unsupported|invalid).{0,30}(?:image|picture).{0,20}format/i.test(text)) {
    return failed("image_format", "参考图片格式不支持", "参考图片的文件格式或编码未通过模型服务校验。", "请将原图重新导出为当前模式支持的图片格式，再重新上传；仅修改文件后缀不能转换格式。");
  }
  if (imageMentioned && /(?:file\s*size|文件大小|\b(?:MB|MiB|KB|bytes)\b)/i.test(text) && /exceed|too\s+large|maximum|less\s+than|超出|过大|超过|不超过/i.test(text)) {
    return failed("image_file_size", "参考图片文件过大", "参考图片的文件大小超过了模型服务限制。", "请压缩或重新导出原图，在保留清晰度的同时减小文件大小，再重新上传。");
  }

  if (/ReferenceVideoDuration|InvalidVideoDuration|InvalidParameter[._]Duration|(?:reference|input|video|参考|输入|视频).{0,80}(?:duration|时长).{0,80}(?:invalid|must|between|limit|exceed|short|long|不符合|必须|超出|超过|过短|过长)/i.test(text)) {
    return failed("reference_duration", "视频时长不符合要求", "参考视频或本次请求的时长未通过模型服务校验。", "请检查参考视频与生成时长，裁剪或更换参考视频，并选择当前模式支持的时长后再提交。");
  }
  if (/Reference(?:Count|Number)|Too(?:Many|Few)(?:Images|Videos|Audios|References)|(?:number|count|数量).{0,50}(?:images?|videos?|audios?|references?|参考|图片|视频|音频).{0,50}(?:limit|exceed|maximum|must|超出|超过|必须)|(?:at\s+most|maximum|max(?:imum)?\s+number\s+of|最多|不超过)\s*\d+\s*(?:images?|videos?|audios?|references?|张|个|段)/i.test(text)) {
    return failed("reference_count", "参考素材数量不符合要求", "本次参考素材的数量或组合未通过模型服务校验。", "请检查当前调用模式需要的图片、视频或音频数量和组合，移除多余素材或补齐必需素材后再提交。");
  }
  if (/(?:video|audio|media|视频|音频|素材).{0,70}(?:format|codec|encoding|格式|编码).{0,30}(?:invalid|unsupported|not\s+support|不支持|不符合)|UnsupportedMediaFormat/i.test(text)) {
    return failed("media_format", "参考素材格式不支持", "参考视频或音频的格式、编码未通过模型服务校验。", "请按当前模式支持的格式重新导出素材并上传；仅修改文件后缀不能转换编码。");
  }

  if (/InvalidApiKey|InvalidAccessKey|AuthenticationFailed|\bUnauthorized\b|invalid\s+(?:api[ _-]?key|access[ _-]?key|token)|authentication\s+(?:failed|required)|API\s*Key.{0,20}(?:无效|错误)|身份验证失败|认证失败/i.test(text)) {
    return failed("authentication", "模型服务认证失败", "模型服务未接受当前的身份凭据，本次未产出视频。", "请联系管理员检查模型服务配置中的密钥与服务地址，再提交新的生成任务。");
  }
  if (/PermissionDenied|AccessDenied|ModelAccessDenied|permission\s+denied|not\s+authorized\s+(?:to|for)|(?:模型|服务|账号).{0,20}(?:无权限|没有权限|权限不足|未开通)/i.test(text)) {
    return failed("permission", "模型服务权限不足", "模型服务明确拒绝了当前账号对所选能力的访问。", "请联系管理员核对模型开通状态、服务区域和密钥权限，再提交。");
  }
  if (/积分.{0,8}(?:不足|不够)|insufficient\s+(?:workspace\s+)?credits/i.test(text)) {
    return failed("workspace_credits", "工作台积分不足", "工作台返回可用积分不足，本次任务未完成。", "请核对当前余额和预计积分，需要时补充积分，再决定是否重新提交。");
  }
  if (/InsufficientBalance|InsufficientQuota|QuotaExhausted|QuotaExceeded|Arrearage|balance.{0,15}(?:insufficient|exhausted)|(?:account\s+)?quota.{0,20}(?:exhausted|exceeded|insufficient)|(?:服务|账号|账户).{0,15}(?:余额不足|欠费|额度不足)|配额.{0,10}(?:耗尽|不足|超出)/i.test(text)) {
    return failed("provider_quota", "模型服务额度不足", "模型服务返回余额、可用额度或配额不足，本次未产出视频。", "请联系管理员检查模型服务的余额和配额；补充或调整后再提交。");
  }
  if (/Throttling|TooManyRequests|RequestLimitExceeded|RateLimit|rate\s+limit|too\s+many\s+requests|请求.{0,10}(?:过于频繁|频率过高)|(?:服务|接口).{0,10}限流/i.test(text)) {
    return failed("rate_limit", "模型服务请求过于频繁", "模型服务触发了请求频率或并发限制，本次未产出视频。", "请稍后再手动提交，避免连续点击生成；也可联系管理员检查并发配额。");
  }

  if (/DownloadFailed|InvalidURL|URLExpired|(?:failed|unable|cannot|can't)\s+to\s+(?:download|fetch|read|access).{0,60}(?:image|video|audio|media|url|图片|视频|音频|素材|链接)|(?:download|fetch|read|access|下载|读取|访问).{0,70}(?:image|video|audio|media|url|图片|视频|音频|素材|链接).{0,60}(?:failed|unable|expired|not\s+found|unreachable|失败|过期|不存在|无法)|(?:image|video|audio|media|url|素材|链接).{0,60}(?:unreachable|expired|not\s+accessible|无法读取|无法访问|已过期|读取失败|下载失败)/i.test(text)) {
    return failed("media_access", "参考素材读取失败", "模型服务未能读取本次参考素材，可能是素材链接失效或素材无法访问。", "请在当前页面重新上传原始素材，确认上传完成后再提交；保留错误记录供管理员排查。");
  }
  if (/ModelNotFound|UnsupportedModel|model.{0,30}(?:not\s+found|not\s+supported|unavailable)|模型.{0,20}(?:不存在|不支持|不可用)/i.test(text)) {
    return failed("model_unavailable", "所选模型暂不可用", "模型服务返回所选模型不存在、不受支持或当前不可用。", "请联系管理员核对模型配置与服务区域，再提交。");
  }
  if (/Internal(?:Server)?Error|ServiceUnavailable|GatewayTimeout|SystemError|server\s+error|service\s+unavailable|timed?\s*out|\btimeout\b|ECONNRESET|ETIMEDOUT|network\s+error|fetch\s+failed|服务.{0,15}(?:暂时异常|不可用|繁忙)|请求超时|网络连接失败/i.test(text)) {
    return failed("service_unavailable", "模型服务暂时异常", "模型服务或连接出现暂时异常，本次未能完成生成。", "请先保留此记录，稍后再决定是否手动重新生成；若重复发生，请联系管理员查看技术信息。");
  }
  if (/InvalidParameter|InvalidRequest|BadRequest|invalid\s+parameter|parameter.{0,25}(?:invalid|unsupported|not\s+support)|参数.{0,15}(?:无效|不支持|不符合|错误)/i.test(text)) {
    return failed("invalid_parameters", "生成参数不符合要求", "模型服务未接受本次生成参数，现有信息不足以定位具体字段。", "请在详情中核对技术信息、调用模式与参考素材，修正后再提交，避免重复提交相同参数。");
  }
  return failed("unclassified", "任务未完成", "模型服务返回失败，但现有信息不足以确认具体原因。", "请保留记录，在详情中查看技术信息并联系管理员排查，确认原因后再决定是否重新生成。", "danger");
}

/**
 * Describe a task placeholder or problem without inferring failure from stale errors.
 * SUCCEEDED means this caller has no usable output; completed media uses its normal card.
 */
export function videoTaskFeedback(run, { queryError } = {}) {
  const status = String(run?.taskStatus || "UNKNOWN").toUpperCase();
  if (FAILED_STATUSES.has(status)) return failedFeedback(run);
  if (status === "CANCELED" || status === "CANCELLED") {
    return feedback("canceled", "任务已取消", "此任务已取消，未返回可播放的视频。", "如需继续，请检查素材和参数后手动发起新任务。", "neutral", "canceled");
  }
  if (status === "SUCCEEDED") {
    return feedback("missing_output", "作品加载异常", "任务已完成，但当前未能获取可播放的视频作品。", "请重新查询此任务或联系管理员检查作品归档，不必立即重新生成。", "warning", "missing_output");
  }
  if (queryError) {
    return feedback("query_error", "任务状态查询异常", "暂时无法获取最新任务状态，不能据此判断生成失败。", "请重新查询或等待后续状态更新，不要重复提交生成。", "warning", "query_error");
  }
  if (WAITING_STATUSES.has(status)) {
    const summary = {
      SUBMITTING: "正在提交生成任务。",
      PENDING: "任务已提交，正在等待模型服务处理。",
      RUNNING: "模型服务正在生成视频。",
    }[status];
    return feedback("waiting", "生成中", summary, "", "neutral", "waiting");
  }
  return feedback("unknown", "任务状态待确认", "模型服务尚未返回可确认的任务状态，不能判断为生成失败。", "请重新查询任务状态，保留当前记录，避免重复提交生成。", "warning", "unknown");
}
