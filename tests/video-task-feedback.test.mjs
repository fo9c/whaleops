import test from "node:test";
import assert from "node:assert/strict";
import { videoTaskFeedback } from "../src/video-task-feedback.mjs";

function failed(errorMessage, extras = {}) {
  return videoTaskFeedback({ taskStatus: "FAILED", errorMessage, ...extras });
}

test("截图中的图片最低尺寸失败解释实际值，不将720P解释为输入尺寸", () => {
  const run = {
    taskStatus: "FAILED",
    errorCode: "InvalidParameter",
    errorMessage: 'Error validating image resolution: {"name":"InvalidParameter","code":400,"message":"image https://example.invalid/image.png?Signature=private resolution must be at least 240x240, got 221x462","internal_name":"InvalidParameter"}',
    parameters: { resolution: "720P" },
  };
  const result = videoTaskFeedback(run);
  assert.equal(result.kind, "image_too_small");
  assert.equal(result.title, "参考图片尺寸不足");
  assert.equal(result.state, "failed");
  assert.match(result.summary, /221×462/);
  assert.match(result.summary, /240×240/);
  assert.match(result.advice, /原比例/);
  assert.doesNotMatch(result.summary, /https|Signature|private|720P|InvalidParameter/);
  assert.deepEqual(run.parameters, { resolution: "720P" });
});

test("读取常见嵌套错误对象、字符串JSON与JSON内错误，不读取请求参数", () => {
  for (const response of [
    { output: { code: "InvalidParameter", message: "image resolution must be at least 240x240, got 221x462" } },
    JSON.stringify({ error: { code: "InvalidParameter", message: "image resolution must be at least 240x240, got 221x462" } }),
    { data: { error: { details: { code: "InvalidParameter", message: "image resolution must be at least 240x240, got 221x462" } } } },
  ]) {
    assert.equal(failed("", { response }).kind, "image_too_small");
  }
  assert.equal(failed("", { parameters: { prompt: "image resolution must be at least 240x240, got 221x462" } }).kind, "unclassified");
});

test("最小和最大图片尺寸用已有数值，无实际尺寸不虚构", () => {
  assert.equal(failed("image resolution must be at most 4096x4096, got 5000x2000").kind, "image_too_large");
  assert.match(failed("image resolution must be at most 4096x4096, got 5000x2000").summary, /5000×2000/);
  const missingActual = failed("image minimum resolution 240x240");
  assert.match(missingActual.summary, /未返回实际尺寸/);
  assert.doesNotMatch(missingActual.summary, /221|462/);
  assert.equal(failed("image resolution is invalid").kind, "image_dimensions");
  assert.equal(failed("image file size must be less than 10 MB").kind, "image_file_size");
  assert.equal(failed("image format unsupported").kind, "image_format");
  assert.equal(failed("image format must be PNG or JPEG").kind, "image_format");
  assert.equal(failed("", { errorCode: "InvalidImageResolution" }).kind, "image_dimensions");
});

test("参考时长、数量与媒体格式按明确证据分类", () => {
  assert.equal(failed("reference video duration must be between 2 and 30 seconds").kind, "reference_duration");
  assert.equal(failed("at most 10 images are supported").kind, "reference_count");
  assert.equal(failed("video codec unsupported").kind, "media_format");
  assert.equal(failed("", { errorCode: "TooManyReferences" }).kind, "reference_count");
  assert.equal(failed("", { errorCode: "TooFewImages" }).kind, "reference_count");
  assert.equal(failed("", { errorCode: "InvalidParameter.Duration" }).kind, "reference_duration");
  assert.equal(failed("Failed to download input image from https://example.invalid/private.png").kind, "media_access");
});

