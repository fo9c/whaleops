import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/VideoGeneration.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/video-generation.css', import.meta.url), 'utf8');
test('视频错误卡片和详情共用原因分类，不替换真实任务状态', () => {
  assert.equal(source.match(/videoTaskFeedback\(run, \{ queryError \}\)/g)?.length, 2);
  assert.match(source, /statusLabel\(run\.taskStatus\)/);
  assert.match(source, /feedback\.title/);
  assert.match(source, /feedback\.summary/);
  assert.match(source, /feedback\.advice/);
  assert.match(source, /\["missing_output", "query_error", "unknown"\]/);
  assert.match(source, /taskEntries.filter\(\(run\) => RUNNING_STATUSES.has\(run.taskStatus\)\)/);
});
test('默认折叠原始诊断，保留参数、响应和复制，键盘焦点不进入收起内容', () => {
  const details = source.slice(source.indexOf('<details className="video-task-diagnostics"'), source.indexOf('</details>', source.indexOf('<details className="video-task-diagnostics"')));
  assert.doesNotMatch(details, /\bopen[ =>]/);
  assert.match(details, /\{errorText\}/);
  assert.match(details, /JSON.stringify\(run.parameters/);
  assert.match(details, /\{responseText\}/);
  assert.match(details, /onClick=\{copyFailure\}/);
  assert.match(source, /node.closest\('details:not\(\[open\]\)'\)/);
  assert.match(source, /aria-labelledby="video-task-detail-title"/);
});
test('需处理任务停止扫光，保留正常等待动效，错误正文可换行', () => {
  assert.match(css, /\.needs-attention \.video-pending-preview::before \{ display: none; animation: none; \}/);
  assert.match(css, /video-task-explanation p[^}]*font-size: 13px[^}]*overflow-wrap: anywhere/s);
  assert.match(css, /video-task-diagnostics summary:focus-visible/);
  assert.match(css, /@media \(max-width: 800px\)/);
});
