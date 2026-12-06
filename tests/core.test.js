import { test } from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { cleanUrl, makeQr, density, logoBox, drawQr, renderSvg, fileName, clamp, LIMITS, snapSize, fitInSquare, isSafeImageDataUrl } from '../extension/core.js';

// Minimal 2D context that rasterizes fillRect/drawImage into an RGBA buffer.
function rasterize(qr, opts) {
  const { px } = opts;
  const data = new Uint8ClampedArray(px * px * 4);
  let color = [0, 0, 0];
  const fill = (x, y, w, h, c) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      const k = (j * px + i) * 4;
      data[k] = c[0]; data[k + 1] = c[1]; data[k + 2] = c[2]; data[k + 3] = 255;
    }
  };
  const ctx = {
    set fillStyle(v) { color = v === '#fff' ? [255, 255, 255] : [0, 0, 0]; },
    fillRect: (x, y, w, h) => fill(x, y, w, h, color),
    // Worst case for scanning: the logo is a solid mid-gray block.
    drawImage: (_img, x, y, w, h) => fill(Math.round(x), Math.round(y), Math.round(w), Math.round(h), [110, 110, 110]),
  };
  drawQr(ctx, qr, opts);
  return data;
}

// Place the image on a white "poster" so margin 0 can still be scanned.
function onPoster(data, px, pad = 40) {
  const size = px + pad * 2;
  const out = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < px; y++) out.set(data.subarray(y * px * 4, (y + 1) * px * 4), ((y + pad) * size + pad) * 4);
  return { out, size };
}

function decode(qr, { px = 600, margin = 4, logo = false } = {}) {
  const data = rasterize(qr, { px, margin, logoImage: logo ? {} : null });
  const { out, size } = onPoster(data, px);
  return jsQR(out, size, size)?.data ?? null;
}

