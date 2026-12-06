// Screenshot of the popup for the README: docs/screenshot.png
// Run: npm run screenshot   (needs Playwright + Chromium available to Node)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extDir = path.join(root, 'extension');
const extId = [...createHash('sha256').update(extDir).digest('hex').slice(0, 32)]
  .map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');

const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'qr-shot-')), {
  headless: true,
  channel: 'chromium',
  deviceScaleFactor: 2,
  viewport: { width: 280, height: 600 },
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
});
const page = await context.newPage();
await page.addInitScript(() => {
  if (globalThis.chrome?.tabs) chrome.tabs.query = async () => [{ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=abc' }];
});
await page.goto(`chrome-extension://${extId}/popup.html`);
await page.waitForSelector('#preview svg');
const out = path.join(root, 'docs', 'screenshot.png');
await page.locator('body').screenshot({ path: out });
await context.close();
console.log('wrote', path.relative(root, out));
