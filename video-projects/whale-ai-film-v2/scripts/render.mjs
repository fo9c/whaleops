// Render entry point.
//   node scripts/render.mjs                         → out/whale-ai-film-zh-CN.mp4
//   node scripts/render.mjs --locale=en-US          → out/whale-ai-film-en-US.mp4
//   node scripts/render.mjs --stills [--frames=30,300] [--locale=en-US] → qa/<locale>/frame-XXXX.png
//   node scripts/render.mjs --no-music              → silent render
import {bundle} from '@remotion/bundler';
import {renderMedia, renderStill, selectComposition} from '@remotion/renderer';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);

const locale = arg('locale', 'zh-CN');
const music = !flag('no-music');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browserExecutable = process.env.REMOTION_CHROME ?? (fs.existsSync(chrome) ? chrome : null);

const serveUrl = await bundle({
  entryPoint: path.join(root, 'src/index.ts'),
  publicDir: path.join(root, 'public'),
  onProgress: (p) => p === 100 && console.log('Bundle ready'),
});
const inputProps = {locale, music};
const common = {serveUrl, inputProps, browserExecutable, chromiumOptions: {gl: 'angle'}, timeoutInMilliseconds: 120000, logLevel: 'warn'};
const composition = await selectComposition({...common, id: 'WhaleAIFilm'});

if (flag('stills')) {
  const frames = arg('frames', '20,90,150,200,330,420,520,600,700,790,880,960,1060,1150,1210,1290,1380,1460,1530,1620,1700,1770')
    .split(',')
    .map(Number);
  const dir = path.join(root, 'qa', locale);
  fs.mkdirSync(dir, {recursive: true});
  for (const frame of frames) {
    const output = path.join(dir, `frame-${String(frame).padStart(4, '0')}.png`);
    await renderStill({...common, composition, frame, output, imageFormat: 'png'});
    console.log(`still ${frame} → ${path.relative(root, output)}`);
  }
} else {
  fs.mkdirSync(path.join(root, 'out'), {recursive: true});
  const output = path.join(root, 'out', `whale-ai-film-${locale}${music ? '' : '-silent'}.mp4`);
  const raw = path.join(root, 'out', `.raw-${locale}${music ? '' : '-silent'}.mp4`);
  const started = Date.now();
  let last = -1;
  await renderMedia({
    ...common,
    composition,
    codec: 'h264',
    crf: 16,
    pixelFormat: 'yuv420p',
    imageFormat: 'jpeg',
    jpegQuality: 95,
    audioCodec: 'aac',
    audioBitrate: '192k',
    concurrency: Number(arg('concurrency', '4')),
    outputLocation: raw,
    onProgress: ({progress}) => {
      const pct = Math.floor(progress * 20) * 5;
      if (pct !== last) {
        last = pct;
        console.log(`render ${pct}% · ${Math.round((Date.now() - started) / 1000)}s`);
      }
    },
  });
  // Delivery pass: broadcast-range yuv420p (Remotion's JPEG frames encode as full-range
  // yuvj420p), integrated loudness −16 LUFS / −1.5 dBTP, and faststart for web playback.
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw,
    '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '16',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
  if (music) args.push('-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
  else args.push('-an');
  args.push('-t', '60', '-movflags', '+faststart', output);
  const res = spawnSync('ffmpeg', args, {stdio: 'inherit'});
  if (res.status !== 0) throw new Error('ffmpeg delivery pass failed');
  fs.rmSync(raw);
  console.log(`done → ${path.relative(root, output)}`);
}
