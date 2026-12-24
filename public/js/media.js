import { GENERATIVE_SCENES } from './presets.js';

const MOODBOARDS_KEY = 'viryl_local_moodboards_v1';

export function classifyRgbBucket(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const sat = max === 0 ? 0 : delta / max;

  if (sat < 0.16 || max < 0.12) return 'bw';

  let hue = 0;
  if (delta > 0) {
    if (max === rn) hue = ((gn - bn) / delta) % 6;
    else if (max === gn) hue = (bn - rn) / delta + 2;
    else hue = (rn - gn) / delta + 4;
    hue = Math.round(hue * 60);
    if (hue < 0) hue += 360;
  }

  if (hue < 18 || hue >= 330) return 'red';
  if (hue < 44) return 'orange';
  if (hue < 75) return 'yellow';
  if (hue < 165) return 'green';
  if (hue < 250) return 'blue';
  return 'purple';
}

export function analyzeMediaElementColor(el) {
  try {
    const c = document.createElement('canvas');
    c.width = 24;
    c.height = 24;
    const ctx = c.getContext('2d');
    ctx.drawImage(el, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      n++;
    }
    if (!n) return { colorBucket: 'bw', thumbDataUrl: c.toDataURL('image/jpeg', 0.7) };
    const bucket = classifyRgbBucket(r / n, g / n, b / n);

    const thumb = document.createElement('canvas');
    thumb.width = 120;
    thumb.height = 186;
    const tctx = thumb.getContext('2d');
    const vw = el.videoWidth || el.naturalWidth || 120;
    const vh = el.videoHeight || el.naturalHeight || 186;
    const scale = Math.max(thumb.width / vw, thumb.height / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    tctx.drawImage(el, (thumb.width - dw) / 2, (thumb.height - dh) / 2, dw, dh);

    return {
      colorBucket: bucket,
      thumbDataUrl: thumb.toDataURL('image/jpeg', 0.75),
    };
  } catch {
    return { colorBucket: 'bw', thumbDataUrl: null };
  }
}

export function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

export function loadVideoElement(url, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = 'auto';

    let settled = false;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onErr);
      fn(arg);
    };
    const onReady = () => finish(resolve, video);
    const onErr = () => finish(reject, new Error('No se pudo cargar el clip de video (formato no compatible o archivo dañado).'));
    const timer = setTimeout(() => {
      if (video.readyState >= 1) finish(resolve, video);
      else finish(reject, new Error('Tiempo de espera agotado al cargar el video.'));
    }, timeoutMs);

    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onErr);
    video.src = url;
    video.load();
  });
}

export async function buildClipFromServerItem(item) {
  if (item.kind === 'video') {
    const videoEl = await loadVideoElement(item.url);
    // Seek slightly forward for a non-black thumbnail (with safety timeout)
    if (videoEl.duration > 0.5) {
      await new Promise((r) => {
        let doneFlag = false;
        const done = () => {
          if (doneFlag) return;
          doneFlag = true;
          clearTimeout(timer);
          videoEl.removeEventListener('seeked', done);
          videoEl.removeEventListener('error', done);
          r();
        };
        const timer = setTimeout(done, 4000);
        videoEl.addEventListener('seeked', done, { once: true });
        videoEl.addEventListener('error', done, { once: true });
        try {
          videoEl.currentTime = Math.min(0.4, videoEl.duration * 0.2);
        } catch {
          done();
        }
      });
    }
    const { colorBucket, thumbDataUrl } = analyzeMediaElementColor(videoEl);
    const dur = Number((videoEl.duration || 5).toFixed(2));
    return {
      id: item.id,
      filename: item.filename,
      name: item.title || item.originalName || 'Clip',
      url: item.url,
      kind: 'video',
      source: item.source || 'upload',
      colorBucket,
      thumbDataUrl,
      element: videoEl,
      duration: dur,
      trimStart: 0,
      trimEnd: dur,
      focalX: 50,
      zoom: 1,
    };
  }

  const imgEl = await loadImageElement(item.url);
  const { colorBucket, thumbDataUrl } = analyzeMediaElementColor(imgEl);
  return {
    id: item.id,
    filename: item.filename,
    name: item.originalName || 'Imagen',
    url: item.url,
    kind: 'image',
    source: item.source || 'upload',
    colorBucket,
    thumbDataUrl,
    element: imgEl,
    focalX: 50,
    zoom: 1,
  };
}

export function createInitialClips() {
  return GENERATIVE_SCENES.map((scene) => ({
    ...scene,
    thumbDataUrl: createGenerativeThumb(scene.palette),
  }));
}

function createGenerativeThumb(palette) {
  const c = document.createElement('canvas');
  c.width = 100;
  c.height = 155;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, c.width, c.height);
  g.addColorStop(0, palette[0]);
  g.addColorStop(0.55, palette[1]);
  g.addColorStop(1, palette[2]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

export async function uploadFilesToServer(fileList) {
  const fd = new FormData();
  for (const file of fileList) {
    fd.append('files', file);
  }
  const res = await fetch('/api/media/upload', {
    method: 'POST',
    body: fd,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Error subiendo archivos.');
  return data.items || [];
}

export async function importFromYouTube({ url, mode, startTime, endTime }) {
  const res = await fetch('/api/youtube/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, mode, startTime, endTime }),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || 'Error al importar desde YouTube.');
    err.code = data.code || 'YT_IMPORT_FAILED';
    throw err;
  }
  return { item: data.item, importSource: data.importSource || null };
}

export async function trimClipOnServer({ filename, startSec, endSec }) {
  const res = await fetch('/api/media/trim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename, startSec, endSec }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Error al recortar el clip.');
  return data.item;
}

export async function detectClipHighlights(filename, maxHighlights = 16) {
  const res = await fetch('/api/media/highlights', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename, maxHighlights }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'No se pudieron detectar momentos.');
  return data;
}

export function loadMoodboards() {
  try {
    return JSON.parse(localStorage.getItem(MOODBOARDS_KEY) || '[]');
  } catch {
    return [];
  }
}

export function saveMoodboards(list) {
  localStorage.setItem(MOODBOARDS_KEY, JSON.stringify(list));
}
