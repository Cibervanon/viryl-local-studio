import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {
  UPLOADS_DIR,
  EXPORTS_DIR,
  runCommand,
  sanitizeFilename,
} from '../utils/tools.js';

const router = express.Router();

const upload = multer({
  dest: EXPORTS_DIR,
  limits: {
    fileSize: 800 * 1024 * 1024,
  },
});

router.post(
  '/mp4',
  upload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'audio', maxCount: 1 },
  ]),
  async (req, res) => {
    const tempFiles = [];
    try {
      const videoFile = req.files?.video?.[0];
      if (!videoFile) {
        return res.status(400).json({ error: 'Falta el video renderizado para convertir a MP4.' });
      }
      tempFiles.push(videoFile.path);

      let audioPath = null;
      const audioFile = req.files?.audio?.[0];
      if (audioFile) {
        audioPath = audioFile.path;
        tempFiles.push(audioFile.path);
      } else if (req.body?.audioFilename) {
        const safeAudio = path.basename(String(req.body.audioFilename));
        const candidate = path.join(UPLOADS_DIR, safeAudio);
        try {
          await fs.access(candidate);
          audioPath = candidate;
        } catch {
          audioPath = null;
        }
      }

      const audioStart = Math.max(0, Number(req.body?.audioStart) || 0);
      const audioDuration = Math.max(1, Number(req.body?.audioDuration) || 15);
      const title = sanitizeFilename(req.body?.title || 'viryl_export', 'viryl_export');
      const unique = crypto.randomBytes(3).toString('hex');
      const outFilename = `${title}_${Date.now()}_${unique}.mp4`;
      const outPath = path.join(EXPORTS_DIR, outFilename);

      const ffArgs = ['-y', '-i', videoFile.path];

      if (audioPath) {
        ffArgs.push(
          '-ss',
          String(audioStart.toFixed(3)),
          '-t',
          String(audioDuration.toFixed(3)),
          '-i',
          audioPath
        );
      }

      ffArgs.push(
        '-vf',
        'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,setsar=1',
        '-r',
        '30',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p'
      );

      if (audioPath) {
        ffArgs.push(
          '-map',
          '0:v:0',
          '-map',
          '1:a:0',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-shortest'
        );
      } else {
        ffArgs.push('-an');
      }

      ffArgs.push('-movflags', '+faststart', outPath);

      await runCommand('ffmpeg', ffArgs, { timeout: 240000 });

      const stat = await fs.stat(outPath);

      res.json({
        filename: outFilename,
        url: `/exports/${encodeURIComponent(outFilename)}`,
        downloadUrl: `/api/export/download/${encodeURIComponent(outFilename)}`,
        size: stat.size,
      });
    } catch (err) {
      const detail = err.stderr || err.message || 'Error al convertir el video con ffmpeg.';
      res.status(500).json({ error: detail.slice(0, 500) });
    } finally {
      for (const f of tempFiles) {
        await fs.unlink(f).catch(() => {});
      }
    }
  }
);

router.get('/download/:filename', async (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  const filePath = path.join(EXPORTS_DIR, safeName);
  try {
    await fs.access(filePath);
    res.download(filePath, safeName);
  } catch {
    res.status(404).json({ error: 'Archivo exportado no encontrado.' });
  }
});

router.get('/list', async (_req, res) => {
  try {
    const entries = await fs.readdir(EXPORTS_DIR);
    const items = [];
    for (const filename of entries) {
      if (!filename.endsWith('.mp4')) continue;
      const stat = await fs.stat(path.join(EXPORTS_DIR, filename));
      items.push({
        filename,
        url: `/exports/${encodeURIComponent(filename)}`,
        downloadUrl: `/api/export/download/${encodeURIComponent(filename)}`,
        size: stat.size,
        createdAt: stat.mtimeMs,
      });
    }
    items.sort((a, b) => b.createdAt - a.createdAt);
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
