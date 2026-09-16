import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const videoReplacementInspirationDirectory = dataDirectory => path.join(dataDirectory, 'video-replacement-inspiration');
export const VIDEO_REPLACEMENT_INSPIRATION_TYPES = ['product', 'scene'];

const MEDIA_TYPES = {
  '.jpg': { kind: 'image', mimeType: 'image/jpeg' },
  '.jpeg': { kind: 'image', mimeType: 'image/jpeg' },
  '.png': { kind: 'image', mimeType: 'image/png' },
  '.webp': { kind: 'image', mimeType: 'image/webp' },
  '.mp4': { kind: 'video', mimeType: 'video/mp4' },
  '.mov': { kind: 'video', mimeType: 'video/quicktime' },
  '.webm': { kind: 'video', mimeType: 'video/webm' },
};

function mediaType(file) {
  return MEDIA_TYPES[path.extname(String(file || '')).toLowerCase()] || null;
}

function validateSource(file, expectedKind, label) {
  const type = mediaType(file);
  if (!type || type.kind !== expectedKind || !fs.statSync(file).isFile()) {
    throw new Error(`${label}不是可用的${expectedKind === 'video' ? '视频' : '图片'}文件`);
  }
  return type;
}

// Administrator-only local setup. Inspiration media owns independent copies so
// deleting the production task, its input archive, or generated asset cannot
// break the examples shown to other signed-in users.
export function publishVideoReplacementInspirations({ dataDirectory, cases }) {
  const directory = videoReplacementInspirationDirectory(dataDirectory);
  fs.mkdirSync(directory, { recursive: true });
  const id = crypto.randomUUID();
  const record = { id, version: 1, publishedAt: new Date().toISOString(), cases: {} };

  for (const type of VIDEO_REPLACEMENT_INSPIRATION_TYPES) {
    const example = cases?.[type];
    if (!example) throw new Error(`缺少${type}灵感案例`);
    const sources = [
      ['source', example.sourcePath, 'video', '原视频'],
      ['target', example.targetPath, 'image', '替换素材'],
      ['result', example.resultPath, 'video', '生成视频'],
    ];
    const stored = {
      type,
      title: String(example.title || `${type}替换`),
      description: String(example.description || ''),
      captions: example.captions && typeof example.captions === 'object' ? example.captions : {},
      origin: example.origin && typeof example.origin === 'object' ? example.origin : {},
    };
    for (const [role, file, expectedKind, label] of sources) {
      const detected = validateSource(file, expectedKind, label);
      const extension = path.extname(file).toLowerCase();
      const localFile = `${id}-${type}-${role}${extension}`;
      fs.copyFileSync(file, path.join(directory, localFile), fs.constants.COPYFILE_EXCL);
      stored[role] = { localFile, mimeType: detected.mimeType };
    }
    record.cases[type] = stored;
  }

  const staging = path.join(directory, `${id}.json.tmp`);
  fs.writeFileSync(staging, JSON.stringify(record, null, 2), { mode: 0o600 });
  fs.renameSync(staging, path.join(directory, 'current.json'));
  return readVideoReplacementInspirations(dataDirectory);
}

export function readVideoReplacementInspirations(dataDirectory) {
  try {
    const directory = videoReplacementInspirationDirectory(dataDirectory);
    const record = JSON.parse(fs.readFileSync(path.join(directory, 'current.json'), 'utf8'));
    if (typeof record.id !== 'string' || !/^[a-f0-9-]{36}$/.test(record.id)) return null;
    const result = { id: record.id, cases: {} };
    for (const type of VIDEO_REPLACEMENT_INSPIRATION_TYPES) {
      const example = record.cases?.[type];
      if (!example) return null;
      const restored = {
        type,
        title: String(example.title || `${type}替换`),
        description: String(example.description || ''),
        captions: example.captions && typeof example.captions === 'object' ? example.captions : {},
      };
      for (const role of ['source', 'target', 'result']) {
        const file = example[role]?.localFile;
        const detected = mediaType(file);
        const expectedKind = role === 'target' ? 'image' : 'video';
        if (typeof file !== 'string' || !file.startsWith(`${record.id}-${type}-${role}.`)
          || detected?.kind !== expectedKind || !fs.statSync(path.join(directory, file)).isFile()) return null;
        restored[role] = {
          localFile: file,
          mimeType: detected.mimeType,
          mediaPath: `/api/video-replacement/inspirations/${type}/${role}?v=${record.id}`,
        };
      }
      result.cases[type] = restored;
    }
    return result;
  } catch {
    return null;
  }
}

export function publicVideoReplacementInspirations(record) {
  if (!record) return [];
  return VIDEO_REPLACEMENT_INSPIRATION_TYPES.map(type => {
    const example = record.cases[type];
    return {
      type,
      title: example.title,
      description: example.description,
      captions: example.captions,
      sourceUrl: example.source.mediaPath,
      targetUrl: example.target.mediaPath,
      resultUrl: example.result.mediaPath,
    };
  });
}