test("常见服务问题均提供中文原因与下一步，不保证退款或自动生成", () => {
  const cases = [
    ["DataInspectionFailed", "content_review"],
    ["InvalidApiKey", "authentication"],
    ["PermissionDenied", "permission"],
    ["InsufficientBalance", "provider_quota"],
    ["Throttling", "rate_limit"],
    ["DownloadFailed", "media_access"],
    ["ModelNotFound", "model_unavailable"],
    ["ServiceUnavailable", "service_unavailable"],
    ["InvalidParameter", "invalid_parameters"],
    ["不满足积分要求：积分余额不足", "workspace_credits"],
  ];
  for (const [errorMessage, kind] of cases) {
    const result = failed(errorMessage);
    assert.equal(result.kind, kind, errorMessage);
    assert.equal(result.state, "failed");
    assert.ok(result.title && result.summary && result.advice);
    assert.doesNotMatch(JSON.stringify(result), /已退|自动退|保证退|自动重新生成|自动重试生成/);
  }
});

test("单纯400、403、未知代码不猜测具体业务原因，不暴露签名URL或JSON", () => {
  for (const response of [
    { code: 400 },
    { code: 403 },
    { code: "Forbidden" },
    { code: "ResourceNotFound" },
    { message: "https://example.invalid/Throttling.mp4?api_key=private" },
    { code: "NewProviderError", message: '{"request_id":"secret-value"}' },
  ]) {
    const result = failed("", { response });
    assert.equal(result.kind, "unclassified");
    assert.doesNotMatch(JSON.stringify(result), /https|api_key|secret-value|NewProviderError|request_id/);
  }
});

test("运行状态不会因旧的失败errorMessage误判", () => {
  for (const taskStatus of ["SUBMITTING", "PENDING", "RUNNING"]) {
    const result = videoTaskFeedback({ taskStatus, errorMessage: "InvalidApiKey" });
    assert.equal(result.state, "waiting");
    assert.equal(result.title, "生成中");
    assert.equal(result.tone, "neutral");
  }
});

test("查询异常不代表失败，真实失败和终态优先于查询异常", () => {
  const queryError = new Error("network error");
  assert.equal(videoTaskFeedback({ taskStatus: "RUNNING" }, { queryError }).state, "query_error");
  assert.equal(videoTaskFeedback({ taskStatus: "UNKNOWN" }, { queryError }).state, "query_error");
  assert.equal(videoTaskFeedback({ taskStatus: "FAILED", errorCode: "InvalidApiKey" }, { queryError }).kind, "authentication");
  assert.equal(videoTaskFeedback({ taskStatus: "SUBMIT_FAILED", errorMessage: "ServiceUnavailable" }, { queryError }).state, "failed");
  assert.equal(videoTaskFeedback({ taskStatus: "CANCELED" }, { queryError }).state, "canceled");
  assert.equal(videoTaskFeedback({ taskStatus: "SUCCEEDED" }, { queryError }).state, "missing_output");
});

test("成功缺作品、取消和未知状态不冒充生成失败", () => {
  const done = videoTaskFeedback({ taskStatus: "SUCCEEDED", errorMessage: "InvalidApiKey" });
  assert.equal(done.title, "作品加载异常");
  assert.equal(done.state, "missing_output");
  assert.equal(videoTaskFeedback({ taskStatus: "CANCELED" }).state, "canceled");
  assert.equal(videoTaskFeedback({ taskStatus: "CANCELLED" }).state, "canceled");
  assert.equal(videoTaskFeedback({ taskStatus: "UNKNOWN", errorMessage: "ServiceUnavailable" }).state, "unknown");
  assert.equal(videoTaskFeedback({ taskStatus: "NEW_PROVIDER_STATUS" }).state, "unknown");
  assert.equal(videoTaskFeedback(null).state, "unknown");
});

test("错误解析容量有界，不因循环、深层或非法JSON崩溃，不改变输入", () => {
  const response = { output: { code: "InvalidParameter", message: "image resolution must be at least 240x240, got 221x462" } };
  response.error = response;
  assert.equal(failed("", { response }).kind, "image_too_small");
  assert.equal(response.error, response);
  assert.equal(failed("{".repeat(100_000)).kind, "unclassified");
  let nested = { code: "InvalidApiKey" };
  for (let index = 0; index < 1000; index += 1) nested = { error: nested };
  assert.equal(failed("", { response: nested }).kind, "unclassified");
});
