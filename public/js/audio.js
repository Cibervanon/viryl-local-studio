export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.buffer = null;
    this.peaks = [];
    this.duration = 0;
    this.sourceNode = null;
    this.gainNode = null;
    this.isPlaying = false;
    this.muted = false;
    this.startedAtCtxTime = 0;
    this.playStartOffset = 0;
    this.tapTimes = [];
    this.segmentAnalysis = null;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.gainNode.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  async loadFromUrl(url) {
    this.ensureContext();
    const res = await fetch(url);
    if (!res.ok) throw new Error('No se pudo cargar el archivo de audio.');
    const arrayBuffer = await res.arrayBuffer();
    this.buffer = await this.ctx.decodeAudioData(arrayBuffer);
    this.duration = this.buffer.duration;
    this.peaks = this.computePeaks(this.buffer, 260);
    const detectedBpm = this.detectBpm(this.buffer);
    return {
      duration: this.duration,
      bpm: detectedBpm,
      peaks: this.peaks,
    };
  }

  computePeaks(buffer, bins) {
    const channel = buffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channel.length / bins));
    const peaks = new Float32Array(bins);
    let maxPeak = 0.001;
    for (let i = 0; i < bins; i++) {
      const start = i * blockSize;
      const end = Math.min(channel.length, start + blockSize);
      let sum = 0;
      const step = Math.max(1, Math.floor((end - start) / 120));
      let count = 0;
      for (let j = start; j < end; j += step) {
        sum += Math.abs(channel[j]);
        count++;
      }
      const avg = count ? sum / count : 0;
      peaks[i] = avg;
      if (avg > maxPeak) maxPeak = avg;
    }
    return Array.from(peaks, (v) => v / maxPeak);
  }

  /**
   * Analyzes the active song slice for real energy envelope (audio-reactive FX),
   * percussive onset peaks (smart musical cuts), and the biggest energy drop.
   */
  analyzeSegment(startSec, durationSec) {
    if (!this.buffer) {
      this.segmentAnalysis = null;
      return null;
    }
    const sr = this.buffer.sampleRate;
    const data = this.buffer.getChannelData(0);
    const s0 = Math.max(0, Math.floor(startSec * sr));
    const s1 = Math.min(data.length, Math.floor((startSec + durationSec) * sr));
    const totalSamples = s1 - s0;
    if (totalSamples < sr * 0.5) {
      this.segmentAnalysis = null;
      return null;
    }

    const envRate = 50; // 50 Hz (20ms frames)
    const hop = Math.max(1, Math.floor(sr / envRate));
    const frames = Math.floor(totalSamples / hop);
    const rms = new Float32Array(frames);
    let maxRms = 0.0001;

    for (let i = 0; i < frames; i++) {
      const base = s0 + i * hop;
      let sum = 0;
      let count = 0;
      for (let j = 0; j < hop; j += 4) {
        const v = data[base + j] || 0;
        sum += v * v;
        count++;
      }
      const val = Math.sqrt(sum / Math.max(1, count));
      rms[i] = val;
      if (val > maxRms) maxRms = val;
    }

    // Normalize 0..1 energy curve
    const energyCurve = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      energyCurve[i] = rms[i] / maxRms;
    }

    // Onset flux (positive energy jump)
    const flux = new Float32Array(frames);
    let maxFlux = 0.0001;
    for (let i = 1; i < frames; i++) {
      const d = energyCurve[i] - energyCurve[i - 1];
      flux[i] = d > 0 ? d : 0;
      if (flux[i] > maxFlux) maxFlux = flux[i];
    }

    // Local adaptive threshold peak picking for musical onsets
    const onsets = [];
    const win = 15; // 300ms window
    for (let i = 2; i < frames - 2; i++) {
      const f = flux[i] / maxFlux;
      if (f < 0.16) continue;
      if (f < flux[i - 1] / maxFlux || f < flux[i + 1] / maxFlux) continue;

      let localSum = 0;
      let localCount = 0;
      for (let k = Math.max(0, i - win); k <= Math.min(frames - 1, i + win); k++) {
        localSum += flux[k] / maxFlux;
        localCount++;
      }
      const localAvg = localSum / Math.max(1, localCount);
      if (f > localAvg * 1.65) {
        onsets.push({
          time: Number((i / envRate).toFixed(3)),
          strength: Number(f.toFixed(3)),
          energy: Number(energyCurve[i].toFixed(3)),
        });
      }
    }

    // Detect main drop (largest jump between 1.5s before and 1.5s after)
    let dropTime = null;
    let bestJump = 0.12;
    const dropWin = Math.floor(1.5 * envRate);
    for (let i = dropWin; i < frames - dropWin; i += 2) {
      let before = 0;
      let after = 0;
      for (let k = 0; k < dropWin; k++) {
        before += energyCurve[i - k];
        after += energyCurve[i + k];
      }
      const jump = (after - before) / dropWin;
      if (jump > bestJump) {
        bestJump = jump;
        dropTime = Number((i / envRate).toFixed(2));
      }
    }

    this.segmentAnalysis = {
      envRate,
      durationSec,
      energyCurve,
      onsets,
      dropTime,
    };
    return this.segmentAnalysis;
  }

  getEnergyAt(relativeTime) {
    const a = this.segmentAnalysis;
    if (!a || !a.energyCurve?.length) return 0;
    const idx = Math.max(0, Math.min(a.energyCurve.length - 1, Math.floor(relativeTime * a.envRate)));
    return a.energyCurve[idx] || 0;
  }

  detectBpm(buffer) {
    try {
      const data = buffer.getChannelData(0);
      const sr = buffer.sampleRate;
      const maxSamples = Math.min(data.length, sr * 45);
      const offset = data.length > maxSamples ? Math.floor((data.length - maxSamples) / 2) : 0;

      const hop = Math.floor(sr * 0.01);
      const frames = Math.floor(maxSamples / hop);
      if (frames < 200) return 120;

      const env = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        const base = offset + i * hop;
        for (let j = 0; j < hop; j += 4) {
          const s = data[base + j] || 0;
          sum += s * s;
        }
        env[i] = Math.sqrt(sum / (hop / 4));
      }

      const onset = new Float32Array(frames);
      for (let i = 1; i < frames; i++) {
        const diff = env[i] - env[i - 1];
        onset[i] = diff > 0 ? diff : 0;
      }

      const minBpm = 70;
      const maxBpm = 175;
      const envRate = sr / hop;
      let bestBpm = 120;
      let bestScore = -1;

      for (let bpm = minBpm; bpm <= maxBpm; bpm += 1) {
        const lag = Math.round((60 / bpm) * envRate);
        let score = 0;
        const limit = frames - lag;
        for (let i = 0; i < limit; i++) {
          score += onset[i] * onset[i + lag];
        }
        const weight = bpm >= 92 && bpm <= 148 ? 1.12 : 1.0;
        score *= weight;
        if (score > bestScore) {
          bestScore = score;
          bestBpm = bpm;
        }
      }
      return Math.round(bestBpm);
    } catch {
      return 120;
    }
  }

  registerTap() {
    const now = performance.now();
    if (this.tapTimes.length > 0 && now - this.tapTimes[this.tapTimes.length - 1] > 2000) {
      this.tapTimes = [];
    }
    this.tapTimes.push(now);
    if (this.tapTimes.length > 8) this.tapTimes.shift();
    if (this.tapTimes.length < 2) return null;

    let totalDiff = 0;
    for (let i = 1; i < this.tapTimes.length; i++) {
      totalDiff += this.tapTimes[i] - this.tapTimes[i - 1];
    }
    const avgMs = totalDiff / (this.tapTimes.length - 1);
    const bpm = Math.round((60000 / avgMs) * 2) / 2;
    return Math.max(50, Math.min(220, bpm));
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = muted ? 0 : 1;
    }
  }

  playSegment(segmentStart, segmentDuration, relativeOffset = 0) {
    this.stop();
    if (!this.buffer) return;
    this.ensureContext();
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.gainNode);
    this.gainNode.gain.value = this.muted ? 0 : 1;

    const absStart = Math.max(0, Math.min(this.duration - 0.1, segmentStart + relativeOffset));
    const remaining = Math.max(0.05, segmentDuration - relativeOffset);
    src.start(0, absStart, remaining);

    this.sourceNode = src;
    this.isPlaying = true;
    this.startedAtCtxTime = this.ctx.currentTime;
    this.playStartOffset = relativeOffset;
  }

  stop() {
    if (this.sourceNode) {
      try {
        this.sourceNode.stop();
        this.sourceNode.disconnect();
      } catch {}
      this.sourceNode = null;
    }
    this.isPlaying = false;
  }

  getRelativeTime() {
    if (!this.isPlaying || !this.ctx) return this.playStartOffset;
    return this.playStartOffset + (this.ctx.currentTime - this.startedAtCtxTime);
  }
}

