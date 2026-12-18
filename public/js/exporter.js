import { renderFrame } from './renderer.js';

function pickSupportedMimeType() {
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export async function exportVariationToMp4({
  state,
  variation,
  beatInfo,
  onProgress,
}) {
  const width = 1080;
  const height = 1920;
  const fps = 30;
  const duration = Math.max(2, Number(state.audio.durationSec) || 15);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const stream = canvas.captureStream(fps);
  const mimeType = pickSupportedMimeType();
  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: 10_000_000,
  });

  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const recordingDone = new Promise((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
    recorder.onerror = (e) => reject(e.error || new Error('Error grabando el canvas.'));
  });

  const exportState = {
    ...state,
    variation,
  };

  // Pre-position active video clips cleanly and wait for decoded frame so frame 0 is never black
  const activeVideos = (variation.clipIds || [])
    .map((id) => state.clipsById?.get(id))
    .filter((c) => c && c.kind === 'video' && c.element);
  for (const c of activeVideos) {
    c._lastCutIndex = -1;
    try {
      const target =
        Array.isArray(c.highlights) && c.highlights.length > 0
          ? c.highlights[0]
          : Number(c.trimStart) || 0;
      c.element.currentTime = target;
      await new Promise((res) => {
        const done = () => res();
        c.element.addEventListener('seeked', done, { once: true });
        setTimeout(done, 350);
      });
    } catch {}
  }

  // Start real-time synchronized frame rendering
  recorder.start(250);
  const startedAt = performance.now();
  let lastCutIdx = -1;
  const cuts = beatInfo.cuts && beatInfo.cuts.length ? beatInfo.cuts : [0];

  await new Promise((resolve) => {
    function step() {
      const elapsed = (performance.now() - startedAt) / 1000;
      const t = Math.min(duration, elapsed);
      let cutIdx = 0;
      for (let i = 0; i < cuts.length; i++) {
        if (cuts[i] <= t + 0.005) cutIdx = i;
        else break;
      }
      const cutChanged = cutIdx !== lastCutIdx;
      lastCutIdx = cutIdx;
      renderFrame(
        ctx,
        width,
        height,
        { ...exportState, isPlaying: true, cutChanged, isExporting: false },
        t,
        beatInfo
      );
      if (onProgress) {
        onProgress(Math.min(78, Math.round((t / duration) * 78)), `Renderizando ${t.toFixed(1)}s / ${duration.toFixed(1)}s…`);
      }
      if (elapsed < duration) {
        requestAnimationFrame(step);
      } else {
        resolve();
      }
    }
    requestAnimationFrame(step);
  });

  for (const c of activeVideos) {
    try {
      c.element.pause();
    } catch {}
  }

  recorder.stop();
  const webmBlob = await recordingDone;

  if (onProgress) {
    onProgress(84, 'Mezclando audio y convirtiendo a MP4 (1080×1920) con ffmpeg…');
  }

  const fd = new FormData();
  fd.append('video', webmBlob, `variation_${variation.label}.webm`);
  if (state.audio.filename) {
    fd.append('audioFilename', state.audio.filename);
  }
  fd.append('audioStart', String(state.audio.startSec || 0));
  fd.append('audioDuration', String(duration));
  fd.append('title', `${state.audio.name || 'viryl'}_v${variation.label}`);

  const res = await fetch('/api/export/mp4', {
    method: 'POST',
    body: fd,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Error al generar el MP4 en el servidor.');
  }

  if (onProgress) {
    onProgress(100, '¡MP4 listo!');
  }

  return data;
}
