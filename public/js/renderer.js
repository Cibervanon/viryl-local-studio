import { TEXT_STYLES } from './presets.js';
import { getActiveLyricState } from './lyrics.js';

const COLOR_LOOK_FILTERS = {
  none: 'none',
  cinema: 'contrast(1.16) saturate(0.84) brightness(0.92)',
  vintage: 'sepia(0.24) contrast(1.06) saturate(1.14) brightness(0.96)',
  neon: 'contrast(1.2) saturate(1.38) hue-rotate(-10deg)',
  noir: 'grayscale(1) contrast(1.32) brightness(0.94)',
  contrast: 'contrast(1.28) saturate(1.18)',
};

export function renderFrame(ctx, width, height, state, t, beatInfo) {
  const { variation, clipsById, coverImage } = state;
  const duration = state.audio.durationSec;
  const scale = width / 540;

  ctx.save();
  ctx.fillStyle = '#050507';
  ctx.fillRect(0, 0, width, height);

  // Real audio energy (0..1) when a song is loaded, blended with beat pulse for organic motion
  const rawEnergy = typeof beatInfo.getEnergyAt === 'function' ? beatInfo.getEnergyAt(t) : 0;
  const beatDur = beatInfo.beatDur || 0.5;
  const beatPhase = ((t - (state.audio.beatOffset || 0)) % beatDur + beatDur) % beatDur;
  const synthPulse = Math.max(0, 1 - beatPhase / (beatDur * 0.4));
  const energyPulse = rawEnergy > 0.01 ? Math.min(1, rawEnergy * 0.78 + synthPulse * 0.35) : synthPulse;

  // Heavy beat signal (triggers strongly on real bass/kick peaks)
  const reactiveIntensity = Math.max(0, Math.min(1, (variation.reactiveIntensity ?? 55) / 100));
  const heavyBeat =
    rawEnergy > 0.01
      ? Math.pow(Math.max(0, (rawEnergy - 0.42) / 0.58), 1.35) * reactiveIntensity
      : Math.pow(synthPulse, 2) * 0.65 * reactiveIntensity;

  const cuts = beatInfo.cuts && beatInfo.cuts.length ? beatInfo.cuts : [0];
  let cutIndex = 0;
  for (let i = 0; i < cuts.length; i++) {
    if (cuts[i] <= t + 0.005) cutIndex = i;
    else break;
  }
  const cutStart = cuts[cutIndex] || 0;
  const localCutTime = Math.max(0, t - cutStart);
  const cutImpulse = Math.max(0, 1 - localCutTime / 0.19); // crisp 190ms decay right on cut

  // Beat FX transform (driven by cut impulse + real song energy + reactiveFx)
  const beatFx = variation.beatFx || 'zoom-punch';
  const reactiveFx = variation.reactiveFx || 'bass-pump';
  let fxZoom = 1 + energyPulse * 0.015;
  let fxShiftX = 0;
  let fxShiftY = 0;

  // Clip transition on cut (whip-pan / zoom-through / fade-dip)
  const clipTransition = variation.clipTransition || 'none';
  if (clipTransition === 'whip-pan' && cutIndex > 0 && localCutTime < 0.16) {
    const p = 1 - localCutTime / 0.16;
    const dir = cutIndex % 2 === 0 ? 1 : -1;
    fxShiftX += dir * p * p * width * 0.24;
    fxZoom = Math.max(fxZoom, 1 + p * 0.08);
  } else if (clipTransition === 'zoom-through' && cutIndex > 0 && localCutTime < 0.22) {
    const p = 1 - localCutTime / 0.22;
    fxZoom = Math.max(fxZoom, 1 + p * p * 0.38);
  }

  if (beatFx === 'zoom-punch') {
    fxZoom = 1 + cutImpulse * cutImpulse * 0.1 + energyPulse * 0.02;
  } else if (beatFx === 'shake') {
    const amp = (cutImpulse * 12 + rawEnergy * 3.5) * scale;
    fxShiftX = Math.sin(t * 95) * amp;
    fxShiftY = Math.cos(t * 110) * amp * 0.6;
    fxZoom = 1.045 + cutImpulse * 0.04;
  } else if (beatFx === 'glitch-cut' && cutImpulse > 0.18) {
    fxShiftX = (Math.sin(t * 210) > 0 ? 1 : -1) * cutImpulse * 15 * scale;
    fxZoom = 1.035;
  }

  // Bass Pump hit: auto on heavy beats (default) or user-selected timing
  const bassPumpMode = variation.bassPumpMode || 'auto';
  const bassPumpStrength = Math.max(0, Math.min(2, (variation.bassPumpStrength ?? 100) / 100));
  const bassPumpDecay = Math.max(0.18, Math.min(0.85, Number(variation.bassPumpDecay) || 0.42));
  let bassPumpHit = heavyBeat;
  if (bassPumpMode === 'beat') {
    const win = Math.max(0.12, Math.min(beatDur, bassPumpDecay));
    bassPumpHit = Math.pow(Math.max(0, 1 - beatPhase / win), 1.45) * reactiveIntensity;
  } else if (bassPumpMode === 'cut') {
    const cutWin = Math.max(0.16, bassPumpDecay);
    bassPumpHit = Math.pow(Math.max(0, 1 - localCutTime / cutWin), 1.75) * reactiveIntensity;
  } else if (bassPumpMode === 'manual') {
    const marks = Array.isArray(variation.bassPumpMarks) ? variation.bassPumpMarks : [];
    if (marks.length) {
      let pulse = 0;
      for (let i = 0; i < marks.length; i++) {
        const dt = t - Number(marks[i]);
        if (dt >= -0.03 && dt < bassPumpDecay) {
          const p = Math.pow(Math.max(0, 1 - Math.max(0, dt) / bassPumpDecay), 1.7);
          if (p > pulse) pulse = p;
        }
      }
      bassPumpHit = pulse * reactiveIntensity;
    }
  }
  const scaledPump = bassPumpHit * bassPumpStrength;

  // Extra Beat-Reactive FX on heavy bass hits
  let fxRotate = 0;
  if (reactiveFx === 'bass-pump') {
    fxZoom += scaledPump * 0.16;
  } else if (reactiveFx === 'zoom-tilt') {
    fxZoom += scaledPump * 0.13;
    const tiltDir = Math.floor(t / Math.max(0.25, beatDur)) % 2 === 0 ? 1 : -1;
    fxRotate = tiltDir * scaledPump * 0.045;
  } else if (reactiveFx === 'shake' && heavyBeat > 0.05) {
    const amp = heavyBeat * bassPumpStrength * 14 * scale;
    fxShiftX += Math.sin(t * 130) * amp;
    fxShiftY += Math.cos(t * 145) * amp * 0.7;
    fxZoom = Math.max(fxZoom, 1.04 + heavyBeat * bassPumpStrength * 0.05);
  }

  // Active clips
  const activeIds =
    variation.clipIds && variation.clipIds.length
      ? variation.clipIds
      : ['gen_neon_pulse', 'gen_vhs_sunset', 'gen_liquid_chrome'];
  const activeClips = activeIds.map((id) => clipsById.get(id)).filter(Boolean);

  // Outro check
  const outroEnabled = Boolean(variation.outro?.enabled);
  const outroDur = outroEnabled ? Math.min(variation.outro.duration || 2.5, duration * 0.45) : 0;
  const outroStart = duration - outroDur;
  const inOutro = outroEnabled && t >= outroStart;

  // Draw Footage with Color Grading & Beat FX
  ctx.save();
  if (fxRotate !== 0) {
    ctx.translate(width / 2 + fxShiftX, height / 2 + fxShiftY);
    ctx.rotate(fxRotate);
    ctx.translate(-width / 2, -height / 2);
  } else if (fxShiftX !== 0 || fxShiftY !== 0) {
    ctx.translate(fxShiftX, fxShiftY);
  }
  const lookFilter = COLOR_LOOK_FILTERS[variation.colorLook || 'none'] || 'none';
  if (lookFilter !== 'none') ctx.filter = lookFilter;

  if (activeClips.length > 0) {
    const clip =
      variation.videoMode === 'single-video'
        ? activeClips[0]
        : activeClips[cutIndex % activeClips.length];

    if (clip.kind === 'generative') {
      drawGenerativeScene(ctx, width, height, clip, t, energyPulse, cutIndex);
    } else if (clip.kind === 'video' && clip.element) {
      drawVideoClip(
        ctx,
        width,
        height,
        clip,
        variation.videoMode === 'single-video' ? t : localCutTime,
        cutIndex,
        fxZoom,
        Boolean(state.isPlaying),
        Boolean(state.cutChanged),
        variation.videoMode !== 'single-video',
        Boolean(state.isExporting)
      );
    } else if (clip.kind === 'image' && clip.element) {
      drawImageClip(ctx, width, height, clip, localCutTime, fxZoom);
    }
  }
  ctx.restore();

  // Flash transition on beat cut
  if (beatFx === 'flash' && cutImpulse > 0.05) {
    ctx.fillStyle = `rgba(255, 255, 255, ${(cutImpulse * cutImpulse * 0.65).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  // Dip-to-black quick fade transition on cut
  if (clipTransition === 'fade' && cutIndex > 0 && localCutTime < 0.18) {
    const p = 1 - localCutTime / 0.18;
    ctx.fillStyle = `rgba(0, 0, 0, ${(p * p * 0.72).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  // Heavy-Beat Reactive Flash overlay
  if (reactiveFx === 'flash-beat' && scaledPump > 0.06) {
    ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.55, scaledPump * 0.36).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  // Heavy-Beat Reactive Overlays (Glow, RGB Split edges, Vignette Pulse)
  if (reactiveFx === 'glow' && heavyBeat > 0.04) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const g = ctx.createRadialGradient(width / 2, height / 2, width * 0.08, width / 2, height / 2, height * 0.6);
    g.addColorStop(0, `rgba(255, 255, 255, ${(heavyBeat * 0.42).toFixed(3)})`);
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  } else if (reactiveFx === 'rgb-split' && heavyBeat > 0.05) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const shift = Math.round(heavyBeat * 14 * scale);
    ctx.fillStyle = `rgba(255, 20, 90, ${(heavyBeat * 0.24).toFixed(3)})`;
    ctx.fillRect(0, 0, shift * 2.5, height);
    ctx.fillStyle = `rgba(0, 225, 255, ${(heavyBeat * 0.24).toFixed(3)})`;
    ctx.fillRect(width - shift * 2.5, 0, shift * 2.5, height);
    // Subtle center chromatic halo
    const rg = ctx.createLinearGradient(0, 0, width, 0);
    rg.addColorStop(0, `rgba(255, 0, 85, ${(heavyBeat * 0.2).toFixed(3)})`);
    rg.addColorStop(0.5, 'rgba(0,0,0,0)');
    rg.addColorStop(1, `rgba(0, 229, 255, ${(heavyBeat * 0.2).toFixed(3)})`);
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Subtle vignette for depth & legibility (pulses stronger when reactiveFx === 'vignette')
  if (reactiveFx === 'vignette' && heavyBeat > 0.02) {
    const vigEdgeAlpha = Math.min(0.88, 0.48 + heavyBeat * 0.42);
    const vig = ctx.createRadialGradient(
      width / 2,
      height / 2,
      width * (0.22 - heavyBeat * 0.06),
      width / 2,
      height / 2,
      height * 0.68
    );
    vig.addColorStop(0, 'rgba(0,0,0,0.03)');
    vig.addColorStop(1, `rgba(0,0,0,${vigEdgeAlpha.toFixed(3)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
  } else {
    const vig = getCachedVignette(ctx, width, height);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
  }

  // Optional 35mm Film Grain
  if (variation.filmGrain) {
    drawFilmGrain(ctx, width, height, t);
  }

  // Beat-Reactive Visual Overlay (Audio Bars / Vinyl / Sticker / Halo)
  if (!inOutro && variation.beatOverlay && variation.beatOverlay !== 'none') {
    drawBeatOverlay(
      ctx,
      width,
      height,
      scale,
      variation,
      state.beatOverlayImage || coverImage,
      t,
      energyPulse,
      heavyBeat
    );
  }

  // Cinematic bars
  if (variation.cinematicBars) {
    const barH = Math.round(height * 0.11);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, barH);
    ctx.fillRect(0, height - barH, width, barH);
  }

  // Overlays: Outro or Kinetic Text/Hook
  if (inOutro) {
    const outroProgress = Math.min(1, (t - outroStart) / Math.max(0.25, Math.min(0.6, outroDur)));
    drawCoverArtOutro(ctx, width, height, scale, coverImage, variation.outro, outroProgress);
  } else {
    drawTextOverlays(ctx, width, height, scale, variation, state.lyrics, t, duration, energyPulse);
  }

  ctx.restore();
  return { cutIndex, beatPulse: energyPulse };
}

let _vignetteCache = new Map();
function getCachedVignette(ctx, width, height) {
  const key = `${width}x${height}`;
  let grad = _vignetteCache.get(key);
  if (!grad) {
    grad = ctx.createRadialGradient(width / 2, height / 2, width * 0.22, width / 2, height / 2, height * 0.68);
    grad.addColorStop(0, 'rgba(0,0,0,0.03)');
    grad.addColorStop(1, 'rgba(0,0,0,0.52)');
    if (_vignetteCache.size > 4) _vignetteCache.clear();
    _vignetteCache.set(key, grad);
  }
  return grad;
}

let _grainTile = null;
function getGrainTile() {
  if (_grainTile) return _grainTile;
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 160;
  const gctx = c.getContext('2d');
  const img = gctx.createImageData(c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.random() > 0.5 ? 255 : 0;
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = Math.random() < 0.08 ? 22 : 0;
  }
  gctx.putImageData(img, 0, 0);
  _grainTile = c;
  return c;
}

function drawFilmGrain(ctx, width, height, t) {
  const tile = getGrainTile();
  const seed = Math.floor(t * 24);
  const ox = (seed * 53) % tile.width;
  const oy = (seed * 97) % tile.height;
  ctx.save();
  ctx.globalAlpha = 0.65;
  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    ctx.translate(-ox, -oy);
    ctx.fillStyle = pattern;
    ctx.fillRect(ox, oy, width, height);
  }
  ctx.restore();
}

function drawCoverFit(ctx, el, width, height, zoom = 1, focalX = 50) {
  const sw = el.videoWidth || el.naturalWidth || el.width || width;
  const sh = el.videoHeight || el.naturalHeight || el.height || height;
  if (!sw || !sh) return;
  const baseScale = Math.max(width / sw, height / sh) * Math.max(1, zoom);
  const dw = sw * baseScale;
  const dh = sh * baseScale;
  const fx = Math.max(0, Math.min(100, Number(focalX ?? 50))) / 100;
  const dx = (width - dw) * fx;
  const dy = (height - dh) / 2;
  ctx.drawImage(el, dx, dy, dw, dh);
}

function getFallbackThumb(clip) {
  if (!clip.thumbDataUrl) return null;
  if (!clip._thumbImg) {
    const img = new Image();
    img.src = clip.thumbDataUrl;
    clip._thumbImg = img;
  }
  return clip._thumbImg.complete && clip._thumbImg.naturalWidth > 0 ? clip._thumbImg : null;
}

export function computeVideoTargetTime(clip, targetTime, cutIndex, useHighlights = true) {
  const video = clip.element;
  const rawDur =
    video && Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : Number(clip.duration) || 5;
  const tStart = Math.max(0, Math.min(rawDur - 0.2, Number(clip.trimStart) || 0));
  const tEnd = Math.max(tStart + 0.2, Math.min(rawDur, Number(clip.trimEnd) || rawDur));
  const span = Math.max(0.2, tEnd - tStart);

  let desired;
  const validHighlights =
    useHighlights && Array.isArray(clip.highlights) && clip.highlights.length > 0
      ? clip.highlights.filter((h) => h >= tStart && h < tEnd - 0.35)
      : [];

  if (validHighlights.length > 0) {
    const anchor = validHighlights[cutIndex % validHighlights.length];
    const maxAdvance = Math.max(0.3, tEnd - anchor);
    desired = anchor + (targetTime % maxAdvance);
  } else if (useHighlights && span > 2.0) {
    // Golden-ratio spread across the entire video so every cut jumps to a distinct position
    const frac = (cutIndex * 0.381966) % 1;
    const anchor = tStart + frac * Math.max(0.4, span - 1.4);
    const maxAdvance = Math.max(0.3, tEnd - anchor);
    desired = anchor + (targetTime % maxAdvance);
  } else {
    desired = tStart + (targetTime % span);
  }

  return { desired: Math.max(tStart, Math.min(tEnd - 0.04, desired)), tStart, tEnd, span };
}

function drawVideoClip(
  ctx,
  width,
  height,
  clip,
  targetTime,
  cutIndex,
  fxZoom,
  isPlaying,
  forceSeek,
  useHighlights = true,
  isExporting = false
) {
  const video = clip.element;
  const { desired, tStart, tEnd } = computeVideoTargetTime(clip, targetTime, cutIndex, useHighlights);

  const cutChangedForClip = clip._lastCutIndex !== cutIndex;
  clip._lastCutIndex = cutIndex;

  if (!isExporting) {
    if (isPlaying) {
      if (video.paused && video.readyState >= 1) video.play().catch(() => {});
      const outOfBounds = video.currentTime < tStart - 0.12 || video.currentTime >= tEnd - 0.06;
      if ((forceSeek || cutChangedForClip || outOfBounds) && Math.abs(video.currentTime - desired) > 0.14) {
        try {
          video.currentTime = desired;
        } catch {}
      }
    } else {
      if (!video.paused) video.pause();
      if (Math.abs(video.currentTime - desired) > 0.08 && !video.seeking) {
        try {
          video.currentTime = desired;
        } catch {}
      }
    }
  }

  const userZoom = Number(clip.zoom) || 1;
  const totalZoom = userZoom * fxZoom;
  const focalX = clip.focalX ?? 50;

function cacheLastGoodFrame(clip, video, maxWidth = 480) {
  if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;
  const cw = Math.min(maxWidth, video.videoWidth);
  const ch = Math.max(1, Math.round((cw / video.videoWidth) * video.videoHeight));
  if (!clip._lastFrameCanvas) {
    clip._lastFrameCanvas = document.createElement('canvas');
  }
  if (clip._lastFrameCanvas.width !== cw || clip._lastFrameCanvas.height !== ch) {
    clip._lastFrameCanvas.width = cw;
    clip._lastFrameCanvas.height = ch;
  }
  try {
    const fctx = clip._lastFrameCanvas.getContext('2d');
    fctx.drawImage(video, 0, 0, cw, ch);
    clip._hasCachedFrame = true;
  } catch {}
}

function drawFallbackClipVisual(ctx, width, height, clip, totalZoom, focalX) {
  if (clip._hasCachedFrame && clip._lastFrameCanvas) {
    drawCoverFit(ctx, clip._lastFrameCanvas, width, height, totalZoom, focalX);
    return true;
  }
  const thumb = getFallbackThumb(clip);
  if (thumb) {
    drawCoverFit(ctx, thumb, width, height, totalZoom, focalX);
    return true;
  }
  return false;
}

  // In deterministic export mode, prefer exact FFmpeg-extracted bitmap (0 stutter/lag even on huge 1080p60 long-GOP clips!)
  if (isExporting) {
    if (clip._exportFrameBitmap) {
      drawCoverFit(ctx, clip._exportFrameBitmap, width, height, totalZoom, focalX);
      return;
    }
    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      drawCoverFit(ctx, video, width, height, totalZoom, focalX);
      cacheLastGoodFrame(clip, video, 720);
      return;
    }
    drawFallbackClipVisual(ctx, width, height, clip, totalZoom, focalX);
    return;
  }

  // Preview mode: avoid black flash while mid-seek by drawing cached last good frame or thumb
  if (video.readyState >= 2 && !video.seeking && video.videoWidth > 0 && video.videoHeight > 0) {
    drawCoverFit(ctx, video, width, height, totalZoom, focalX);
    if (cutChangedForClip || !clip._hasCachedFrame) {
      cacheLastGoodFrame(clip, video, 480);
    }
  } else {
    drawFallbackClipVisual(ctx, width, height, clip, totalZoom, focalX);
  }
}

function drawBeatOverlay(ctx, width, height, scale, variation, overlayImg, t, energyPulse, heavyBeat) {
  const type = variation.beatOverlay || 'none';
  if (type === 'none') return;
  const pos = variation.beatOverlayPos || 'bottom';
  const userScale = (variation.beatOverlayScale || 100) / 100;
  const accent = variation.textColor || '#ffffff';

  const anchorY = pos === 'top' ? height * 0.21 : pos === 'center' ? height * 0.5 : height * 0.78;
  const cx = width / 2;

  ctx.save();

  if (type === 'bars') {
    const count = 18;
    const totalW = width * 0.62 * userScale;
    const gap = 5 * scale * userScale;
    const barW = Math.max(3 * scale, (totalW - gap * (count - 1)) / count);
    const maxH = 74 * scale * userScale;
    const startX = cx - totalW / 2;

    for (let i = 0; i < count; i++) {
      const norm = Math.abs((i - (count - 1) / 2) / ((count - 1) / 2));
      const arch = 1 - norm * 0.52;
      const wave = 0.5 + 0.5 * Math.sin(t * (7.5 + (i % 5) * 2.1) + i * 0.85);
      const h = Math.max(6 * scale, maxH * arch * (0.2 + energyPulse * 0.55 + heavyBeat * 0.45) * (0.45 + wave * 0.55));
      const bx = startX + i * (barW + gap);
      const by = anchorY - h / 2;

      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.78 + heavyBeat * 0.22;
      roundRect(ctx, bx, by, barW, h, barW / 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (type === 'halo') {
    const baseR = 86 * scale * userScale;
    const r1 = baseR * (1 + energyPulse * 0.14 + heavyBeat * 0.28);
    const r2 = baseR * (1.16 + heavyBeat * 0.48);

    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, (3 + heavyBeat * 4) * scale);
    ctx.globalAlpha = 0.55 + heavyBeat * 0.45;
    ctx.shadowColor = accent;
    ctx.shadowBlur = (14 + heavyBeat * 20) * scale;
    ctx.beginPath();
    ctx.arc(cx, anchorY, r1, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = Math.max(1.2, 1.8 * scale);
    ctx.globalAlpha = Math.max(0.08, 0.35 - heavyBeat * 0.2);
    ctx.beginPath();
    ctx.arc(cx, anchorY, r2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (type === 'vinyl') {
    const r = 64 * scale * userScale * (1 + energyPulse * 0.06 + heavyBeat * 0.14);
    ctx.translate(cx, anchorY);
    ctx.rotate(t * 1.65);

    // Outer shadow + vinyl disc
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 18 * scale;
    ctx.fillStyle = '#101014';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Vinyl grooves
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = Math.max(1, 1 * scale);
    for (let g = 0.48; g <= 0.88; g += 0.13) {
      ctx.beginPath();
      ctx.arc(0, 0, r * g, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Center label (uploaded image / cover art or accent disc)
    const labelR = r * 0.44;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, labelR, 0, Math.PI * 2);
    ctx.clip();
    if (overlayImg) {
      const iw = overlayImg.naturalWidth || 1;
      const ih = overlayImg.naturalHeight || 1;
      const s = Math.max((labelR * 2) / iw, (labelR * 2) / ih);
      ctx.drawImage(overlayImg, (-iw * s) / 2, (-ih * s) / 2, iw * s, ih * s);
    } else {
      ctx.fillStyle = accent;
      ctx.fillRect(-labelR, -labelR, labelR * 2, labelR * 2);
    }
    ctx.restore();

    // Spindle hole
    ctx.fillStyle = '#080809';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (type === 'sticker') {
    const beatScale = 1 + energyPulse * 0.08 + heavyBeat * 0.22;
    const tilt = Math.sin(t * 4.5) * 0.04 + (heavyBeat > 0.2 ? (Math.sin(t * 28) > 0 ? 0.05 : -0.05) * heavyBeat : 0);
    const size = 148 * scale * userScale * beatScale;

    ctx.translate(cx, anchorY);
    ctx.rotate(tilt);

    if (overlayImg) {
      const iw = overlayImg.naturalWidth || 1;
      const ih = overlayImg.naturalHeight || 1;
      const ratio = iw / ih;
      const dw = ratio >= 1 ? size : size * ratio;
      const dh = ratio >= 1 ? size / ratio : size;
      ctx.shadowColor = accent;
      ctx.shadowBlur = (10 + heavyBeat * 24) * scale;
      ctx.drawImage(overlayImg, -dw / 2, -dh / 2, dw, dh);
    } else {
      // Stylish fallback badge prompting user they can upload their own image/logo
      const r = size * 0.42;
      ctx.shadowColor = accent;
      ctx.shadowBlur = (12 + heavyBeat * 22) * scale;
      ctx.fillStyle = 'rgba(14, 14, 18, 0.82)';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = Math.max(2, 2.5 * scale);
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.font = `800 ${Math.round(r * 0.72)}px Syne, Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('♪', 0, 2 * scale);
    }
    ctx.restore();
  }
}

function drawImageClip(ctx, width, height, clip, localCutTime, fxZoom) {
  const userZoom = Number(clip.zoom) || 1;
  const zoom = userZoom * fxZoom * (1.03 + Math.min(0.12, localCutTime * 0.035));
  drawCoverFit(ctx, clip.element, width, height, zoom, clip.focalX ?? 50);
}

function drawGenerativeScene(ctx, width, height, scene, t, energyPulse, cutIndex) {
  const [c0, c1, c2] = scene.palette || ['#090910', '#8b5cf6', '#ec4899'];
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, c0);
  bg.addColorStop(0.58, c1);
  bg.addColorStop(1, c0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  const cx = width / 2;
  const cy = height / 2;

  if (scene.id === 'gen_acid_grid' || scene.id === 'gen_hyper_tunnel') {
    ctx.strokeStyle = c2;
    ctx.lineWidth = Math.max(1.5, width * 0.003);
    for (let i = 0; i < 10; i++) {
      const prog = (t * 0.9 + i / 10) % 1;
      const rad = prog * prog * width * 0.95 * (1 + energyPulse * 0.16);
      ctx.globalAlpha = (1 - prog) * 0.85;
      ctx.beginPath();
      if (scene.id === 'gen_acid_grid') ctx.rect(cx - rad, cy - rad * 1.4, rad * 2, rad * 2.8);
      else ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (scene.id === 'gen_noir_grain') {
    const sweep = Math.sin(t * 1.7 + cutIndex) * width * 0.35;
    const beam = ctx.createRadialGradient(cx + sweep, cy * 0.72, 10, cx, cy, height * 0.65);
    beam.addColorStop(0, `rgba(255,255,255,${0.28 + energyPulse * 0.26})`);
    beam.addColorStop(1, 'rgba(0,0,0,0.92)');
    ctx.fillStyle = beam;
    ctx.fillRect(0, 0, width, height);
  } else {
    for (let i = 0; i < 4; i++) {
      const angle = t * (0.7 + i * 0.22) + cutIndex * 1.4 + i * 1.7;
      const ox = cx + Math.cos(angle) * width * 0.32;
      const oy = cy + Math.sin(angle * 1.2) * height * 0.26;
      const r = width * (0.28 + energyPulse * 0.17 + (i % 2) * 0.12);
      const orb = ctx.createRadialGradient(ox, oy, 2, ox, oy, r);
      orb.addColorStop(0, i % 2 === 0 ? c2 : c1);
      orb.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.74;
      ctx.fillStyle = orb;
      ctx.beginPath();
      ctx.arc(ox, oy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawTextOverlays(ctx, width, height, scale, variation, lyrics, t, duration, energyPulse) {
  const mode = variation.textMode || 'both';
  if (mode === 'off') return;

  const hookDur = variation.hookDuration || 3.5;
  const showHook = (mode === 'hook' || mode === 'both') && variation.hookText?.trim() && t <= hookDur;
  const showLyrics = mode === 'lyrics' || mode === 'both';

  if (showHook) {
    drawHookOverlay(
      ctx,
      width,
      height,
      scale,
      variation.hookText.trim(),
      t,
      hookDur,
      variation.hookPos || 'top',
      (variation.hookScale || 100) / 100,
      variation.hookStyle || 'glass'
    );
  }

  if (showLyrics) {
    const lyricState = getActiveLyricState(lyrics, t, duration);
    if (lyricState) {
      const yCenter =
        showHook && (variation.hookPos || 'top') === 'center' ? height * 0.62 : height * 0.5;
      drawKineticLyrics(
        ctx,
        width,
        height,
        yCenter,
        scale,
        lyricState,
        variation,
        energyPulse,
        t
      );
    }
  }
}

function drawHookOverlay(ctx, width, height, scale, text, t, hookDur, pos, hookScale, hookStyle = 'glass') {
  const fade = t > hookDur - 0.3 ? Math.max(0, (hookDur - t) / 0.3) : Math.min(1, t / 0.16);
  const pop = t < 0.18 ? 0.92 + (t / 0.18) * 0.08 : 1;

  ctx.save();
  ctx.globalAlpha = fade;
  const fontSize = Math.round(21 * scale * hookScale * pop);
  ctx.font =
    hookStyle === 'note'
      ? `400 ${Math.round(fontSize * 1.18)}px "Indie Flower", cursive`
      : hookStyle === 'raw'
        ? `800 ${Math.round(fontSize * 1.08)}px Inter, sans-serif`
        : `700 ${fontSize}px Inter, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapText(ctx, text, width * 0.78);
  const lineH = fontSize * 1.28;
  const padX = 18 * scale;
  const padY = 10 * scale;
  const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const boxW = maxW + padX * 2;
  const boxH = lines.length * lineH + padY * 2;

  const yAnchor = pos === 'bottom' ? height * 0.73 : pos === 'center' ? height * 0.38 : height * 0.2;
  const bx = (width - boxW) / 2;
  const by = yAnchor - boxH / 2;

  if (hookStyle === 'pill') {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    roundRect(ctx, bx, by, boxW, boxH, 10 * scale);
    ctx.fill();
    ctx.fillStyle = '#09090b';
  } else if (hookStyle === 'glass') {
    ctx.fillStyle = 'rgba(10, 10, 14, 0.62)';
    roundRect(ctx, bx, by, boxW, boxH, 12 * scale);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = Math.max(1, 1.2 * scale);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
  } else {
    // 'raw' or 'note' — clean shadow caption without box
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 14 * scale;
    ctx.shadowOffsetY = 2 * scale;
    ctx.fillStyle = '#ffffff';
  }

  lines.forEach((line, idx) => {
    ctx.fillText(line, width / 2, by + padY + lineH * (idx + 0.5));
  });
  ctx.restore();
}

function drawKineticLyrics(ctx, width, height, yCenter, scale, lyricState, variation, energyPulse, t) {
  const style = TEXT_STYLES.find((s) => s.id === variation.textStyle) || TEXT_STYLES[5];
  const userScale = (variation.textScale || 100) / 100;
  const invert = Boolean(variation.invert);
  const color = invert ? '#ffffff' : (variation.textColor || style.defaultColor || '#ffffff');

  // Smooth word/phrase entrance animations
  const entrance = variation.lyricEntrance || 'pop';
  const enterProg = Math.min(1, lyricState.wordAge / 0.16);
  const easeOut = 1 - Math.pow(1 - enterProg, 3);
  let wordPop = 1 + energyPulse * 0.025;
  let entYOffset = 0;
  let entAlpha = 1;
  let entRotate = 0;
  let entBlurPx = 0;

  if (entrance === 'pop') {
    wordPop = 0.84 + easeOut * 0.16 + energyPulse * 0.025;
  } else if (entrance === 'slide-up') {
    entYOffset = (1 - easeOut) * 28 * scale;
    entAlpha = Math.min(1, enterProg * 1.4);
  } else if (entrance === 'fade') {
    entAlpha = Math.min(1, easeOut * 1.15);
    wordPop = 1 + energyPulse * 0.015;
  } else if (entrance === 'zoom-blur') {
    wordPop = 1.24 - easeOut * 0.24 + energyPulse * 0.02;
    entAlpha = Math.min(1, enterProg * 1.3);
    entBlurPx = (1 - easeOut) * 6 * scale;
  } else if (entrance === 'slam') {
    const slamProg = Math.min(1, lyricState.wordAge / 0.12);
    const slamEase = 1 - Math.pow(1 - slamProg, 4);
    wordPop = 1.58 - slamEase * 0.58 + energyPulse * 0.03;
    entAlpha = Math.min(1, slamProg * 2);
  } else if (entrance === 'tilt') {
    const dir = (lyricState.activeWordIndex % 2 === 0 ? 1 : -1);
    entRotate = dir * (1 - easeOut) * 0.14;
    wordPop = 0.88 + easeOut * 0.12 + energyPulse * 0.025;
    entAlpha = Math.min(1, enterProg * 1.4);
  }

  const formatWord = (w) => {
    let out = String(w || '');
    if (style.id === 'blur' || style.id === 'hollow') out = out.replace(/,/g, '');
    if (style.uppercase) out = out.toUpperCase();
    if (style.lowercase) out = out.toLowerCase();
    return out;
  };

  ctx.save();
  if (entAlpha < 0.999) {
    ctx.globalAlpha = Math.max(0, Math.min(1, entAlpha));
  }
  if (entYOffset !== 0 || entRotate !== 0) {
    ctx.translate(width / 2, yCenter + entYOffset);
    if (entRotate !== 0) ctx.rotate(entRotate);
    ctx.translate(-width / 2, -yCenter);
  }
  if (entBlurPx > 0.25 && !invert) {
    ctx.filter = `blur(${entBlurPx.toFixed(1)}px)`;
  }
  if (invert) {
    ctx.globalCompositeOperation = 'difference';
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const setFont = (px) => {
    const fStyle = style.fontStyle ? `${style.fontStyle} ` : '';
    ctx.font = `${fStyle}${style.fontWeight} ${Math.round(px)}px ${style.fontFamily}`;
  };

  // Explicit user override for lyric display mode ('auto' | 'word' | 'karaoke' | 'phrase')
  const displayMode = variation.lyricDisplayMode || 'auto';
  const effectiveReveal =
    displayMode === 'word'
      ? 'single'
      : displayMode === 'karaoke'
        ? 'karaoke'
        : displayMode === 'phrase'
          ? 'phrase'
          : style.revealMode;

  // 1. SINGLE WORD GIANT REVEAL (Viryl signature: BLUR, BOLD, INKED, HOLLOW, or user forced '1 Palabra')
  if (effectiveReveal === 'single') {
    const word = formatWord(lyricState.activeWord);
    let px = style.baseSize * scale * userScale * wordPop;
    setFont(px);
    const measured = ctx.measureText(word).width;
    const maxW = width * 0.84;
    if (measured > maxW && measured > 0) {
      px = px * (maxW / measured);
      setFont(px);
    }

    if (style.blurPx && !invert) {
      ctx.filter = `blur(${(style.blurPx * scale * (1 - Math.min(0.45, lyricState.wordAge * 2))).toFixed(1)}px)`;
    }

    if (style.outline) {
      ctx.lineWidth = Math.max(2, px * 0.042);
      ctx.strokeStyle = color;
      ctx.strokeText(word, width / 2, yCenter);
    } else {
      if (!invert) {
        ctx.shadowColor = 'rgba(0,0,0,0.65)';
        ctx.shadowBlur = 16 * scale;
      }
      ctx.fillStyle = color;
      ctx.fillText(word, width / 2, yCenter);
    }
    ctx.restore();
    return;
  }

  // 2. BRAT BLOCK REVEAL
  if (effectiveReveal === 'block') {
    const revealed = formatWord(lyricState.words.slice(0, lyricState.activeWordIndex + 1).join(' '));
    const px = style.baseSize * scale * userScale;
    setFont(px);
    const lines = wrapText(ctx, revealed, width * 0.76);
    const lineH = px * 1.16;
    const padX = 24 * scale;
    const padY = 16 * scale;
    const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const boxH = lines.length * lineH + padY * 2;
    const by = yCenter - boxH / 2;

    if (!invert) {
      ctx.fillStyle = '#8ace00';
      ctx.fillRect((width - maxW) / 2 - padX, by, maxW + padX * 2, boxH);
      ctx.fillStyle = '#090909';
    } else {
      ctx.fillStyle = '#ffffff';
    }
    lines.forEach((l, i) => ctx.fillText(l, width / 2, by + padY + lineH * (i + 0.5)));
    ctx.restore();
    return;
  }

  // 3. SUBTITLE / CLEAN PHRASE (when forced to 'phrase' or subtitle style)
  if (effectiveReveal === 'subtitle' || effectiveReveal === 'phrase') {
    const phrase = formatWord(lyricState.text);
    const px = Math.min(style.baseSize, 42) * scale * userScale;
    setFont(px);
    const lines = wrapText(ctx, phrase, width * 0.8);
    const lineH = px * 1.24;
    const baseY = effectiveReveal === 'subtitle' ? height * 0.74 : yCenter;
    const phraseFade = Math.min(1, lyricState.lineAge / 0.14);
    ctx.globalAlpha = phraseFade;
    lines.forEach((l, i) => {
      const ly = baseY + (i - (lines.length - 1) / 2) * lineH;
      if (!invert && (style.strokePx || effectiveReveal === 'subtitle')) {
        ctx.lineWidth = Math.max(3, (style.strokePx || 5) * scale);
        ctx.strokeStyle = '#000000';
        ctx.lineJoin = 'round';
        ctx.strokeText(l, width / 2, ly);
      } else if (!invert) {
        ctx.shadowColor = 'rgba(0,0,0,0.75)';
        ctx.shadowBlur = 14 * scale;
      }
      ctx.fillStyle = color;
      ctx.fillText(l, width / 2, ly);
    });
    ctx.restore();
    return;
  }

  // 4. POSTER EDITORIAL (Elegant) & STACK (League)
  if (effectiveReveal === 'poster' || effectiveReveal === 'stack') {
    const visibleWords = lyricState.words.slice(0, lyricState.activeWordIndex + 1).map(formatWord);
    const px = style.baseSize * scale * userScale;
    setFont(px);
    const lines = wrapText(ctx, visibleWords.join(' '), width * 0.8);
    const lineH = px * (style.revealMode === 'stack' ? 0.94 : 1.08);
    const startY = yCenter - ((lines.length - 1) * lineH) / 2;
    ctx.fillStyle = color;
    if (!invert) {
      ctx.shadowColor = 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = 12 * scale;
    }
    lines.forEach((l, i) => ctx.fillText(l, width / 2, startY + i * lineH));
    ctx.restore();
    return;
  }

  // 5. FLASH (GLITCH), BURST (EDGY) — Single word kinetic punch
  if (effectiveReveal === 'flash' || effectiveReveal === 'burst') {
    const displayText = formatWord(lyricState.activeWord);
    const burstBoost = style.revealMode === 'burst' ? 1 + energyPulse * 0.1 : 1;
    let px = style.baseSize * scale * userScale * wordPop * burstBoost;
    setFont(px);
    const measured = ctx.measureText(displayText).width;
    if (measured > width * 0.84 && measured > 0) {
      px = px * ((width * 0.84) / measured);
      setFont(px);
    }

    if (style.revealMode === 'flash') {
      const jit = Math.sin(t * 58) * 4 * scale;
      ctx.fillStyle = '#ff0055';
      ctx.fillText(displayText, width / 2 - 3.5 * scale + jit, yCenter);
      ctx.fillStyle = '#00e5ff';
      ctx.fillText(displayText, width / 2 + 3.5 * scale - jit, yCenter);
      ctx.fillStyle = color;
      ctx.fillText(displayText, width / 2, yCenter);
    } else {
      if (!invert) {
        ctx.shadowColor = 'rgba(0,0,0,0.75)';
        ctx.shadowBlur = 16 * scale;
      }
      ctx.fillStyle = color;
      ctx.fillText(displayText, width / 2, yCenter);
    }
    ctx.restore();
    return;
  }

  // 6. KARAOKE-STYLE LINE REVEAL (auto-windows long phrases into crisp 4-word chunks)
  const allWords = lyricState.words.map(formatWord);
  const chunkSize = 4;
  const chunkIdx = Math.floor(lyricState.activeWordIndex / chunkSize);
  const startW = allWords.length > 5 ? chunkIdx * chunkSize : 0;
  const endW = allWords.length > 5 ? Math.min(allWords.length, startW + chunkSize) : allWords.length;
  const words = allWords.slice(startW, endW);
  const localActiveIdx = lyricState.activeWordIndex - startW;

  const px = Math.min(style.baseSize, 46) * scale * userScale;
  setFont(px);

  if (style.revealMode === 'script') {
    ctx.translate(width / 2, yCenter);
    ctx.rotate(-0.04);
    ctx.translate(-width / 2, -yCenter);
  }

  // Wrap word objects into lines
  const wrappedLines = [];
  let curLine = [];
  let curText = '';
  const maxW = width * 0.82;
  words.forEach((w, idx) => {
    const test = curText ? `${curText} ${w}` : w;
    if (ctx.measureText(test).width > maxW && curLine.length > 0) {
      wrappedLines.push(curLine);
      curLine = [{ word: w, idx }];
      curText = w;
    } else {
      curLine.push({ word: w, idx });
      curText = test;
    }
  });
  if (curLine.length) wrappedLines.push(curLine);

  const lineH = px * 1.24;
  const startY = yCenter - ((wrappedLines.length - 1) * lineH) / 2;
  const spaceW = ctx.measureText(' ').width;

  ctx.textAlign = 'left';
  wrappedLines.forEach((lineWords, li) => {
    const ly = startY + li * lineH;
    const totalW =
      lineWords.reduce((acc, item) => acc + ctx.measureText(item.word).width, 0) +
      spaceW * Math.max(0, lineWords.length - 1);
    let cursorX = (width - totalW) / 2;

    for (const item of lineWords) {
      const wWidth = ctx.measureText(item.word).width;
      const isPast = item.idx < localActiveIdx;
      const isActive = item.idx === localActiveIdx;

      ctx.save();
      ctx.globalAlpha = isActive ? 1 : isPast ? 0.92 : 0.36;
      const yOffset = isActive ? -3 * scale * easeOut : 0;

      if (style.strokePx && !invert) {
        ctx.lineWidth = Math.max(3, style.strokePx * scale);
        ctx.strokeStyle = '#000000';
        ctx.lineJoin = 'round';
        ctx.strokeText(item.word, cursorX, ly + yOffset);
      } else if (!invert) {
        ctx.shadowColor = 'rgba(0,0,0,0.75)';
        ctx.shadowBlur = 12 * scale;
        ctx.shadowOffsetY = 2 * scale;
      }

      const hlColor = variation.lyricHighlightColor && !invert ? variation.lyricHighlightColor : null;
      ctx.fillStyle = isActive && hlColor ? hlColor : color;
      ctx.fillText(item.word, cursorX, ly + yOffset);
      ctx.restore();

      cursorX += wWidth + spaceW;
    }
  });

  ctx.restore();
}

function drawCoverArtOutro(ctx, width, height, scale, coverImage, outro, progress) {
  ctx.save();
  ctx.globalAlpha = progress;
  ctx.fillStyle = 'rgba(6, 6, 8, 0.88)';
  ctx.fillRect(0, 0, width, height);

  const boxSize = Math.round(248 * scale);
  const bx = (width - boxSize) / 2;
  const by = height * 0.3;

  if (coverImage) {
    ctx.save();
    ctx.translate(bx, by);
    roundRect(ctx, 0, 0, boxSize, boxSize, 16 * scale);
    ctx.clip();
    drawCoverFit(ctx, coverImage, boxSize, boxSize, 1);
    ctx.restore();
  } else {
    const grad = ctx.createLinearGradient(bx, by, bx + boxSize, by + boxSize);
    grad.addColorStop(0, '#27272a');
    grad.addColorStop(1, '#09090b');
    ctx.fillStyle = grad;
    roundRect(ctx, bx, by, boxSize, boxSize, 16 * scale);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${Math.round(28 * scale)}px Syne, Inter, sans-serif`;
  ctx.fillText(outro.songTitle || 'Nuevo Single', width / 2, by + boxSize + 46 * scale);

  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = `500 ${Math.round(18 * scale)}px Inter, sans-serif`;
  ctx.fillText(outro.artistName || '@artista', width / 2, by + boxSize + 80 * scale);

  ctx.fillStyle = '#b9ff5f';
  ctx.font = `600 ${Math.round(13 * scale)}px "JetBrains Mono", monospace`;
  ctx.fillText('OUT NOW', width / 2, by + boxSize + 124 * scale);

  ctx.restore();
}

function wrapText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