export function computeBeatCuts(duration, bpm, beatStep = 2, offset = 0) {
  const safeBpm = Math.max(50, Math.min(220, Number(bpm) || 120));
  const beatDur = 60 / safeBpm;
  const cutInterval = beatDur * Math.max(0.5, Number(beatStep) || 2);
  const cuts = [0];
  let t = cutInterval + (Number(offset) || 0);
  while (t <= 0.05) t += cutInterval;
  while (t < duration - 0.05) {
    cuts.push(Number(t.toFixed(3)));
    t += cutInterval;
  }
  return { cuts, beatDur, cutInterval };
}

function snapToNearestOnset(targetT, onsets, maxDelta = 0.14) {
  if (!onsets || onsets.length === 0) return targetT;
  let best = targetT;
  let bestScore = -1;
  for (const o of onsets) {
    const dist = Math.abs(o.time - targetT);
    if (dist <= maxDelta) {
      // Favor stronger percussive hits close to targetT
      const score = o.strength * (1 - dist / (maxDelta * 1.2));
      if (score > bestScore) {
        bestScore = score;
        best = o.time;
      }
    }
  }
  return best;
}

/**
 * Intelligent musical cut generator — ALL musical styles adapt to the actual song's
 * real BPM, energy curve, percussive onsets, and detected drop:
 * - 'smart': dynamic energy + transients (slow in calm sections, fast on drop/kicks)
 * - 'build-drop': locks onto real detected drop (slow intro -> accelerating pre-drop -> snapped drop hits)
 * - 'syncopated': Trap/Urbano groove [1.5, 1.5, 1, 2, 1, 0.5, 0.5] snapped to real audio hits
 * - 'cinematic': slow emotional phrasing (~4-6 beats) snapped to strongest energy peaks
 * - 'manual': user's Tap-to-Cut timestamps
 * - 'fixed': classic metronomic beat interval
 */
