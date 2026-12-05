// End-to-end: loads the unpacked extension in Chromium and drives popup.html.
// Run: npm run test:e2e   (needs Playwright + Chromium available to Node)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension');
// Chromium derives an unpacked extension's ID from the SHA-256 of its path.
const extId = [...createHash('sha256').update(extDir).digest('hex').slice(0, 32)]
  .map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const popupUrl = `chrome-extension://${extId}/popup.html`;

let context;
const external = [];

before(async () => {
  context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'qr-e2e-')), {
    headless: true,
    channel: 'chromium', // full Chromium: the headless shell cannot load extensions
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  context.on('request', (r) => {
    if (/^https?:/.test(r.url())) external.push(r.url());
  });
});
after(() => context?.close());

// Open the popup as a page, pretending the active tab is `tabUrl`.
async function openPopup(tabUrl) {
  const page = await context.newPage();
  await page.addInitScript((url) => {
    if (globalThis.chrome?.tabs) chrome.tabs.query = async () => [{ url }];
  }, tabUrl);
  await page.goto(popupUrl);
  await page.waitForFunction(() => document.querySelector('#preview svg') || document.querySelector('#note:not([hidden])'));
  return page;
}

function decodePng(buf) {
  const png = PNG.sync.read(buf);
  return { text: jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null, width: png.width };
}

async function downloadVia(page, selector) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  return { name: dl.suggestedFilename(), buf: fs.readFileSync(await dl.path()) };
}

test('YouTube tab: shortened link, PNG download decodes at chosen size', async () => {
  const page = await openPopup('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=abc');
  assert.equal(await page.inputValue('#url'), 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(await page.textContent('#density'), 'كثافة ممتازة · 25×25');
  assert.equal(await page.isHidden('#restore'), false);

  await page.fill('#size', '777');
  await page.dispatchEvent('#size', 'change');
  const { name, buf } = await downloadVia(page, '#png');
  assert.equal(name, 'qr-youtu.be.png');
  const { text, width } = decodePng(buf);
  assert.equal(width, 777);
  assert.equal(text, 'https://youtu.be/dQw4w9WgXcQ');
  await page.close();
});

test('restore button brings back the original URL', async () => {
  const page = await openPopup('https://github.com/user/project#readme');
  assert.equal(await page.inputValue('#url'), 'https://github.com/user/project');
  await page.click('#restore');
  assert.equal(await page.inputValue('#url'), 'https://github.com/user/project#readme');
  assert.equal(await page.isHidden('#restore'), true);
  await page.close();
});

test('settings persist across openings (size saved from previous test, margin, logo)', async () => {
  let page = await openPopup('https://github.com/user/project');
  assert.equal(await page.inputValue('#size'), '777');
  await page.fill('#margin', '2');
  await page.dispatchEvent('#margin', 'change');
  await page.check('#logo');
  await page.close();

  page = await openPopup('https://github.com/user/project');
  assert.equal(await page.inputValue('#margin'), '2');
  assert.equal(await page.isChecked('#logo'), true);
  // logo on -> high error correction -> more modules
  assert.match(await page.textContent('#density'), /33×33$/);
  assert.equal(await page.locator('#preview path[fill="#181717"]').count(), 1);
  await page.close();
});

test('logo on: PNG and SVG downloads still decode', async () => {
  const page = await openPopup('https://github.com/username/project-name');
  await page.fill('#size', '1024');
  await page.dispatchEvent('#size', 'change');

  const png = await downloadVia(page, '#png');
  assert.equal(decodePng(png.buf).text, 'https://github.com/username/project-name');

  const svg = await downloadVia(page, '#svg');
  assert.equal(svg.name, 'qr-github.com.svg');
  const markup = svg.buf.toString('utf8');
  assert.match(markup, /width="1024" height="1024"/);
  const view = await context.newPage();
  await view.setViewportSize({ width: 600, height: 600 });
  await view.setContent(`<style>*{margin:0}svg{display:block;width:600px;height:600px}</style>${markup}`);
  assert.equal(decodePng(await view.screenshot()).text, 'https://github.com/username/project-name');
  await view.close();

  await page.uncheck('#logo');
  await page.fill('#margin', '4');
  await page.dispatchEvent('#margin', 'change');
  await page.close();
});

test('other sites with logo on ask for the favicon permission instead of fetching', async () => {
  const page = await openPopup('https://example.com/');
  await page.check('#logo');
  await page.waitForSelector('#grant:not([hidden])');
  assert.match(await page.textContent('#logo-note'), /إذنك/);
  assert.match(await page.textContent('#density'), /25×25$/); // no logo drawn -> low error correction stays
  await page.uncheck('#logo');
  await page.close();
});

test('copy button puts the PNG on the clipboard', async () => {
  const page = await openPopup('https://youtu.be/dQw4w9WgXcQ');
  await page.click('#copy');
  await page.waitForFunction(() => /✓|تعذّر/.test(document.querySelector('#copy').textContent));
  assert.equal(await page.textContent('#copy'), 'تم النسخ ✓');
  await page.close();
});

test('chrome:// pages show a note and allow typing a link', async () => {
  const page = await openPopup('chrome://extensions/');
  assert.equal(await page.isVisible('#note'), true);
  assert.equal(await page.inputValue('#url'), '');
  assert.equal(await page.isDisabled('#png'), true);
  await page.fill('#url', 'https://example.com');
  assert.equal(await page.isDisabled('#png'), false);
  await page.fill('#url', 'https://example.com/' + 'x'.repeat(3000));
  assert.equal(await page.textContent('#preview'), 'الرابط طويل جداً على كود QR.');
  assert.equal(await page.isDisabled('#png'), true);
  await page.close();
});

test('no network requests were made', () => {
  assert.deepEqual(external, []);
});
