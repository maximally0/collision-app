/**
 * Collision's static, private origin. No listening socket or node bridge is
 * exposed. Only GET/HEAD requests to bundled, regular files are served.
 */
const fs = require('node:fs')
const path = require('node:path')
const { Readable } = require('node:stream')

const ORIGIN = 'collision://app'
const HOME = ORIGIN + '/app/'
const REPOSITORY = 'https://github.com/maximally0/collision-app'
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "connect-src 'self' data: blob: https: http://127.0.0.1:* http://localhost:*",
  "manifest-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'none'",
].join('; ')

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.flac': 'audio/flac', '.opus': 'audio/ogg', '.md': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.vtt': 'text/vtt', '.pdf': 'application/pdf',
  '.gz': 'application/gzip',
}

function isInternal(url) {
  return url.protocol === 'collision:' && url.host === 'app' && !url.username && !url.password
}

function isReaderUrl(raw) {
  try {
    const url = new URL(raw)
    return isInternal(url) && ['/app/', '/app', '/app/index.html'].includes(url.pathname)
  } catch { return false }
}

function isRepositoryLink(raw) {
  try {
    const url = new URL(raw)
    return !url.username && !url.password && url.origin === 'https://github.com' &&
      /^\/maximally0\/collision-app(\/|$)/.test(url.pathname)
  } catch { return false }
}

function inside(root, location) {
  const relative = path.relative(root, location)
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

function resolveAsset(root, raw) {
  try {
    const url = new URL(raw)
    if (!isInternal(url)) return null
    const pathname = decodeURIComponent(url.pathname)
    const asset = pathname === '/app' || pathname === '/app/' || pathname === '/'
      ? 'app/index.html' : pathname.slice(1)
    const parts = asset.split('/')
    if (parts.some(part => !part || part.startsWith('.') || /[\x00-\x1f:\\*?"<>|]|[. ]$/.test(part))) return null
    const file = path.resolve(root, ...parts)
    return inside(root, file) ? file : null
  } catch { return null }
}

// Chromium's <audio> seeks issue a single byte range. Reject malformed, multiple
// and unsatisfiable requests explicitly rather than streaming the wrong bytes.
function byteRange(value, bytes) {
  if (!value) return { start: 0, end: bytes - 1, partial: false }
  const match = /^bytes=(\d*)-(\d*)$/.exec(value)
  if (!match || !bytes || !(match[1] || match[2])) return null
  const [left, right] = match.slice(1).map(Number)
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right)) return null
  const start = match[1] ? left : Math.max(bytes - right, 0)
  const end = match[1] && match[2] ? Math.min(bytes - 1, right) : bytes - 1
  return start <= end ? { start, end, partial: true } : null
}

function makeHandler(root) {
  // Resolve both paths with the same native API. Windows short (8.3) temp
  // directories can differ from the long form returned by async realpath.
  const base = fs.promises.realpath(root)
  return async function respond(request) {
    const canonical = await base
    const file = resolveAsset(canonical, request.url)
    if (!file) return new Response(null, { status: 404 })
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
    }

    try {
      const actual = await fs.promises.realpath(file)
      if (!inside(canonical, actual)) return new Response(null, { status: 404 })
      const info = await fs.promises.stat(actual)
      if (!info.isFile()) return new Response(null, { status: 404 })
      const range = byteRange(request.headers.get('range'), info.size)
      if (!range) {
        return new Response(null, {
          status: 416, headers: { 'Content-Range': 'bytes */' + info.size },
        })
      }
      const { start, end, partial } = range
      const headers = new Headers({
        'Content-Type': types[path.extname(actual).toLowerCase()] || 'application/octet-stream',
        'Content-Length': String(end - start + 1),
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'X-Frame-Options': 'SAMEORIGIN',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
        'Accept-Ranges': 'bytes',
      })
      if (partial) headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + info.size)
      let body = null
      if (request.method === 'GET' && info.size) {
        if (!partial && info.size <= 2 * 1024 * 1024) {
          body = await fs.promises.readFile(actual)
        } else {
          body = Readable.toWeb(fs.createReadStream(actual, { start, end, highWaterMark: 256 * 1024 }), {
            strategy: { highWaterMark: 2 },
          })
        }
      }
      return new Response(body, { status: partial ? 206 : 200, headers })
    } catch {
      return new Response(null, { status: 404 })
    }
  }
}

module.exports = { ORIGIN, HOME, REPOSITORY, CSP, isReaderUrl, isRepositoryLink, resolveAsset, byteRange, makeHandler }
