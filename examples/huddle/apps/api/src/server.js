// Huddle 개발 서버: API + 웹 정적 파일을 한 포트에서 제공한다.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './routes.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const STATIC_DIRS = {
  '/shared/': join(ROOT, 'packages', 'shared', 'src'),
  '/': join(ROOT, 'apps', 'web', 'public'),
};
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const PORT = Number(process.env.PORT ?? 4000);

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (await handleApi(req, res, url)) return;
    await serveStatic(url.pathname, res);
  } catch (err) {
    console.error(err);
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

async function serveStatic(pathname, res) {
  const prefix = Object.keys(STATIC_DIRS).find((p) => pathname.startsWith(p));
  const base = STATIC_DIRS[prefix];
  let rel = pathname.slice(prefix.length) || 'index.html';
  const file = normalize(join(base, rel));
  if (!file.startsWith(base)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

server.listen(PORT, () => {
  console.log(`Huddle dev server → http://localhost:${PORT}`);
});
