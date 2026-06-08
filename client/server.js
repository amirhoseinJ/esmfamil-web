import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadDotEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const [key, ...rest] = trimmed.split('=');
    if (!key) continue;
    const value = rest.join('=').trim();
    if (value && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();

const port = Number(process.env.PORT || process.env.CLIENT_PORT || 3232);
const publicDir = path.join(__dirname, 'public');
const sharedDir = path.resolve(__dirname, '../shared');
const apiOrigin = process.env.API_ORIGIN || '';
const localApiOrigin = `http://localhost:${process.env.API_PORT || 3233}`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  const nonCacheable = new Set(['.html', '.js', '.css', '.ttf', '.woff', '.woff2']);
  if (nonCacheable.has(ext)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  }
  fs.createReadStream(filePath).pipe(res);
}

function safeResolve(base, requestPath) {
  const resolved = path.resolve(base, `.${requestPath}`);
  if (!resolved.startsWith(base)) return null;
  return resolved;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/app-config.js') {
    const servedFromLocalhost = ['localhost', '127.0.0.1'].includes(url.hostname);
    const configuredApiIsLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(apiOrigin);
    const effectiveApiOrigin = servedFromLocalhost && !configuredApiIsLocal ? localApiOrigin : apiOrigin;
    const payload = `window.__ESMFAMIL_CONFIG__ = ${JSON.stringify({ apiOrigin: effectiveApiOrigin })};`;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(payload);
    return;
  }

  if (pathname.startsWith('/shared/')) {
    const target = safeResolve(sharedDir, pathname.replace(/^\/shared/, ''));
    if (target && fs.existsSync(target) && fs.statSync(target).isFile()) {
      sendFile(res, target);
      return;
    }
    res.statusCode = 404;
    res.end('Not found');
    return;
  }

  const assetTarget = safeResolve(publicDir, pathname);
  if (assetTarget && fs.existsSync(assetTarget) && fs.statSync(assetTarget).isFile()) {
    sendFile(res, assetTarget);
    return;
  }

  const indexFile = path.join(publicDir, 'index.html');
  sendFile(res, indexFile);
});

server.listen(port, '0.0.0.0', () => {
  console.log(`esmfamil frontend listening on http://0.0.0.0:${port}`);
});
