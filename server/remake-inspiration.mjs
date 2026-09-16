import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const remakeInspirationDirectory = dataDirectory => path.join(dataDirectory, 'remake-inspiration');
const mimeType = file => ({'.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm'})[path.extname(file).toLowerCase()];

// Local administrator setup only. Publish independent copies atomically; deleting
// a production record or generated asset must not remove the selected example.
export function publishRemakeInspiration({ dataDirectory, sourcePath, resultPath, title, origin = {} }) {
  for (const file of [sourcePath, resultPath]) {
    if (!mimeType(file) || !fs.statSync(file).isFile()) throw new Error('灵感案例需要两个已归档的视频文件');
  }
  const directory = remakeInspirationDirectory(dataDirectory);
  fs.mkdirSync(directory, { recursive: true });
  const id = crypto.randomUUID();
  const record = { id, title: String(title || '同款效果对比'), origin, publishedAt: new Date().toISOString() };
  for (const [role, file] of [['source', sourcePath], ['result', resultPath]]) {
    const localFile = `${id}-${role}${path.extname(file).toLowerCase()}`;
    fs.copyFileSync(file, path.join(directory, localFile), fs.constants.COPYFILE_EXCL);
    record[role] = { localFile, mimeType: mimeType(file) };
  }
  const staging = path.join(directory, `${id}.json.tmp`);
  fs.writeFileSync(staging, JSON.stringify(record, null, 2), { mode: 0o600 });
  fs.renameSync(staging, path.join(directory, 'current.json'));
  return readRemakeInspiration(dataDirectory);
}

export function readRemakeInspiration(dataDirectory) {
  try {
    const directory = remakeInspirationDirectory(dataDirectory);
    const record = JSON.parse(fs.readFileSync(path.join(directory, 'current.json'), 'utf8'));
    if (typeof record.id !== 'string' || !/^[a-f0-9-]{36}$/.test(record.id)) return null;
    for (const role of ['source', 'result']) {
      const file = record[role]?.localFile;
      if (typeof file !== 'string' || file !== `${record.id}-${role}${path.extname(file)}` || !mimeType(file)
        || !fs.statSync(path.join(directory, file)).isFile()) return null;
    }
    return {
      id: record.id, title: record.title || '同款效果对比',
      source: { localFile: record.source.localFile, mimeType: mimeType(record.source.localFile), mediaPath: `/api/one-click-remake/inspiration/${record.id}/source` },
      result: { localFile: record.result.localFile, mimeType: mimeType(record.result.localFile), mediaPath: `/api/one-click-remake/inspiration/${record.id}/result` },
    };
  } catch { return null; }
}

export function publicRemakeInspiration(record) {
  return record ? { id: record.id, title: record.title, sourceUrl: record.source.mediaPath, resultUrl: record.result.mediaPath } : null;
}
