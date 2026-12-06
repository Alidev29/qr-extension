// Pure logic: no DOM, no chrome.* — testable in Node.
import qrcodegen from './lib/qrcodegen.js';
import { LOGOS } from './logos.js';

// logoSource: 'site' (built-in / favicon) or 'custom' (uploaded in options page).
export const DEFAULTS = { size: 1024, margin: 4, logo: false, logoSource: 'site' };
export const LIMITS = { margin: [0, 10] };

// Image sizes offered as choices (px), with what each is good for.
export const SIZES = [
  { px: 512, hint: 'للشاشات والسوشال ميديا' },
  { px: 1024, hint: 'للتصاميم الرقمية' },
  { px: 2048, hint: 'للطباعة الصغيرة (فلاير)' },
  { px: 4096, hint: 'للطباعة الكبيرة (بوستر)' },
];

// Nearest offered size (older versions allowed any number).
export function snapSize(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULTS.size;
  return SIZES.reduce((best, s) => (Math.abs(s.px - n) < Math.abs(best - n) ? s.px : best), SIZES[0].px);
}

export function clamp(value, [min, max], fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

const TRACKING = /^(utm_.+|fbclid|gclid|si|ref)$/i;
const YT_WATCH_DROP = new Set(['si', 'feature', 'pp', 't', 'list', 'index']);
const YT_ID = /^[\w-]{6,}$/;

// Shorten a URL so the QR code needs as few modules as possible.
export function cleanUrl(raw) {
  const text = String(raw ?? '').trim();
  let u;
  try { u = new URL(text); } catch { return text; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return text;

  const host = u.hostname.replace(/^www\./, '');
  const bareHost = host.replace(/^m\./, '');

  if (bareHost === 'youtube.com') {
    let id = null;
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else {
      const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([^/?#]+)/);
      if (m) id = m[1];
    }
    if (id && YT_ID.test(id)) return `https://youtu.be/${id}`;
  }
  if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0];
    if (YT_ID.test(id)) return `https://youtu.be/${id}`;
  }

  let queryChanged = false;
  const drop = (key) => { u.searchParams.delete(key); queryChanged = true; };
  for (const key of [...new Set(u.searchParams.keys())]) {
    if (TRACKING.test(key)) drop(key);
    else if (bareHost === 'youtube.com' && u.pathname === '/watch' && YT_WATCH_DROP.has(key)) drop(key);
    else if (host === 'github.com' && key === 'tab') drop(key);
  }
  const query = queryChanged ? u.searchParams.toString() : u.search.slice(1);
  const hash = host === 'github.com' ? '' : u.hash;
  const path = u.pathname.replace(/\/+$/, '');
  const port = u.port ? `:${u.port}` : '';
  return `${u.protocol}//${host}${port}${path}${query ? `?${query}` : ''}${hash}`;
}

// Throws RangeError when the text is too long for any QR version.
export function makeQr(text, withLogo) {
  const { QrCode } = qrcodegen;
  return QrCode.encodeText(text, withLogo ? QrCode.Ecc.HIGH : QrCode.Ecc.LOW);
}

export function density(n) {
  if (n <= 29) return { level: 'great', label: 'كثافة ممتازة' };
  if (n <= 37) return { level: 'good', label: 'كثافة جيدة' };
  return { level: 'dense', label: 'كثيفة — حاول اختصار الرابط' };
}

// Central square (in modules, without margin) reserved for the logo.
// Odd side so it sits exactly on the module grid; area stays ≤ ~8%.
export function logoBox(n) {
  let side = Math.floor(n * 0.28);
  if (side % 2 === 0) side -= 1;
  side = Math.max(3, side);
  return { start: (n - side) / 2, side };
}

function inBox(box, x, y) {
  return box && x >= box.start && x < box.start + box.side && y >= box.start && y < box.start + box.side;
}

// Horizontal runs of dark modules: [x, y, length], skipping the logo box.
export function darkRuns(qr, box) {
  const runs = [];
  for (let y = 0; y < qr.size; y++) {
    let x = 0;
    while (x < qr.size) {
      if (qr.getModule(x, y) && !inBox(box, x, y)) {
        const x0 = x;
        while (x < qr.size && qr.getModule(x, y) && !inBox(box, x, y)) x++;
        runs.push([x0, y, x - x0]);
      } else x++;
    }
  }
  return runs;
}

// logo: null | { builtin: 'github'|'youtube' } | { href: 'data:image/png;base64,...' }
export function renderSvg(qr, { margin, logo = null, px = null }) {
  const n = qr.size;
  const total = n + margin * 2;
  const box = logo ? logoBox(n) : null;
  let d = '';
  for (const [x, y, len] of darkRuns(qr, box)) d += `M${x + margin} ${y + margin}h${len}v1h-${len}z`;
  const dims = px ? ` width="${px}" height="${px}"` : '';
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}"${dims} shape-rendering="crispEdges">`;
  out += `<rect width="${total}" height="${total}" fill="#fff"/><path fill="#000" d="${d}"/>`;
  if (box) {
    const at = box.start + margin + 1;
    const side = box.side - 2;
    if (logo.builtin) {
      const l = LOGOS[logo.builtin];
      out += `<svg x="${at}" y="${at}" width="${side}" height="${side}" viewBox="${l.viewBox}" shape-rendering="auto"><path fill="${l.fill}" d="${l.d}"/></svg>`;
    } else if (logo.href) {
      out += `<image x="${at}" y="${at}" width="${side}" height="${side}" href="${logo.href}"/>`;
    }
  }
  return out + '</svg>';
}

// Draw onto a 2D canvas context of px×px. Module edges are snapped to whole
// pixels so the output has no blurry anti-aliased edges.
export function drawQr(ctx, qr, { px, margin, logoImage = null }) {
  const n = qr.size;
  const total = n + margin * 2;
  const edge = (i) => Math.round((i * px) / total);
  const box = logoImage ? logoBox(n) : null;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = '#000';
  for (const [x, y, len] of darkRuns(qr, box)) {
    const x0 = edge(x + margin), y0 = edge(y + margin);
    ctx.fillRect(x0, y0, edge(x + margin + len) - x0, edge(y + margin + 1) - y0);
  }
  if (box) {
    const a = edge(box.start + margin + 1);
    const b = edge(box.start + margin + box.side - 1);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const { x, y, w, h } = fitInSquare(logoImage, a, b - a);
    ctx.drawImage(logoImage, x, y, w, h);
  }
}

// Fit an image inside a square without stretching, centered.
export function fitInSquare(img, at, side) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const r = Math.min(side / iw, side / ih);
  const w = iw * r, h = ih * r;
  return { x: at + (side - w) / 2, y: at + (side - h) / 2, w, h };
}

// Uploaded logos are stored as data URLs; only accept image data URLs so the
// value is always safe to put in an SVG href attribute.
export function isSafeImageDataUrl(value) {
  return typeof value === 'string' && /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(value);
}

export function fileName(text, ext) {
  let host = 'link';
  try { host = new URL(text).hostname.replace(/^www\./, '') || host; } catch { /* not a URL */ }
  return `qr-${host.replace(/[^\w.-]/g, '_')}.${ext}`;
}
