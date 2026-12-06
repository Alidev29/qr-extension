import { DEFAULTS, LIMITS, SIZES, snapSize, clamp, cleanUrl, makeQr, density, renderSvg, drawQr, fileName, isSafeImageDataUrl } from './core.js';
import { builtinLogoFor, logoSvgDocument } from './logos.js';

const $ = (id) => document.getElementById(id);
const ui = {
  url: $('url'), restore: $('restore'), full: $('full'), note: $('note'),
  preview: $('preview'), density: $('density'),
  sizes: $('sizes'), sizeHint: $('size-hint'), margin: $('margin'), logo: $('logo'),
  logoNote: $('logo-note'), grant: $('grant'),
  logoOptions: $('logo-options'), thumb: $('custom-thumb'), upload: $('upload'),
  logoSources: document.querySelectorAll('input[name="logo-src"]'),
  png: $('png'), svg: $('svg'), copy: $('copy'),
};

let settings = { ...DEFAULTS };
let original = '';           // the tab's URL as opened
let shortened = '';          // cleanUrl(original)
let useFull = false;         // user chose the full (unshortened) link
let hasFaviconPermission = false;
const favicons = new Map();  // pageUrl -> data URL | null (null = failed)
let current = null;          // { qr, logo, text } of the visible code
let customLogo = null;       // uploaded logo (data URL) from the options page

const isWebUrl = (text) => /^https?:\/\//i.test(text);
const hostOf = (text) => { try { return new URL(text).hostname; } catch { return ''; } };

function show(el, text) { el.textContent = text || ''; el.hidden = !text; }

function saveSettings() { chrome.storage.local.set(settings); }

function readNumberInputs(commit) {
  const margin = clamp(ui.margin.value, LIMITS.margin, settings.margin);
  const changed = margin !== settings.margin;
  settings = { ...settings, margin };
  if (commit) ui.margin.value = margin;
  if (changed) saveSettings();
}

// --- size choices -----------------------------------------------------------

function syncSizes() {
  for (const b of ui.sizes.children) b.setAttribute('aria-checked', String(Number(b.dataset.size) === settings.size));
  ui.sizeHint.textContent = `${settings.size} بكسل · ${SIZES.find((s) => s.px === settings.size).hint}`;
}

for (const { px } of SIZES) {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'radio');
  b.dataset.size = px;
  b.textContent = px;
  b.addEventListener('click', () => {
    settings = { ...settings, size: px };
    saveSettings();
    syncSizes();
  });
  ui.sizes.append(b);
}

// --- link: shortened / full -------------------------------------------------

const baseUrl = () => (useFull ? original : shortened);

function syncLinkButtons(text) {
  ui.full.hidden = !original || shortened === original;
  ui.full.textContent = useFull ? 'استخدم الرابط المختصر' : 'استخدم الرابط الكامل';
  ui.restore.hidden = !original || text === baseUrl();
}

// --- logo -----------------------------------------------------------------

function loadImage(src) {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
}

async function loadFavicon(pageUrl) {
  favicons.set(pageUrl, undefined); // loading
  try {
    const src = `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(pageUrl)}&size=64`;
    const img = await loadImage(src);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    canvas.getContext('2d').drawImage(img, 0, 0, 64, 64);
    favicons.set(pageUrl, canvas.toDataURL('image/png'));
  } catch {
    favicons.set(pageUrl, null);
  }
  render();
}

// Returns the logo descriptor for renderSvg (or null) and updates the logo note.
function syncLogoUi() {
  ui.logoOptions.hidden = !settings.logo;
  for (const r of ui.logoSources) r.checked = r.value === settings.logoSource;
  const custom = settings.logoSource === 'custom';
  ui.thumb.hidden = !(custom && customLogo);
  if (customLogo) ui.thumb.src = customLogo;
  ui.upload.hidden = !custom;
  ui.upload.textContent = customLogo ? 'تغيير' : 'رفع صورة…';
}

function resolveLogo(text) {
  ui.grant.hidden = true;
  syncLogoUi();
  if (!settings.logo) { show(ui.logoNote, ''); return null; }

  if (settings.logoSource === 'custom') {
    show(ui.logoNote, customLogo ? '' : 'لم ترفع شعاراً بعد.');
    return customLogo ? { href: customLogo } : null;
  }

  const builtin = builtinLogoFor(text);
  if (builtin) { show(ui.logoNote, ''); return { builtin }; }

  if (!isWebUrl(text)) { show(ui.logoNote, 'الشعار متاح للروابط فقط.'); return null; }

  if (!hasFaviconPermission) {
    show(ui.logoNote, 'شعار هذا الموقع يحتاج إذنك لقراءة أيقونات المواقع (من ذاكرة كروم، بدون إنترنت).');
    ui.grant.hidden = false;
    return null;
  }

  // Chrome's favicon cache is keyed by page URL: prefer the real tab URL.
  const pageUrl = original && hostOf(original) === hostOf(text) ? original : text;
  if (!favicons.has(pageUrl)) { loadFavicon(pageUrl); return null; }
  const href = favicons.get(pageUrl);
  if (href === undefined) return null; // still loading
  if (href === null) { show(ui.logoNote, 'لا توجد أيقونة لهذا الموقع.'); return null; }
  show(ui.logoNote, 'أيقونة الموقع صغيرة، وقد لا تكون حادة في الطباعة.');
  return { href };
}

async function requestFaviconPermission() {
  try {
    hasFaviconPermission = await chrome.permissions.request({ permissions: ['favicon'] });
  } catch {
    hasFaviconPermission = false;
  }
  render();
}