test('cleanUrl: YouTube links become youtu.be/ID', () => {
  assert.equal(cleanUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=abc&list=PL1&index=2'), 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(cleanUrl('https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share'), 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(cleanUrl('https://youtube.com/shorts/abcDEF12345?si=x'), 'https://youtu.be/abcDEF12345');
  assert.equal(cleanUrl('https://www.youtube.com/live/abcDEF12345'), 'https://youtu.be/abcDEF12345');
  assert.equal(cleanUrl('https://youtu.be/dQw4w9WgXcQ?si=tracking&t=10'), 'https://youtu.be/dQw4w9WgXcQ');
});

test('cleanUrl: other YouTube pages keep meaningful params', () => {
  assert.equal(cleanUrl('https://www.youtube.com/playlist?list=PLabc&si=x'), 'https://youtube.com/playlist?list=PLabc');
  assert.equal(cleanUrl('https://www.youtube.com/@channel/videos'), 'https://youtube.com/@channel/videos');
});

test('cleanUrl: GitHub drops fragment, tab param and trailing slash', () => {
  assert.equal(cleanUrl('https://github.com/user/project#readme'), 'https://github.com/user/project');
  assert.equal(cleanUrl('https://github.com/user/project/?tab=readme-ov-file'), 'https://github.com/user/project');
  assert.equal(cleanUrl('https://github.com/user/project/issues?q=is%3Aopen'), 'https://github.com/user/project/issues?q=is%3Aopen');
});

test('cleanUrl: generic tracking params, www and trailing slash', () => {
  assert.equal(cleanUrl('https://www.example.com/a/b/?utm_source=x&utm_medium=y&id=5&fbclid=z'), 'https://example.com/a/b?id=5');
  assert.equal(cleanUrl('https://example.com/'), 'https://example.com');
  assert.equal(cleanUrl('http://example.com:8080/x?q=a%20b#sec'), 'http://example.com:8080/x?q=a%20b#sec');
});

test('cleanUrl: non-web text is returned trimmed and unchanged', () => {
  assert.equal(cleanUrl('  chrome://extensions  '), 'chrome://extensions');
  assert.equal(cleanUrl('hello world'), 'hello world');
});

test('makeQr: no logo uses the fewest modules', () => {
  assert.equal(makeQr('https://youtu.be/dQw4w9WgXcQ', false).size, 25);
  assert.equal(makeQr('https://github.com/username/project-name', false).size, 29);
});

test('makeQr: logo forces high error correction (more modules)', () => {
  assert.equal(makeQr('https://youtu.be/dQw4w9WgXcQ', true).size, 33);
  assert.equal(makeQr('https://github.com/username/project-name', true).size, 37);
});

test('makeQr: data too long throws RangeError', () => {
  assert.throws(() => makeQr('https://x.com/' + 'a'.repeat(3000), false), RangeError);
});

test('density labels', () => {
  assert.equal(density(25).level, 'great');
  assert.equal(density(29).level, 'great');
  assert.equal(density(33).level, 'good');
  assert.equal(density(41).level, 'dense');
});

test('logoBox is odd-sized, centered and at most ~8% of the area', () => {
  for (let v = 1; v <= 40; v++) {
    const n = 17 + 4 * v;
    const { start, side } = logoBox(n);
    assert.equal(side % 2, 1);
    assert.equal(start * 2 + side, n);
    assert.ok((side * side) / (n * n) <= 0.081, `version ${v}: ${side}/${n}`);
  }
});

const SAMPLES = [
  'https://youtu.be/dQw4w9WgXcQ',
  'https://github.com/username/project-name',
  'https://github.com/some-organization/a-much-longer-repository-name/tree/main/docs',
  'https://example.com/products/2026/winter-collection/item?id=123456789&color=blue',
];

test('generated codes decode — no logo, margins 4 and 0, sizes 128..1024', () => {
  for (const text of SAMPLES) {
    const qr = makeQr(text, false);
    for (const margin of [4, 0]) for (const px of [128, 300, 1024]) {
      assert.equal(decode(qr, { px, margin }), text, `${text} margin=${margin} px=${px}`);
    }
  }
});

test('generated codes decode with the logo area covered', () => {
  for (const text of SAMPLES) {
    const qr = makeQr(text, true);
    for (const px of [300, 1024]) {
      assert.equal(decode(qr, { px, margin: 4, logo: true }), text, `${text} px=${px}`);
    }
  }
});

test('drawQr snaps module edges to whole pixels (pure black/white)', () => {
  const qr = makeQr('https://youtu.be/dQw4w9WgXcQ', false);
  const data = rasterize(qr, { px: 333, margin: 4 });
  for (let i = 0; i < data.length; i += 4) assert.ok(data[i] === 0 || data[i] === 255);
});

test('renderSvg: viewBox includes margin, size attributes only when exporting', () => {
  const qr = makeQr('https://youtu.be/dQw4w9WgXcQ', false);
  const preview = renderSvg(qr, { margin: 4 });
  assert.match(preview, /viewBox="0 0 33 33"/);
  assert.doesNotMatch(preview, /width="\d+" height="\d+" shape/);
  assert.match(renderSvg(qr, { margin: 2, px: 1024 }), /viewBox="0 0 29 29" width="1024" height="1024"/);
});

test('renderSvg embeds the built-in logo as vectors', () => {
  const qr = makeQr('https://youtu.be/dQw4w9WgXcQ', true);
  const svg = renderSvg(qr, { margin: 4, logo: { builtin: 'youtube' } });
  assert.match(svg, /fill="#FF0000"/);
  assert.doesNotMatch(svg, /<image/);
});

test('fileName and clamp', () => {
  assert.equal(fileName('https://www.github.com/a/b', 'png'), 'qr-github.com.png');
  assert.equal(fileName('not a url', 'svg'), 'qr-link.svg');
  assert.equal(clamp('99', LIMITS.margin, 4), 10);
  assert.equal(clamp('abc', LIMITS.margin, 4), 4);
  assert.equal(clamp('-3', LIMITS.margin, 4), 0);
});

test('fitInSquare keeps the aspect ratio and centers', () => {
  assert.deepEqual(fitInSquare({ naturalWidth: 200, naturalHeight: 100 }, 10, 50), { x: 10, y: 22.5, w: 50, h: 25 });
  assert.deepEqual(fitInSquare({ naturalWidth: 50, naturalHeight: 100 }, 0, 40), { x: 10, y: 0, w: 20, h: 40 });
  assert.deepEqual(fitInSquare({}, 0, 40), { x: 0, y: 0, w: 40, h: 40 });
});

test('isSafeImageDataUrl only accepts base64 image data URLs', () => {
  assert.ok(isSafeImageDataUrl('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(isSafeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='));
  assert.ok(!isSafeImageDataUrl('data:image/png;base64,abc" onload="x'));
  assert.ok(!isSafeImageDataUrl('data:text/html;base64,PGI+'));
  assert.ok(!isSafeImageDataUrl('https://example.com/logo.png'));
  assert.ok(!isSafeImageDataUrl(null));
});

test('uploaded logo goes into the SVG as an <image>', () => {
  const qr = makeQr('https://my.site/x', true);
  const svg = renderSvg(qr, { margin: 4, logo: { href: 'data:image/png;base64,AAAA' } });
  assert.match(svg, /<image [^>]*href="data:image\/png;base64,AAAA"\/>/);
});

test('snapSize maps any old number to the nearest offered size', () => {
  assert.equal(snapSize(1024), 1024);
  assert.equal(snapSize(700), 512);
  assert.equal(snapSize(777), 1024);
  assert.equal(snapSize(800), 1024);
  assert.equal(snapSize(128), 512);
  assert.equal(snapSize(99999), 4096);
  assert.equal(snapSize(undefined), 1024);
  assert.equal(snapSize('abc'), 1024);
});
