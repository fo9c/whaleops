import fs from 'node:fs';
import path from 'node:path';
import { getLongVideoProject, getVideoRun, listAssetsBySource, storageInfo } from '../server/store.mjs';
import { publishRemakeInspiration } from '../server/remake-inspiration.mjs';

const projectId = process.argv[2];
if (!projectId) throw new Error('需要明确指定已完成的同款记录 ID');
const project = getLongVideoProject(projectId, null);
if (!project || !['one-click-remake', 'one-click-remake-turbo'].includes(project.workflowType)
  || project.status !== 'completed' || !project.source?.localFile || !project.videoRunId) {
  throw new Error('记录尚未完成，或缺少原视频 / 生成任务归档');
}
const run = getVideoRun(project.videoRunId);
if (run?.taskStatus !== 'SUCCEEDED') throw new Error('视频任务尚未成功');
const asset = listAssetsBySource('video', run.id).find(item => item.localFile
  && fs.existsSync(path.join(storageInfo.assetsDirectory, path.basename(item.localFile))));
if (!asset) throw new Error('成片没有可用本地归档，不会下载或重新生成');
const example = publishRemakeInspiration({
  dataDirectory: storageInfo.dataDirectory,
  sourcePath: path.join(storageInfo.longVideoDirectory, path.basename(project.source.localFile)),
  resultPath: path.join(storageInfo.assetsDirectory, path.basename(asset.localFile)),
  title: process.argv[3] || '同款效果对比',
  origin: { projectId: project.id, videoRunId: run.id, assetId: asset.id },
});
console.log(`灵感案例已保存：${example.title}（${example.id}）。原始记录与资产未改动。`);
