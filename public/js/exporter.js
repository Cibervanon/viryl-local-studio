import { renderFrame, computeVideoTargetTime } from './renderer.js';

function waitForVideoFrameReady(video, done) {
  let called = false;
  const finishOnce = () => {
    if (called) return;
    called = true;
    clearTimeout(microTimer);
    done();
  };
  // Timer fallback ensures export never freezes when tab is backgrounded / rAF is paused
  const microTimer = setTimeout(finishOnce, 32);
  if (typeof video.requestVideoFrameCallback === 'function') {
    try {
      video.requestVideoFrameCallback(() => finishOnce());
      return;
    } catch {}
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => finishOnce());
  }
}

function ensureVideoLoaded(video, timeoutMs = 4000) {
  if (!video) return Promise.resolve(false);
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve(true);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('error', onErr);
      resolve(ok);
    };
    const onReady = () => finish(video.readyState >= 2 && video.videoWidth > 0);
    const onErr = () => finish(false);
    const timer = setTimeout(() => finish(video.readyState >= 2 && video.videoWidth > 0), timeoutMs);
    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('canplay', onReady, { once: true });
    video.addEventListener('error', onErr, { once: true });
    if (video.readyState === 0 && video.src) {
      try {
        video.load();
      } catch {}
    }
  });
}

function seekVideoExact(video, targetTime, timeoutMs = 1500) {
  if (!video) return Promise.resolve(false);
  const maxTime = Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0, video.duration - 0.03) : targetTime;
  const clamped = Math.max(0, Math.min(maxTime, targetTime));

  if (Math.abs((video.currentTime || 0) - clamped) <= 0.025 && video.readyState >= 2 && !video.seeking) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onErr);
      resolve(ok);
    };
    const onSeeked = () => {
      // Avoid rAF-only waits which stall when the browser tab is hidden or throttled
      waitForVideoFrameReady(video, () => finish(video.readyState >= 2 && video.videoWidth > 0));
    };
    const onErr = () => finish(false);
    const timer = setTimeout(() => finish(false), timeoutMs);
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onErr, { once: true });
    try {
      video.currentTime = clamped;
    } catch {
      finish(false);
    }
  });
}

function canvasToJpegBlob(canvas, quality = 0.88) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('No se pudo codificar el frame en JPEG.'));
      },
      'image/jpeg',
      quality
    );
  });
}

