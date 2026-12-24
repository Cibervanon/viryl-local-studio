import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { UPLOADS_DIR, sanitizeFilename, runCommand } from '../utils/tools.js';

const router = express.Router();

const ALLOWED_MEDIA_EXTS = new Set([
  '.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac', '.opus',
  '.mp4', '.webm', '.mov', '.mkv', '.m4v', '.avi',
  '.jpg', '.jpeg', '.png', '.webp', '.gif',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_MEDIA_EXTS.has(ext) ? ext : '.bin';
    const base = sanitizeFilename(path.basename(file.originalname || 'file', ext));
    const unique = crypto.randomBytes(4).toString('hex');
    cb(null, `${Date.now()}_${unique}_${base}${safeExt}`);
  },
});

const upload = multer({
  storage,
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_MEDIA_EXTS.has(ext)) {
      return cb(new Error(`Formato no permitido (${ext || 'desconocido'}). Usa audio, video o imagen (JPG/PNG/WebP/GIF).`));
    }
    cb(null, true);
  },
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB max per file
  },
});

function detectKind(mimeType, filename) {
  const mime = (mimeType || '').toLowerCase();
  const ext = path.extname(filename || '').toLowerCase();
  if (mime.startsWith('audio/') || ['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac'].includes(ext)) {
    return 'audio';
  }
  if (mime.startsWith('video/') || ['.mp4', '.webm', '.mov', '.mkv', '.m4v'].includes(ext)) {
    return 'video';
  }
  if (mime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
    return 'image';
  }
  return 'other';
}

router.post('/upload', upload.array('files', 40), (req, res) => {
  try {
    const files = req.files || [];
    if (files.length === 0) {
      return res.status(400).json({ error: 'No se recibió ningún archivo.' });
    }
    const items = files.map((file) => ({
      id: path.parse(file.filename).name,
      filename: file.filename,
      originalName: file.originalname,
      url: `/uploads/${encodeURIComponent(file.filename)}`,
      mimeType: file.mimetype,
      size: file.size,
      kind: detectKind(file.mimetype, file.originalname),
    }));
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Error al subir archivos.' });
  }
});

router.get('/list', async (_req, res) => {
  try {
    const entries = await fs.readdir(UPLOADS_DIR);
    const items = [];
    for (const filename of entries) {
      if (filename.startsWith('.')) continue;
      const fullPath = path.join(UPLOADS_DIR, filename);
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) continue;
      items.push({
        id: path.parse(filename).name,
        filename,
        originalName: filename.replace(/^\d+_[a-f0-9]+_/, ''),
        url: `/uploads/${encodeURIComponent(filename)}`,
        size: stat.size,
        kind: detectKind('', filename),
      });
    }
    items.sort((a, b) => b.filename.localeCompare(a.filename));
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/trim', async (req, res) => {
  try {
    const { filename, startSec = 0, endSec } = req.body || {};
    const safeName = path.basename(String(filename || ''));
    if (!safeName) return res.status(400).json({ error: 'Archivo inválido.' });
    const srcPath = path.join(UPLOADS_DIR, safeName);
    await fs.access(srcPath);

    const start = Math.max(0, Number(startSec) || 0);
    const end = Number(endSec);
    if (!Number.isFinite(end) || end <= start + 0.2) {
      return res.status(400).json({ error: 'El tiempo de fin debe ser mayor al inicio (+0.2s).' });
    }
    const dur = Number((end - start).toFixed(3));
    const unique = crypto.randomBytes(3).toString('hex');
    const base = sanitizeFilename(path.parse(safeName).name.slice(0, 45), 'clip');
    const outFilename = `${Date.now()}_${unique}_${base}_trim.mp4`;
    const outPath = path.join(UPLOADS_DIR, outFilename);
    const tmpOutPath = path.join(UPLOADS_DIR, `_tmp_${unique}_${outFilename}`);

    try {
      await runCommand(
        'ffmpeg',
        [
          '-y',
          '-ss',
          String(start.toFixed(3)),
          '-i',
          srcPath,
          '-t',
          String(dur),
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '20',
          '-pix_fmt',
          'yuv420p',
          '-an',
          '-movflags',
          '+faststart',
          tmpOutPath,
        ],
        { timeout: 180000 }
      );
      await fs.rename(tmpOutPath, outPath);
    } catch (err) {
      await fs.unlink(tmpOutPath).catch(() => {});
      throw err;
    }

    const stat = await fs.stat(outPath);
    res.json({
      item: {
        id: path.parse(outFilename).name,
        filename: outFilename,
        originalName: `${base}_trim.mp4`,
        url: `/uploads/${encodeURIComponent(outFilename)}`,
        size: stat.size,
        duration: dur,
        kind: 'video',
        source: 'trim',
      },
    });
  } catch (err) {
    res.status(500).json({ error: (err.stderr || err.message || 'Error al recortar el clip.').slice(0, 400) });
  }
});

