import { renderFrame, computeVideoTargetTime } from './renderer.js';

function waitForVideoFrameReady(done) {
  let called = false;
  const finishOnce = () => {
    if (called) return;
    called = true;
    clearTimeout(microTimer);
    done();
  };
  // Short timer fallback ensures export never stalls when tab is hidden/throttled
  const microTimer = setTimeout(finishOnce, 16);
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

  if (Math.abs((video.currentTime || 0) - clamped) <= 0.012 && video.readyState >= 2 && !video.seeking) {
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
      waitForVideoFrameReady(() => finish(video.readyState >= 2 && video.videoWidth > 0));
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

function planExportFrameTimeline({ totalFrames, fps, cuts, activeClips, singleVideo }) {
  const framePlan = new Array(totalFrames);
  const segments = [];
  let curSeg = null;

  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
    const t = frameIdx / fps;
    let cutIdx = 0;
    for (let i = 0; i < cuts.length; i++) {
      if (cuts[i] <= t + 0.0005) cutIdx = i;
      else break;
    }
    const localCutTime = Math.max(0, t - (cuts[cutIdx] || 0));
    const clip = activeClips.length > 0
      ? (singleVideo ? activeClips[0] : activeClips[cutIdx % activeClips.length])
      : null;

    let desired = 0;
    let isVideoWithFile = false;
    if (clip && clip.kind === 'video') {
      desired = computeVideoTargetTime(
        clip,
        singleVideo ? t : localCutTime,
        cutIdx,
        !singleVideo
      ).desired;
      isVideoWithFile = Boolean(clip.filename);
    }

    if (isVideoWithFile) {
      const expectedNext = curSeg ? curSeg.lastDesired + 1 / fps : -999;
      const sameClipAndContinuous =
        curSeg &&
        curSeg.clipId === clip.id &&
        curSeg.cutIdx === cutIdx &&
        Math.abs(desired - expectedNext) <= 0.12;

      if (sameClipAndContinuous) {
        curSeg.count += 1;
        curSeg.lastDesired = desired;
      } else {
        curSeg = {
          segIndex: segments.length,
          clipId: clip.id,
          filename: clip.filename,
          cutIdx,
          startFrame: frameIdx,
          count: 1,
          startSec: desired,
          lastDesired: desired,
          segId: null,
          frameCount: 0,
        };
        segments.push(curSeg);
      }
      framePlan[frameIdx] = {
        t,
        cutIdx,
        clip,
        desired,
        segIndex: curSeg.segIndex,
        segFrameOffset: frameIdx - curSeg.startFrame + 1, // 1-based for ffmpeg f_%05d.jpg
      };
    } else {
      curSeg = null;
      framePlan[frameIdx] = { t, cutIdx, clip, desired, segIndex: -1, segFrameOffset: 0 };
    }
  }

  return { framePlan, segments };
}

async function extractSegmentOnServer(jobId, seg, fps, signal) {
  const durationSec = Math.max(0.2, seg.count / fps);
  const res = await fetch(`/api/export/frames/${encodeURIComponent(jobId)}/extract-clip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      filename: seg.filename,
      startSec: seg.startSec,
      durationSec,
      fps,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.segId) {
    throw new Error(data.error || 'No se pudo extraer el tramo del video con ffmpeg.');
  }
  seg.segId = data.segId;
  seg.frameCount = Math.max(0, Number(data.frameCount) || 0);
}

async function loadExtractedBitmap(jobId, seg, offset, signal) {
  if (!seg || !seg.segId || seg.frameCount <= 0) return null;
  const clampedIdx = Math.max(1, Math.min(seg.frameCount, offset));
  const res = await fetch(
    `/api/export/frames/${encodeURIComponent(jobId)}/seg/${encodeURIComponent(seg.segId)}/${clampedIdx}`,
    { signal }
  );
  if (!res.ok) return null;
  const blob = await res.blob();
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(blob);
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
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

  const activeBitmaps = new Map();
  const clearClipBitmap = (clip) => {
    if (!clip) return;
    const prev = activeBitmaps.get(clip.id);
    if (prev && typeof prev.close === 'function') {
      try {
        prev.close();
      } catch {}
    }
    activeBitmaps.delete(clip.id);
    clip._exportFrameBitmap = null;
  };

  try {
    const { framePlan, segments } = planExportFrameTimeline({
      totalFrames,
      fps,
      cuts,
      activeClips,
      singleVideo,
    });

    // Fast path: extract exact sequential JPEG frames for each cut segment with FFmpeg!
    // This completely eliminates browser <video> random-seek lag/freezes on large 1080p60 long-GOP clips.
    const failedSegs = new Set();
    if (segments.length > 0) {
      for (let s = 0; s < segments.length; s++) {
        if (signal?.aborted) {
          const abortErr = new Error('Exportación cancelada por el usuario.');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const seg = segments[s];
        if (onProgress) {
          const pct = 3 + Math.round(((s + 1) / segments.length) * 22);
          onProgress(pct, `Extrayendo frames exactos (${s + 1}/${segments.length}) con ffmpeg…`);
        }
        try {
          await extractSegmentOnServer(jobId, seg, fps, signal);
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
          failedSegs.add(seg.segIndex);
        }
      }
    }

    // Only pre-warm HTML <video> elements that had no server segment or failed extraction
    for (const c of uniqueVideos) {
      if (signal?.aborted) break;
      const needsFallback =
        !c.filename || segments.some((seg) => seg.clipId === c.id && failedSegs.has(seg.segIndex));
      if (needsFallback) {
        await ensureVideoLoaded(c.element, 4500);
      }
      c._seekTimeoutStreak = 0;
    }

    const BATCH_SIZE = 20;
    let batchBlobs = [];
    let batchStartIdx = 0;
    let lastCutIdx = -1;
    let inFlightUpload = null;
    const renderPctStart = segments.length > 0 ? 25 : 2;
    const renderPctSpan = 85 - renderPctStart;

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (signal?.aborted) {
        const abortErr = new Error('Exportación cancelada por el usuario.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const plan = framePlan[frameIdx];
      const { t, cutIdx, clip, desired, segIndex, segFrameOffset } = plan;
      const cutChanged = cutIdx !== lastCutIdx;
      lastCutIdx = cutIdx;

      if (clip && clip.kind === 'video') {
        if (segIndex >= 0 && !failedSegs.has(segIndex) && segments[segIndex]?.frameCount > 0) {
          const bmp = await loadExtractedBitmap(jobId, segments[segIndex], segFrameOffset, signal);
          clearClipBitmap(clip);
          if (bmp) {
            activeBitmaps.set(clip.id, bmp);
            clip._exportFrameBitmap = bmp;
          }
        } else if (clip.element) {
          clearClipBitmap(clip);
          const streak = clip._seekTimeoutStreak || 0;
          const waitMs = streak >= 3 ? 250 : cutChanged ? 2000 : 1100;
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

      const blob = await canvasToJpegBlob(canvas, 0.84);
      batchBlobs.push(blob);

      if (batchBlobs.length >= BATCH_SIZE || frameIdx === totalFrames - 1) {
        if (inFlightUpload) {
          await inFlightUpload;
        }
        const uploadBlobs = batchBlobs;
        const uploadStart = batchStartIdx;
        batchStartIdx += uploadBlobs.length;
        batchBlobs = [];
        inFlightUpload = uploadFrameBatch(jobId, uploadStart, uploadBlobs, signal);
      }

      if (onProgress && (frameIdx % 4 === 0 || frameIdx === totalFrames - 1)) {
        const pct = Math.min(85, renderPctStart + Math.round(((frameIdx + 1) / totalFrames) * renderPctSpan));
        onProgress(
          pct,
          `Renderizando frame ${frameIdx + 1}/${totalFrames} (${t.toFixed(1)}s / ${exactDuration.toFixed(1)}s)…`
        );
      }

      // Yield periodically so the UI stays responsive and Cancel clicks register promptly
      if (frameIdx % 12 === 11) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    if (inFlightUpload) {
      await inFlightUpload;
    }

    if (onProgress) {
      onProgress(88, 'Codificando MP4 (1080×1920 · 30fps exactos) y mezclando audio con ffmpeg…');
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
      clearClipBitmap(c);
    }
  }
}