async function uploadFrameBatch(jobId, startIndex, blobs, signal) {
  const fd = new FormData();
  fd.append('startIndex', String(startIndex));
  blobs.forEach((blob, i) => {
    fd.append('frames', blob, `f_${startIndex + i}.jpg`);
  });
  const res = await fetch(`/api/export/frames/${encodeURIComponent(jobId)}/chunk`, {
    method: 'POST',
    body: fd,
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Error subiendo lote de frames al servidor.');
  }
}

export async function exportVariationToMp4({
  state,
  variation,
  beatInfo,
  onProgress,
  signal,
}) {
  const width = 1080;
  const height = 1920;
  const fps = 30;
  const duration = Math.max(2, Number(state.audio.durationSec) || 15);
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const exactDuration = totalFrames / fps;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });

  const cuts = beatInfo.cuts && beatInfo.cuts.length ? beatInfo.cuts : [0];
  const activeIds =
    variation.clipIds && variation.clipIds.length
      ? variation.clipIds
      : ['gen_neon_pulse', 'gen_vhs_sunset', 'gen_liquid_chrome'];
  const activeClips = activeIds.map((id) => state.clipsById?.get(id)).filter(Boolean);
  const singleVideo = variation.videoMode === 'single-video';

  // Pause all video clips so deterministic seeking is never interrupted by playback
  const uniqueVideos = Array.from(
    new Set(activeClips.filter((c) => c.kind === 'video' && c.element))
  );
  for (const c of uniqueVideos) {
    c._lastCutIndex = -1;
    try {
      c.element.pause();
    } catch {}
  }

  if (onProgress) {
    onProgress(2, 'Preparando exportación exacta frame a frame…');
  }

  const startRes = await fetch('/api/export/frames/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      title: `${state.audio.name || 'viryl'}_v${variation.label}`,
      fps,
      width,
      height,
      totalFrames,
      audioFilename: state.audio.filename || null,
      audioStart: Number(state.audio.startSec) || 0,
      audioDuration: exactDuration,
      audioFadeIn: Number(variation.audioFadeIn) || 0,
      audioFadeOut: Number(variation.audioFadeOut) || 0,
    }),
  });
  const startData = await startRes.json().catch(() => ({}));
  if (!startRes.ok || !startData.jobId) {
    throw new Error(startData.error || 'No se pudo iniciar la sesión de exportación.');
  }

  const jobId = startData.jobId;
  const exportState = {
    ...state,
    variation,
  };

  try {
    // Ensure active video elements have decoded metadata/first frame before loop starts
    for (const c of uniqueVideos) {
      if (signal?.aborted) break;
      await ensureVideoLoaded(c.element, 4500);
      c._seekTimeoutStreak = 0;
    }

    const BATCH_SIZE = 20;
    let batchBlobs = [];
    let batchStartIdx = 0;
    let lastCutIdx = -1;

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (signal?.aborted) {
        const abortErr = new Error('Exportación cancelada por el usuario.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const t = frameIdx / fps;

      let cutIdx = 0;
      for (let i = 0; i < cuts.length; i++) {
        if (cuts[i] <= t + 0.0005) cutIdx = i;
        else break;
      }
      const cutChanged = cutIdx !== lastCutIdx;
      lastCutIdx = cutIdx;
      const localCutTime = Math.max(0, t - (cuts[cutIdx] || 0));

      // Deterministically seek the active video clip to its exact frame before drawing
      if (activeClips.length > 0) {
        const clip = singleVideo ? activeClips[0] : activeClips[cutIdx % activeClips.length];
        if (clip && clip.kind === 'video' && clip.element) {
          const { desired } = computeVideoTargetTime(
            clip,
            singleVideo ? t : localCutTime,
            cutIdx,
            !singleVideo
          );
          const streak = clip._seekTimeoutStreak || 0;
          const waitMs = streak >= 2 ? 120 : cutChanged ? 1600 : 900;
          const seekOk = await seekVideoExact(clip.element, desired, waitMs);
          clip._seekTimeoutStreak = seekOk ? 0 : Math.min(10, streak + 1);
        }
      }

      renderFrame(
        ctx,
        width,
        height,
        {
          ...exportState,
          isPlaying: false,
          cutChanged,
          isExporting: true,
        },
        t,
        beatInfo
      );

      const blob = await canvasToJpegBlob(canvas, 0.88);
      batchBlobs.push(blob);

      if (batchBlobs.length >= BATCH_SIZE || frameIdx === totalFrames - 1) {
        await uploadFrameBatch(jobId, batchStartIdx, batchBlobs, signal);
        batchStartIdx += batchBlobs.length;
        batchBlobs = [];
      }

      if (onProgress && (frameIdx % 3 === 0 || frameIdx === totalFrames - 1)) {
        const pct = Math.min(82, Math.round(((frameIdx + 1) / totalFrames) * 82));
        onProgress(
          pct,
          `Frame ${frameIdx + 1}/${totalFrames} (${t.toFixed(1)}s / ${exactDuration.toFixed(1)}s)…`
        );
      }

      // Yield periodically so the UI stays responsive and Cancel clicks register promptly
      if (frameIdx % 10 === 9) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    if (onProgress) {
      onProgress(86, 'Codificando MP4 (1080×1920 · 30fps exactos) y mezclando audio con ffmpeg…');
    }

    const finRes = await fetch(`/api/export/frames/${encodeURIComponent(jobId)}/finish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ totalFrames }),
    });
    const finData = await finRes.json().catch(() => ({}));
    if (!finRes.ok) {
      throw new Error(finData.error || 'Error al generar el MP4 en el servidor.');
    }

    if (onProgress) {
      onProgress(100, '¡MP4 listo sin cortes ni lag!');
    }

    return finData;
  } catch (err) {
    fetch(`/api/export/frames/${encodeURIComponent(jobId)}`, { method: 'DELETE' }).catch(() => {});
    throw err;
  } finally {
    for (const c of uniqueVideos) {
      c._lastCutIndex = -1;
    }
  }
}
