// Local preview server for the rendered films (loopback only, MP4 range requests).
//   npm run preview → http://127.0.0.1:8351/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.WHALE_FILM_PREVIEW_PORT ?? 8351);
const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg'};

// Only these locations are served: the preview page and rendered films/posters.
const resolve = (url) => {
  const p = decodeURIComponent(new URL(url, 'http://x').pathname);
  if (p === '/' || p === '/index.html') return path.join(root, 'preview/index.html');
  if (p.startsWith('/out/') && /^\/out\/\w[\w.-]*\.(mp4|png|jpg)$/.test(p)) return path.join(root, p);
  return null;
};

http
  .createServer((req, res) => {
    const file = resolve(req.url ?? '/');
    if (!file || !fs.existsSync(file)) {
      res.writeHead(404).end('Not found');
      return;
    }
    const size = fs.statSync(file).size;
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
    if (range) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        res.writeHead(416, {'Content-Range': `bytes */${size}`}).end();
        return;
      }
      res.writeHead(206, {'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes'});
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file, {start, end}).pipe(res);
      return;
    }
    res.writeHead(200, {'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes'});
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, '127.0.0.1', () => console.log(`Preview: http://127.0.0.1:${port}/  (Ctrl+C to stop)`));