export function computeSmartCuts({
  duration,
  bpm,
  beatStep = 2,
  offset = 0,
  cutPattern = 'smart',
  manualCuts = [],
  analysis = null,
}) {
  const safeBpm = Math.max(50, Math.min(220, Number(bpm) || 120));
  const beatDur = 60 / safeBpm;
  const off = Number(offset) || 0;
  const onsets = analysis?.onsets || [];

  // 1. Manual Tap-to-Cut
  if (cutPattern === 'manual') {
    const cleaned = Array.from(
      new Set([0, ...(manualCuts || []).map((t) => Number(Number(t).toFixed(3))).filter((t) => t > 0.05 && t < duration - 0.05)])
    ).sort((a, b) => a - b);
    return { cuts: cleaned, beatDur, dropTime: analysis?.dropTime ?? null };
  }

  // 2. Fixed classic beat
  if (cutPattern === 'fixed') {
    const res = computeBeatCuts(duration, safeBpm, beatStep, off);
    return { ...res, dropTime: analysis?.dropTime ?? null };
  }

  // 3. Cinematic slow emotional (4-6 beats snapped to strongest real peaks)
  if (cutPattern === 'cinematic') {
    const cuts = [0];
    let t = Math.max(0.1, off);
    let idx = 0;
    const steps = [4, 6, 4, 4];
    while (t < duration - 0.25) {
      t += beatDur * steps[idx % steps.length];
      if (t < duration - 0.2) {
        const snapped = snapToNearestOnset(t, onsets, 0.22);
        if (snapped - cuts[cuts.length - 1] > 1.0) {
          cuts.push(Number(snapped.toFixed(3)));
        }
      }
      idx++;
    }
    return { cuts, beatDur, dropTime: analysis?.dropTime ?? null };
  }

  // 4. Syncopated (Trap / Urbano / Reggaeton groove snapped to real song transients)
  if (cutPattern === 'syncopated') {
    const groove = [1.5, 1.5, 1, 2, 1, 0.5, 0.5];
    const cuts = [0];
    let t = Math.max(0.1, off);
    let idx = 0;
    while (t < duration - 0.08) {
      t += beatDur * groove[idx % groove.length];
      if (t < duration - 0.08) {
        const snapped = snapToNearestOnset(t, onsets, 0.14);
        if (snapped - cuts[cuts.length - 1] >= 0.22) {
          cuts.push(Number(snapped.toFixed(3)));
        }
      }
      idx++;
    }
    return { cuts, beatDur, dropTime: analysis?.dropTime ?? null };
  }

  // 5. Smart AI Dynamic (real onset + drop detection)
  if (cutPattern === 'smart' && onsets.length >= 3) {
    const cuts = [0];
    let lastCut = 0;
    const dropT = analysis.dropTime;

    for (const onset of onsets) {
      const t = onset.time;
      if (t <= 0.25 || t >= duration - 0.15) continue;
      const isDropZone = dropT !== null && t >= dropT - 0.15;
      const minGap = isDropZone
        ? Math.max(0.28, beatDur * 0.9)
        : onset.energy > 0.65
          ? Math.max(0.4, beatDur * 1.4)
          : Math.max(0.9, beatDur * 2.8);

      const strengthThreshold = isDropZone ? 0.22 : 0.34;
      if (t - lastCut >= minGap && (onset.strength >= strengthThreshold || (dropT !== null && Math.abs(t - dropT) < 0.18))) {
        cuts.push(Number(t.toFixed(3)));
        lastCut = t;
      }
    }

    if (dropT !== null && dropT > 0.5 && dropT < duration - 0.4) {
      const near = cuts.some((c) => Math.abs(c - dropT) < 0.22);
      if (!near) {
        cuts.push(Number(dropT.toFixed(3)));
        cuts.sort((a, b) => a - b);
      }
    }

    if (cuts.length >= 3) {
      return { cuts, beatDur, dropTime: dropT };
    }
  }

  // 6. Build -> Drop (locked onto real detected drop + snapped to real transients)
  const cuts = [0];
  let t = Math.max(0, off);
  const dropPoint = analysis?.dropTime ?? duration * 0.42;
  while (t < duration - 0.1) {
    let stepBeats;
    if (t < dropPoint * 0.55) {
      stepBeats = 4;
    } else if (t < dropPoint - beatDur * 2) {
      stepBeats = 2;
    } else if (t < dropPoint) {
      stepBeats = 1;
    } else {
      stepBeats = cuts.length % 3 === 0 ? 2 : 1;
    }
    t += beatDur * stepBeats;
    if (t < duration - 0.08) {
      const snapped = snapToNearestOnset(t, onsets, 0.14);
      if (snapped - cuts[cuts.length - 1] >= 0.24) {
        cuts.push(Number(snapped.toFixed(3)));
      }
    }
  }
  return { cuts, beatDur, dropTime: dropPoint };
}

