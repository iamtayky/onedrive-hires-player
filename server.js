import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = join(__dirname, 'public');
const PORT = process.env.PORT || 8080;
const CACHE_TTL_MS = Number(process.env.RESOLVE_CACHE_TTL_MS || 1000 * 60 * 30);
const MAX_SHARE_PAGE_BYTES = Number(process.env.MAX_SHARE_PAGE_BYTES || 3_000_000);
const cache = new Map();

const mimeTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml']
]);

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    log(req.method, url.pathname);

    if (url.pathname === '/healthz') return sendText(res, 200, 'ok');
    if (url.pathname === '/api/resolve') return handleResolve(url, res);
    if (url.pathname === '/api/stream') return handleStream(req, url, res);
    return serveStatic(url.pathname, res);
  } catch (error) {
    if (!res.headersSent) sendJson(res, error.status || 500, { error: error.message || 'Server error.' });
    else res.destroy(error);
  }
}).listen(PORT, () => {
  console.log(`OneDrive Hi-Res Player listening on ${PORT}`);
});

async function handleResolve(url, res) {
  const shareUrl = normalizeUserUrl(url.searchParams.get('url'));
  const directUrl = await resolveOneDriveDirectUrl(shareUrl);
  sendJson(res, 200, { directUrl, cached: cache.has(shareUrl) });
}

async function handleStream(req, url, res) {
  const shareUrl = normalizeUserUrl(url.searchParams.get('url'));
  const directUrl = await resolveOneDriveDirectUrl(shareUrl);

  const upstreamHeaders = {
    'User-Agent': 'OneDriveHiResPlayer/1.0',
    'Accept': '*/*'
  };
  if (req.headers.range) upstreamHeaders.Range = req.headers.range;

  const upstream = await fetch(directUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: upstreamHeaders
  });

  if (!upstream.ok && upstream.status !== 206) {
    throw httpError(`OneDrive returned HTTP ${upstream.status}. The shared link may have expired or permissions changed.`, upstream.status);
  }

  res.statusCode = upstream.status;
  copyHeader(upstream, res, 'content-type', 'audio/flac');
  copyHeader(upstream, res, 'content-length');
  copyHeader(upstream, res, 'content-range');
  copyHeader(upstream, res, 'accept-ranges', 'bytes');
  copyHeader(upstream, res, 'last-modified');
  copyHeader(upstream, res, 'etag');
  res.setHeader('Cache-Control', 'private, max-age=0, no-transform');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (!upstream.body) throw httpError('OneDrive response did not include a readable stream.', 502);
  Readable.fromWeb(upstream.body).pipe(res);
}

async function serveStatic(pathname, res) {
  const requested = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const safePath = normalize(requested).replace(/^([/\\])+/, '');
  const filePath = join(PUBLIC_DIR, safePath);
  if (!filePath.startsWith(PUBLIC_DIR)) throw httpError('Forbidden.', 403);

  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) throw new Error('not file');
    res.statusCode = 200;
    res.setHeader('Content-Type', mimeTypes.get(extname(filePath)) || 'application/octet-stream');
    res.setHeader('Content-Length', fileStat.size);
    res.setHeader('Cache-Control', process.env.NODE_ENV === 'production' ? 'public, max-age=3600' : 'no-store');
    createReadStream(filePath).pipe(res);
  } catch {
    const fallback = await readFile(join(PUBLIC_DIR, 'index.html'));
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(fallback);
  }
}

function normalizeUserUrl(value) {
  if (typeof value !== 'string' || !value.trim()) throw httpError('Missing ?url= parameter.', 400);
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw httpError('Invalid URL.', 400);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw httpError('Only http/https URLs are allowed.', 400);
  return parsed.toString();
}

async function resolveOneDriveDirectUrl(shareUrl) {
  const cached = cache.get(shareUrl);
  if (cached && cached.expiresAt > Date.now()) return cached.directUrl;

  const errors = [];
  const attempts = [
    () => resolveViaOneDriveShareApi(shareUrl),
    () => resolveViaSharePageHtml(shareUrl),
    () => resolveViaRedirectDownloadFlag(shareUrl)
  ];

  for (const attempt of attempts) {
    try {
      const directUrl = await attempt();
      if (directUrl) {
        cache.set(shareUrl, { directUrl, expiresAt: Date.now() + CACHE_TTL_MS });
        return directUrl;
      }
    } catch (error) {
      errors.push(error.message);
    }
  }

  throw httpError(`Could not resolve OneDrive direct download URL. Details: ${errors.join(' | ')}`, 502);
}

async function resolveViaOneDriveShareApi(shareUrl) {
  const encoded = base64UrlEncode(shareUrl);
  const apiUrl = `https://api.onedrive.com/v1.0/shares/u!${encoded}/root/content`;
  const response = await fetch(apiUrl, {
    method: 'GET',
    redirect: 'manual',
    headers: { 'User-Agent': 'OneDriveHiResPlayer/1.0' }
  });
  const location = response.headers.get('location');
  if (location) return location;
  if (response.ok && response.url && response.url !== apiUrl) return response.url;
  throw new Error(`share API returned HTTP ${response.status}`);
}

async function resolveViaSharePageHtml(shareUrl) {
  const response = await fetch(shareUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0 OneDriveHiResPlayer/1.0' }
  });
  if (!response.ok) throw new Error(`share page returned HTTP ${response.status}`);

  const reader = response.body?.getReader();
  if (!reader) throw new Error('share page had no body');

  const decoder = new TextDecoder();
  let html = '';
  let bytes = 0;
  while (bytes < MAX_SHARE_PAGE_BYTES) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    html += decoder.decode(value, { stream: true });
    const found = extractDownloadUrlFromHtml(html);
    if (found) return found;
  }
  html += decoder.decode();
  const found = extractDownloadUrlFromHtml(html);
  if (found) return found;
  throw new Error('downloadUrl not found in share page HTML');
}

async function resolveViaRedirectDownloadFlag(shareUrl) {
  const url = new URL(shareUrl);
  url.searchParams.set('download', '1');
  const response = await fetch(url.toString(), {
    method: 'GET',
    redirect: 'manual',
    headers: { 'User-Agent': 'OneDriveHiResPlayer/1.0' }
  });
  const location = response.headers.get('location');
  if (location) return location;
  throw new Error(`download flag returned HTTP ${response.status}`);
}

function extractDownloadUrlFromHtml(html) {
  const patterns = [
    /"downloadUrl"\s*:\s*"([^"]+)"/i,
    /"@content\.downloadUrl"\s*:\s*"([^"]+)"/i,
    /downloadUrl\\?"\s*:\s*\\?"([^"\\]+(?:\\.[^"\\]*)*)\\?"/i
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodePossiblyEscapedUrl(match[1]);
  }
  return null;
}

function decodePossiblyEscapedUrl(value) {
  return value
    .replace(/\\u0026/g, '&')
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"')
    .replace(/&amp;/g, '&');
}

function base64UrlEncode(input) {
  return Buffer.from(input, 'utf8').toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function copyHeader(upstream, res, name, fallback) {
  const value = upstream.headers.get(name) || fallback;
  if (value) res.setHeader(name, value);
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function sendText(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(body);
}

function httpError(message, status = 500) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function log(method, path) {
  if (process.env.NODE_ENV !== 'test') console.log(`${new Date().toISOString()} ${method} ${path}`);
}