// --- rendering ------------------------------------------------------------

function setEnabled(on) {
  for (const b of [ui.png, ui.svg, ui.copy]) b.disabled = !on;
}

function showMessage(text, isError) {
  current = null;
  ui.preview.textContent = text;
  ui.density.textContent = '';
  ui.density.className = isError ? 'density error' : 'density';
  setEnabled(false);
}

function render() {
  const text = ui.url.value.trim();
  syncLinkButtons(text);

  const logo = resolveLogo(text);
  if (!text) { showMessage('اكتب رابطاً'); return; }

  let qr;
  try {
    qr = makeQr(text, Boolean(logo));
  } catch {
    showMessage('الرابط طويل جداً على كود QR.', true);
    ui.density.textContent = 'اختصر الرابط';
    return;
  }

  current = { qr, logo, text };
  ui.preview.innerHTML = renderSvg(qr, { margin: settings.margin, logo });
  const d = density(qr.size);
  ui.density.textContent = `${d.label} · ${qr.size}×${qr.size}`;
  ui.density.className = `density ${d.level}`;
  setEnabled(true);
}

// --- export ---------------------------------------------------------------

async function pngBlob() {
  const { qr, logo } = current;
  const px = settings.size;
  let logoImage = null;
  if (logo?.builtin) {
    logoImage = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(logoSvgDocument(logo.builtin, px))}`);
  } else if (logo?.href) {
    logoImage = await loadImage(logo.href);
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  drawQr(canvas.getContext('2d'), qr, { px, margin: settings.margin, logoImage });
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function flash(button, text) {
  const before = button.dataset.label || button.textContent;
  button.dataset.label = before;
  button.textContent = text;
  setTimeout(() => { button.textContent = before; }, 1400);
}

ui.png.addEventListener('click', async () => {
  if (!current) return;
  readNumberInputs(true);
  download(await pngBlob(), fileName(current.text, 'png'));
});

ui.svg.addEventListener('click', () => {
  if (!current) return;
  readNumberInputs(true);
  const svg = renderSvg(current.qr, { margin: settings.margin, logo: current.logo, px: settings.size });
  download(new Blob([svg], { type: 'image/svg+xml' }), fileName(current.text, 'svg'));
});

ui.copy.addEventListener('click', async () => {
  if (!current) return;
  readNumberInputs(true);
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob() })]);
    flash(ui.copy, 'تم النسخ ✓');
  } catch {
    flash(ui.copy, 'تعذّر النسخ');
  }
});

// --- inputs ---------------------------------------------------------------

ui.url.addEventListener('input', render);
ui.restore.addEventListener('click', () => { ui.url.value = baseUrl(); render(); });
ui.full.addEventListener('click', () => { useFull = !useFull; ui.url.value = baseUrl(); render(); });

ui.margin.addEventListener('input', () => { readNumberInputs(false); render(); });
ui.margin.addEventListener('change', () => { readNumberInputs(true); render(); });

ui.logo.addEventListener('change', () => {
  settings = { ...settings, logo: ui.logo.checked };
  saveSettings();
  const text = ui.url.value.trim();
  if (settings.logo && settings.logoSource === 'site' && !hasFaviconPermission && isWebUrl(text) && !builtinLogoFor(text)) {
    requestFaviconPermission();
  }
  render();
});

ui.grant.addEventListener('click', requestFaviconPermission);

// The file picker lives in the options page: a popup closes when a native
// file dialog takes focus on some systems, losing the chosen file.
const openUploadPage = () => chrome.runtime.openOptionsPage();
ui.upload.addEventListener('click', openUploadPage);

for (const radio of ui.logoSources) {
  radio.addEventListener('change', () => {
    settings = { ...settings, logoSource: radio.value };
    saveSettings();
    if (radio.value === 'custom' && !customLogo) { openUploadPage(); return; }
    render();
  });
}

// Follow changes made in the options page while the popup is open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if ('customLogo' in changes) {
    const value = changes.customLogo.newValue;
    customLogo = isSafeImageDataUrl(value) ? value : null;
  }
  if ('logoSource' in changes) settings = { ...settings, logoSource: changes.logoSource.newValue === 'custom' ? 'custom' : 'site' };
  if ('logo' in changes) settings = { ...settings, logo: Boolean(changes.logo.newValue) };
  ui.logo.checked = settings.logo;
  render();
});

// --- start ----------------------------------------------------------------

async function init() {
  const [[tab], stored, permitted] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    chrome.storage.local.get({ ...DEFAULTS, customLogo: null }),
    chrome.permissions.contains({ permissions: ['favicon'] }),
  ]);
  settings = {
    size: snapSize(stored.size),
    margin: clamp(stored.margin, LIMITS.margin, DEFAULTS.margin),
    logo: Boolean(stored.logo),
    logoSource: stored.logoSource === 'custom' ? 'custom' : 'site',
  };
  customLogo = isSafeImageDataUrl(stored.customLogo) ? stored.customLogo : null;
  hasFaviconPermission = permitted;

  syncSizes();
  ui.margin.value = settings.margin;
  ui.logo.checked = settings.logo;

  if (tab?.url && isWebUrl(tab.url)) {
    original = tab.url;
    shortened = cleanUrl(original);
    ui.url.value = shortened;
  } else {
    show(ui.note, 'هذه الصفحة لا رابط عاماً لها — اكتب رابطاً بنفسك.');
  }
  render();
}

init();