export function drawWaveform(
  canvas,
  peaks,
  totalDuration,
  startSec,
  segDuration,
  playheadRel = 0,
  cuts = [],
  dropTime = null
) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = '#0a0a0d';
  ctx.fillRect(0, 0, w, h);

  if (!peaks || peaks.length === 0 || totalDuration <= 0) return;

  const startX = (startSec / totalDuration) * w;
  const segW = Math.max(4, (segDuration / totalDuration) * w);

  // Selected region highlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.fillRect(startX, 0, segW, h);

  const barW = w / peaks.length;
  for (let i = 0; i < peaks.length; i++) {
    const x = i * barW;
    const inRange = x >= startX && x <= startX + segW;
    const amp = Math.max(0.08, peaks[i]) * (h * 0.78);
    const y = (h - amp) / 2;
    ctx.fillStyle = inRange ? 'rgba(255, 255, 255, 0.88)' : 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(x, y, Math.max(1, barW - 0.8), amp);
  }

  // Draw cut markers inside the selected slice
  if (cuts && cuts.length > 1) {
    ctx.fillStyle = 'rgba(185, 255, 95, 0.85)';
    for (let i = 1; i < cuts.length; i++) {
      const cx = ((startSec + cuts[i]) / totalDuration) * w;
      ctx.fillRect(cx, 0, 1.5, h);
    }
  }

  // Draw Drop marker if present
  if (dropTime !== null && dropTime > 0 && dropTime < segDuration) {
    const dx = ((startSec + dropTime) / totalDuration) * w;
    ctx.fillStyle = '#ff5fa2';
    ctx.fillRect(dx - 1, 0, 2.5, h);
  }

  // Selection edges
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(startX, 0, 2, h);
  ctx.fillRect(Math.min(w - 2, startX + segW), 0, 2, h);

  // Playhead
  const playX = ((startSec + playheadRel) / totalDuration) * w;
  ctx.fillStyle = '#b9ff5f';
  ctx.fillRect(playX, 0, 2, h);
}

export function formatTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${rem}`;
}

export function formatShortTime(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const mins = Math.floor(s / 60);
  const rem = String(s % 60).padStart(2, '0');
  return `${mins}:${rem}`;
}
