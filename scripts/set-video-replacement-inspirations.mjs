import fs from 'node:fs';
import path from 'node:path';
import { getVideoRun, listAssetsBySource, storageInfo } from '../server/store.mjs';
import { publishVideoReplacementInspirations } from '../server/video-replacement-inspiration.mjs';

const [productRunId, sceneRunId] = process.argv.slice(2);
if (!productRunId || !sceneRunId) {
  throw new Error('需要依次指定产品替换记录 ID 和场景替换记录 ID');
}

function exampleFromRun(runId, type, copy) {
  const run = getVideoRun(runId);
  if (!run || run.taskStatus !== 'SUCCEEDED' || run.mode !== 'replacement') {
    throw new Error(`${type}替换记录不存在或尚未成功`);
  }
  if (!String(run.prompt || '').includes(`替换${type === 'product' ? '产品' : '场景'}`)) {
    throw new Error(`记录 ${runId} 不是${type === 'product' ? '产品' : '场景'}替换任务`);
  }
  const source = run.inputMedia?.find(item => item.type === 'reference_video');
  const target = run.inputMedia?.find(item => item.type === 'reference_image');
  const asset = listAssetsBySource('video', run.id).find(item => item.localFile
    && fs.existsSync(path.join(storageInfo.assetsDirectory, path.basename(item.localFile))));
  if (!source?.localFile || !target?.localFile || !asset) {
    throw new Error(`记录 ${runId} 缺少本地原视频、替换素材或生成视频归档`);
  }
  return {
    ...copy,
    sourcePath: path.join(storageInfo.videoInputsDirectory, path.basename(source.localFile)),
    targetPath: path.join(storageInfo.videoInputsDirectory, path.basename(target.localFile)),
    resultPath: path.join(storageInfo.assetsDirectory, path.basename(asset.localFile)),
    origin: { videoRunId: run.id, assetId: asset.id },
  };
}

const inspiration = publishVideoReplacementInspirations({
  dataDirectory: storageInfo.dataDirectory,
  cases: {
    product: exampleFromRun(productRunId, 'product', {
      title: '车载香薰 · 产品替换',
      description: '保留原片手部动作、机位与车内光线，替换展示产品。',
      captions: { source: '原视频 · 动作与镜头参考', target: '替换素材 · 目标产品', result: '模仿视频 · 产品替换效果' },
    }),
    scene: exampleFromRun(sceneRunId, 'scene', {
      title: '室内口播 · 场景替换',
      description: '保留人物、服装与口播节奏，仅替换室内背景环境。',
      captions: { source: '原视频 · 人物与动作参考', target: '替换素材 · 目标场景', result: '模仿视频 · 场景替换效果' },
    }),
  },
});

console.log(`视频替换灵感已保存：${inspiration.id}。产品与场景案例均为独立副本，原始记录未改动。`);
