// Renders extension/icons/{16,32,48,128}.png from one SVG using the system Playwright.
// Usage: node tools/make-icons.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'icons');

const finder = (x, y) =>
  `<rect x="${x}" y="${y}" width="5" height="5" fill="#fff"/>` +
  `<rect x="${x + 1}" y="${y + 1}" width="3" height="3" fill="#1a1a1a"/>` +
  `<rect x="${x + 2}" y="${y + 2}" width="1" height="1" fill="#fff"/>`;
const dots = [[9, 9], [11, 9], [10, 10], [12, 10], [9, 12], [11, 11], [12, 12], [10, 12]]
  .map(([x, y]) => `<rect x="${x}" y="${y}" width="1" height="1" fill="#fff"/>`).join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">` +
  `<rect width="16" height="16" rx="3" fill="#1a1a1a" shape-rendering="geometricPrecision"/>` +
  finder(2, 2) + finder(9, 2) + finder(2, 9) + dots + `</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage();
for (const px of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${px}px;height:${px}px}</style>${svg}`);
  await page.screenshot({ path: path.join(outDir, `${px}.png`), omitBackground: true });
}
await browser.close();
console.log('icons written to', outDir);
