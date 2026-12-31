#!/usr/bin/env node
// Local comparison preview, including video seeking and correct caption/media types.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8' };
const secHeaders = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' };
let port = 4280;
const server = createServer(async (req, res) => {
  try {
    const host = String(req.headers.host ?? '').toLowerCase();
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) { res.writeHead(403, secHeaders).end(); return; }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, secHeaders).end(); return; }
    const name = decodeURIComponent(new URL(req.url, `http://127.0.0.1:${port}`).pathname);
    if (name.includes('\0') || name.includes('\\')) { res.writeHead(403, secHeaders).end(); return; }
    const candidate = path.resolve(root, `.${name.endsWith('/') ? `${name}index.html` : name}`);
    if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) { res.writeHead(403, secHeaders).end(); return; }
    const file = await realpath(candidate);
    if (!file.startsWith(`${root}${path.sep}`)) { res.writeHead(403, secHeaders).end(); return; }
    const info = await stat(file);
    if (!info.isFile()) { res.writeHead(404, secHeaders).end(); return; }
    const headers = { ...secHeaders, 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
    const range = req.headers.range;
    let start = 0, end = info.size - 1, status = 200;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end(); return; }
      start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
      end = match[1] && match[2] ? Math.min(end, Number(match[2])) : end;
      if (start > end || start >= info.size) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end(); return; }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
    }
    headers['Content-Length'] = Math.max(0, end - start + 1);
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || !info.size) res.end();
    else createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
  } catch { res.writeHead(404, secHeaders).end('Not found'); }
});
server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE' || ++port > 4290) throw error;
  server.listen(port, '127.0.0.1');
});
server.on('listening', () => console.log(`Office alternatives: http://127.0.0.1:${port}/alternative/`));
server.listen(port, '127.0.0.1');