router.post('/highlights', async (req, res) => {
  try {
    const { filename, maxHighlights = 16 } = req.body || {};
    const safeName = path.basename(String(filename || ''));
    if (!safeName) return res.status(400).json({ error: 'Archivo inválido.' });
    const srcPath = path.join(UPLOADS_DIR, safeName);
    await fs.access(srcPath);

    // 1. Probe duration
    const { stdout: durOut } = await runCommand(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', srcPath],
      { timeout: 15000 }
    );
    const parsedDur = Number(String(durOut || '').trim());
    if (!Number.isFinite(parsedDur) || parsedDur <= 0.1) {
      return res.status(400).json({ error: 'No se pudo leer la duración del video (archivo dañado o formato no compatible).' });
    }
    const duration = parsedDur;
    const limit = Math.max(4, Math.min(24, Number(maxHighlights) || 16));

    // 2. Fast downscaled scene-change detection (fps=4, 160px wide -> scans 3 min in ~1.5s)
    let rawTimes = [];
    try {
      const { stderr } = await runCommand(
        'ffmpeg',
        ['-i', srcPath, '-vf', "fps=4,scale=160:-1,select='gt(scene,0.20)',showinfo", '-f', 'null', '-'],
        { timeout: 45000 }
      );
      const matches = String(stderr || '').matchAll(/pts_time:([0-9]+(?:\.[0-9]+)?)/g);
      for (const m of matches) {
        const t = Number(m[1]);
        if (Number.isFinite(t) && t > 0.25 && t < duration - 0.6) {
          rawTimes.push(Number((t + 0.12).toFixed(2)));
        }
      }
    } catch {
      // fallback to distributed highlights below
    }

    // 3. Space out detected scene changes cleanly across the whole video
    const minGap = Math.max(1.1, duration / (limit * 1.4));
    const filtered = [];
    for (const t of rawTimes) {
      if (filtered.length === 0 || t - filtered[filtered.length - 1] >= minGap) {
        filtered.push(t);
      }
    }

    // If too many, sample evenly across the full timeline
    let highlights = [];
    if (filtered.length > limit) {
      for (let i = 0; i < limit; i++) {
        const idx = Math.floor((i * filtered.length) / limit);
        highlights.push(filtered[idx]);
      }
    } else {
      highlights = [...filtered];
    }

    // 4. If video has few hard cuts (e.g. smooth camera movement), add well-spaced highlights across the video
    const targetCount = Math.min(limit, Math.max(6, Math.floor(duration / 2.2)));
    if (highlights.length < targetCount && duration > 3) {
      const startMargin = Math.min(1.5, duration * 0.06);
      const endMargin = Math.min(2.0, duration * 0.08);
      const usable = Math.max(1, duration - startMargin - endMargin);
      for (let i = 0; i < targetCount; i++) {
        const cand = Number((startMargin + (usable * (i + 0.35)) / targetCount).toFixed(2));
        if (!highlights.some((h) => Math.abs(h - cand) < minGap * 0.65)) {
          highlights.push(cand);
        }
      }
      highlights.sort((a, b) => a - b);
    }

    if (highlights.length === 0) highlights = [0];

    res.json({
      filename: safeName,
      duration: Number(duration.toFixed(2)),
      detectedScenes: rawTimes.length,
      highlights,
    });
  } catch (err) {
    res.status(500).json({ error: (err.stderr || err.message || 'No se pudieron detectar momentos.').slice(0, 400) });
  }
});

