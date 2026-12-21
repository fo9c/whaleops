import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import {stat, realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const previewRoot = path.join(root, 'preview');
const outRoot = path.join(root, 'out');
const port = Number(process.env.WHALE_PROMO_PREVIEW_PORT || 8341);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid WHALE_PROMO_PREVIEW_PORT');
const outputs = {
  music: 'whale-ai-company-film-60s.mp4',
  silent: 'whale-ai-company-film-60s-silent.mp4',
  source: 'whale-ai-promo-source.zip',
};
const mime = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'], ['.png', 'image/png'],
  ['.mp4', 'video/mp4'], ['.zip', 'application/zip'], ['.vtt', 'text/vtt; charset=utf-8'],
  ['.srt', 'text/plain; charset=utf-8'],
]);
const previewPaths = new Set(['/index.html', '/styles.css', '/player.js', '/captions.vtt', '/assets/whale-ai-logo.png', '/assets/poster.png']);
const outputPaths = new Map(Object.values(outputs).map(name => [`/out/${name}`, name]));
outputPaths.set('/out/whale-ai-company-film.srt', 'whale-ai-company-film.srt');

function sendText(res, status, text, headers = {}) {
  res.writeHead(status, {'Content-Type': 'text/plain; charset=utf-8', ...headers});
  res.end(text);
}

async function existingFile(directory, filename) {
  const file = path.join(directory, filename);
  const resolved = await realpath(file);
  const base = await realpath(directory);
  if (!resolved.startsWith(`${base}${path.sep}`)) throw new Error('Path outside allowed directory');
  const info = await stat(resolved);
  if (!info.isFile()) throw new Error('Not a regular file');
  return {file: resolved, info};
}

async function available(filename) {
  try { return (await existingFile(outRoot, filename)).info.size > 0; }
  catch { return false; }
}

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return {start: Math.max(0, size - suffix), end: size - 1};
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return null;
  return {start, end};
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self'; media-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'");
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method not allowed', {Allow: 'GET, HEAD'});
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); }
  catch { return sendText(res, 400, 'Invalid path'); }
  if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').includes('..')) return sendText(res, 404, 'Not found');
  if (pathname === '/status.json') {
    const [music, silent, source] = await Promise.all(Object.values(outputs).map(available));
    const complete = music && silent;
    const body = JSON.stringify({music: complete, silent: complete, source});
    res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body)});
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  if (pathname === '/') pathname = '/index.html';
  let directory, filename;
  if (previewPaths.has(pathname)) { directory = previewRoot; filename = pathname.slice(1); }
  else if (outputPaths.has(pathname)) { directory = outRoot; filename = outputPaths.get(pathname); }
  else return sendText(res, 404, 'Not found');
  try {
    const {file, info} = await existingFile(directory, filename);
    let range;
    const headers = {'Content-Type': mime.get(path.extname(file)) || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache'};
    if (req.headers.range) {
      range = parseRange(req.headers.range, info.size);
      if (!range) return sendText(res, 416, 'Range not satisfiable', {'Content-Range': `bytes */${info.size}`});
      headers['Content-Range'] = `bytes ${range.start}-${range.end}/${info.size}`;
      headers['Content-Length'] = range.end - range.start + 1;
    } else headers['Content-Length'] = info.size;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file, range || {});
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch { sendText(res, 404, 'Not found'); }
});

server.on('error', error => { console.error(`Preview server error: ${error.message}`); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log(`Whale AI film preview: http://127.0.0.1:${port}/ (PID ${process.pid})`));
