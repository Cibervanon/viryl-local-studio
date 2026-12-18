import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { UPLOADS_DIR, sanitizeFilename, runCommand } from '../utils/tools.js';

const router = express.Router();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
    const base = sanitizeFilename(path.basename(file.originalname || 'file', ext));
    const unique = crypto.randomBytes(4).toString('hex');
    cb(null, `${Date.now()}_${unique}_${base}${ext}`);
  },
});

const upload = multer({
  storage,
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
        outPath,
      ],
      { timeout: 180000 }
    );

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
    const duration = Number(String(durOut || '').trim()) || 10;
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
