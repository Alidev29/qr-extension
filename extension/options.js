import { isSafeImageDataUrl } from './core.js';

const MAX_RASTER_SIDE = 1024;          // enough for the logo area of a 4096px code
const MAX_SVG_BYTES = 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

const $ = (id) => document.getElementById(id);
const ui = { logo: $('logo'), pick: $('pick'), remove: $('remove'), file: $('file'), status: $('status') };

function setStatus(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind;
}

function showLogo(dataUrl) {
  ui.logo.replaceChildren();
  if (dataUrl) {
    const img = new Image();
    img.src = dataUrl;
    img.alt = 'شعاري';
    ui.logo.append(img);
  } else {
    ui.logo.textContent = 'لا يوجد شعار';
  }
  ui.remove.hidden = !dataUrl;
}

function loadImage(src) {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// SVG stays vector (crisp in print); other images are scaled down and re-encoded as PNG.
async function fileToLogo(file) {
  if (file.size > MAX_FILE_BYTES) throw new Error('الملف كبير جداً.');
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
  if (isSvg) {
    if (file.size > MAX_SVG_BYTES) throw new Error('ملف SVG أكبر من 1 ميجابايت.');
    const dataUrl = `data:image/svg+xml;base64,${bytesToBase64(new Uint8Array(await file.arrayBuffer()))}`;
    await loadImage(dataUrl); // throws if the SVG is invalid
    return dataUrl;
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, MAX_RASTER_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

ui.pick.addEventListener('click', () => ui.file.click());

ui.file.addEventListener('change', async () => {
  const file = ui.file.files[0];
  ui.file.value = '';
  if (!file) return;
  setStatus('جارٍ الحفظ…');
  try {
    const dataUrl = await fileToLogo(file);
    if (!isSafeImageDataUrl(dataUrl)) throw new Error();
    // Saving also switches the popup to "my logo" so it is used right away.
    await chrome.storage.local.set({ customLogo: dataUrl, logo: true, logoSource: 'custom' });
    showLogo(dataUrl);
    setStatus('تم الحفظ ✓ — افتح الإضافة من أيقونتها لترى الكود بشعارك.', 'ok');
  } catch (err) {
    setStatus(err?.message || 'تعذّر قراءة الصورة. جرّب PNG أو JPG أو SVG.', 'error');
  }
});

ui.remove.addEventListener('click', async () => {
  await chrome.storage.local.remove('customLogo');
  await chrome.storage.local.set({ logoSource: 'site' });
  showLogo(null);
  setStatus('تم حذف الشعار.', 'ok');
});

const { customLogo } = await chrome.storage.local.get({ customLogo: null });
showLogo(isSafeImageDataUrl(customLogo) ? customLogo : null);