function isAnimeOrHumanSkin(r, g, b) {
  // Broad RGB heuristic capturing realistic + warm/peach/light anime face tones
  if (r < 95 || g < 52 || b < 32) return 0;
  if (r <= g || r <= b) return 0;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  if (maxC - minC < 14) return 0; // reject grays/whites
  const rg = r - g;
  const rb = r - b;
  // Standard warm skin + light anime skin (e.g., 250, 218, 195 or 235, 190, 165)
  if (rg >= 10 && rg <= 95 && rb >= 22 && rb <= 135 && g >= b - 8) {
    return 1;
  }
  return 0;
}

router.post('/smart-focus', async (req, res) => {
  try {
    const { filename, startSec = 0, endSec } = req.body || {};
    const safeName = path.basename(String(filename || ''));
    if (!safeName) return res.status(400).json({ error: 'Archivo inválido.' });
    const srcPath = path.join(UPLOADS_DIR, safeName);
    await fs.access(srcPath);

    // Probe duration and dimensions
    const probe = await runCommand(
      'ffprobe',
      [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height:format=duration',
        '-of', 'json',
        srcPath,
      ],
      { timeout: 15000 }
    );
    const probeJson = JSON.parse(String(probe.stdout || '{}'));
    const totalDur = Number(probeJson?.format?.duration);
    if (!Number.isFinite(totalDur) || totalDur <= 0.1) {
      return res.status(400).json({ error: 'No se pudo leer el video (archivo dañado o formato no compatible).' });
    }
    const vidW = Number(probeJson?.streams?.[0]?.width) || 1920;
    const vidH = Number(probeJson?.streams?.[0]?.height) || 1080;
    if (vidW / Math.max(1, vidH) <= 0.62) {
      return res.json({
        focalX: 50,
        confidence: 1,
        framesAnalyzed: 0,
        mode: 'portrait',
        message: 'El video ya es vertical (encuadre centrado en 50%).',
      });
    }

    const tStart = Math.max(0, Math.min(totalDur - 0.5, Number(startSec) || 0));
    const tEnd = endSec && Number(endSec) > tStart + 0.5 ? Math.min(totalDur, Number(endSec)) : Math.min(totalDur, tStart + 30);
    const span = Math.max(0.5, tEnd - tStart);

    // Extract low-res RGB24 frames (96×54) for anime face/line-art/skin/color-saliency + pan-suppressed motion
    const W = 96;
    const H = 54;
    const fps = Math.max(0.5, Math.min(2, 20 / span));
    const ffArgs = [
      '-v', 'error',
      '-ss', tStart.toFixed(2),
      '-t', span.toFixed(2),
      '-i', srcPath,
      '-vf', `fps=${fps.toFixed(2)},scale=${W}:${H},format=rgb24`,
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      'pipe:1',
    ];

    const { spawn } = await import('node:child_process');
    const rawBuf = await new Promise((resolve, reject) => {
      const chunks = [];
      const errChunks = [];
      const child = spawn('ffmpeg', ffArgs, { windowsHide: true });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Tiempo de espera agotado analizando encuadre.'));
      }, 25000);
      child.stdout.on('data', (c) => chunks.push(c));
      child.stderr.on('data', (c) => {
        if (errChunks.length < 32) errChunks.push(c);
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0 && chunks.length === 0) {
          const errText = Buffer.concat(errChunks).toString('utf-8').trim();
          return reject(new Error(errText || `ffmpeg terminó con código ${code}.`));
        }
        resolve(Buffer.concat(chunks));
      });
    });

    const frameSize = W * H * 3;
    const frameCount = Math.floor(rawBuf.length / frameSize);
    if (frameCount < 1) {
      return res.json({ focalX: 50, confidence: 0, framesAnalyzed: 0, message: 'Encuadre centrado (video muy corto o sin frames).' });
    }

    const colScore = new Float64Array(W);
    let skinHits = 0;
    let motionHits = 0;

    // Precompute vertical weights: strongly favor head/face/upper-body band (12%..68%), suppress subtitle strip (>82%)
    const yWeight = new Float32Array(H);
    for (let y = 0; y < H; y++) {
      const yn = y / (H - 1);
      if (yn < 0.08) yWeight[y] = 0.2;
      else if (yn <= 0.68) yWeight[y] = 1.35 - Math.abs(yn - 0.36) * 1.1;
      else if (yn <= 0.82) yWeight[y] = 0.65;
      else yWeight[y] = 0.12; // avoid locking onto bottom subtitles/watermarks
    }

    for (let f = 0; f < frameCount; f++) {
      const off = f * frameSize;
      // Frame average RGB for color-saliency contrast (helps detect anime hair/eyes/auras vs background)
      let avgR = 0;
      let avgG = 0;
      let avgB = 0;
      let avgDiff = 0;

      for (let i = 0; i < frameSize; i += 3) {
        avgR += rawBuf[off + i];
        avgG += rawBuf[off + i + 1];
        avgB += rawBuf[off + i + 2];
        if (f > 0) {
          const pOff = off - frameSize;
          avgDiff +=
            (Math.abs(rawBuf[off + i] - rawBuf[pOff + i]) +
              Math.abs(rawBuf[off + i + 1] - rawBuf[pOff + i + 1]) +
              Math.abs(rawBuf[off + i + 2] - rawBuf[pOff + i + 2])) / 3;
        }
      }
      const pxCount = W * H;
      avgR /= pxCount;
      avgG /= pxCount;
      avgB /= pxCount;
      avgDiff = f > 0 ? avgDiff / pxCount : 0;
      // Suppress hard cuts / flashes / full-screen camera pans
      const isFlashOrCut = f > 0 && avgDiff > 48;

      for (let y = 1; y < H - 1; y++) {
        const yw = yWeight[y];
        const rowOff = off + y * W * 3;
        const prevRowOff = rowOff - W * 3;
        const nextRowOff = rowOff + W * 3;
        for (let x = 1; x < W - 1; x++) {
          const idx = rowOff + x * 3;
          const r = rawBuf[idx];
          const g = rawBuf[idx + 1];
          const b = rawBuf[idx + 2];
          const luma = r * 0.299 + g * 0.587 + b * 0.114;

          // 1. Anime line-art / eye / face edge density (Sobel-like magnitude)
          const lLeft = rawBuf[idx - 3] * 0.299 + rawBuf[idx - 2] * 0.587 + rawBuf[idx - 1] * 0.114;
          const lRight = rawBuf[idx + 3] * 0.299 + rawBuf[idx + 4] * 0.587 + rawBuf[idx + 5] * 0.114;
          const lUp = rawBuf[prevRowOff + x * 3] * 0.299 + rawBuf[prevRowOff + x * 3 + 1] * 0.587 + rawBuf[prevRowOff + x * 3 + 2] * 0.114;
          const lDown = rawBuf[nextRowOff + x * 3] * 0.299 + rawBuf[nextRowOff + x * 3 + 1] * 0.587 + rawBuf[nextRowOff + x * 3 + 2] * 0.114;
          const edge = Math.min(90, Math.abs(lRight - lLeft) + Math.abs(lDown - lUp));

          // 2. Color saliency relative to frame background
          const colorContrast =
            (Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB)) / 3;

          // 3. Anime / realistic skin tone boost (focused in upper-middle face region)
          const isSkin = isAnimeOrHumanSkin(r, g, b);
          if (isSkin && y >= Math.floor(H * 0.1) && y <= Math.floor(H * 0.7)) {
            skinHits++;
          }

          // 4. Pan-suppressed localized motion
          let localMotion = 0;
          if (f > 0 && !isFlashOrCut) {
            const pIdx = idx - frameSize;
            const rawDiff =
              (Math.abs(r - rawBuf[pIdx]) +
                Math.abs(g - rawBuf[pIdx + 1]) +
                Math.abs(b - rawBuf[pIdx + 2])) / 3;
            localMotion = Math.max(0, rawDiff - avgDiff * 1.15);
            if (localMotion > 12) motionHits++;
          }

          // Slight boost for crisp mid/high-luma features (eyes/highlights/faces vs flat dark walls)
          const lumaFactor = luma < 18 ? 0.45 : 1.0;
          const score =
            yw * lumaFactor * (edge * 0.75 + colorContrast * 0.55 + localMotion * 1.15 + (isSkin ? 38 : 0));
          colScore[x] += score;
        }
      }
    }

    // Sliding 9:16 crop window peak detection (avoids centering on empty space between 2 characters!)
    const cropFraction = Math.min(0.95, Math.max(0.25, ((9 / 16) / (vidW / Math.max(1, vidH)))));
    const winW = Math.max(8, Math.round(W * cropFraction));
    const halfW = Math.floor(winW / 2);

    let bestCenter = Math.floor(W / 2);
    let bestScore = -1;
    let totalAll = 0;
    for (let x = 0; x < W; x++) totalAll += colScore[x];

    for (let cx = halfW; cx <= W - 1 - halfW; cx++) {
      let winSum = 0;
      for (let x = cx - halfW; x <= cx + halfW; x++) {
        // Weight center of the vertical crop slightly higher so subject sits cleanly inside 9:16
        const dist = Math.abs(x - cx) / Math.max(1, halfW);
        winSum += colScore[x] * (1.15 - dist * 0.35);
      }
      // Mild preference for balanced framing if two windows tie
      const normCenter = cx / (W - 1);
      const gentleCenterPrior = 1 - Math.abs(normCenter - 0.5) * 0.14;
      const candidateScore = winSum * gentleCenterPrior;
      if (candidateScore > bestScore) {
        bestScore = candidateScore;
        bestCenter = cx;
      }
    }

    const rawFocal = (bestCenter / (W - 1)) * 100;
    const focalX = Math.round(Math.max(10, Math.min(90, rawFocal)));
    const avgPerCol = totalAll / Math.max(1, W);
    const peakPerCol = bestScore / Math.max(1, winW);
    const contrastRatio = avgPerCol > 0 ? peakPerCol / avgPerCol : 1;
    const confidence = Number(Math.max(0.15, Math.min(0.99, (contrastRatio - 0.85) * 1.4)).toFixed(2));
    const mode = skinHits > motionHits * 0.5 ? 'rostro/personaje' : 'acción';

    res.json({
      focalX,
      confidence,
      mode,
      framesAnalyzed: frameCount,
      message: `Encuadre (${mode}) detectado en ${focalX}% horizontal (${frameCount} muestras).`,
    });
  } catch (err) {
    res.status(500).json({ error: (err.stderr || err.message || 'No se pudo calcular el auto-encuadre.').slice(0, 350) });
  }
});

router.post('/cleanup', async (_req, res) => {
  try {
    const entries = await fs.readdir(UPLOADS_DIR, { withFileTypes: true });
    let removed = 0;
    let freedBytes = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const name = entry.name;
      if (name.endsWith('.part') || name.endsWith('.ytdl') || name.startsWith('_tmp_lyrics_')) {
        const target = path.join(UPLOADS_DIR, name);
        const st = await fs.stat(target).catch(() => null);
        await fs.unlink(target).catch(() => {});
        if (st) freedBytes += st.size;
        removed++;
      }
    }
    res.json({ ok: true, removed, freedBytes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:filename', async (req, res) => {
  try {
    const safeName = path.basename(req.params.filename || '');
    if (!safeName) return res.status(400).json({ error: 'Nombre de archivo inválido.' });
    const target = path.join(UPLOADS_DIR, safeName);
    await fs.unlink(target).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
