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

const frameUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
    files: 60,
  },
});

const frameJobs = new Map();
const FRAME_JOB_TTL_MS = 20 * 60 * 1000;

const JOB_ID_RE = /^\d+_[a-f0-9]+$/;

async function cleanupFrameJob(jobId) {
  const safeId = String(jobId || '');
  const job = frameJobs.get(safeId);
  frameJobs.delete(safeId);
  if (!job && !JOB_ID_RE.test(safeId)) return;
  const dir = job?.dir || path.join(EXPORTS_DIR, `_frames_${safeId}`);
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

function purgeStaleFrameJobs() {
  const now = Date.now();
  for (const [id, job] of frameJobs.entries()) {
    if (now - job.updatedAt > FRAME_JOB_TTL_MS) {
      cleanupFrameJob(id);
    }
  }
}

router.post('/frames/start', async (req, res) => {
  try {
    purgeStaleFrameJobs();
    const jobId = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const dir = path.join(EXPORTS_DIR, `_frames_${jobId}`);
    await fs.mkdir(dir, { recursive: true });

    const fps = Math.max(15, Math.min(60, Number(req.body?.fps) || 30));
    const width = Math.max(360, Math.min(1080, Number(req.body?.width) || 1080));
    const height = Math.max(640, Math.min(1920, Number(req.body?.height) || 1920));
    const audioStart = Math.max(0, Number(req.body?.audioStart) || 0);
    const audioDuration = Math.max(1, Number(req.body?.audioDuration) || 15);
    const audioFadeIn = Math.max(0, Math.min(5, Number(req.body?.audioFadeIn) || 0));
    const audioFadeOut = Math.max(0, Math.min(5, Number(req.body?.audioFadeOut) || 0));
    const title = sanitizeFilename(req.body?.title || 'viryl_export', 'viryl_export');

    let audioPath = null;
    if (req.body?.audioFilename) {
      const safeAudio = path.basename(String(req.body.audioFilename));
      const candidate = path.join(UPLOADS_DIR, safeAudio);
      try {
        await fs.access(candidate);
        audioPath = candidate;
      } catch {
        audioPath = null;
      }
    }

    frameJobs.set(jobId, {
      id: jobId,
      dir,
      fps,
      width,
      height,
      audioStart,
      audioDuration,
      audioFadeIn,
      audioFadeOut,
      audioPath,
      title,
      frameCount: 0,
      updatedAt: Date.now(),
    });

    res.json({ jobId });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'No se pudo iniciar la exportación.' });
  }
});

router.post('/frames/:jobId/extract-clip', async (req, res) => {
  const jobId = String(req.params.jobId || '');
  const job = frameJobs.get(jobId);
  if (!job) {
    return res.status(404).json({ error: 'Sesión de exportación expirada o inexistente.' });
  }

  try {
    const safeFile = path.basename(String(req.body?.filename || ''));
    if (!safeFile) {
      return res.status(400).json({ error: 'Nombre de clip inválido.' });
    }
    const srcPath = path.join(UPLOADS_DIR, safeFile);
    await fs.access(srcPath);

    const startSec = Math.max(0, Number(req.body?.startSec) || 0);
    const durationSec = Math.max(0.1, Math.min(120, Number(req.body?.durationSec) || 2));
    const fps = Math.max(15, Math.min(60, Number(req.body?.fps) || job.fps || 30));

    const segId = `s_${crypto.randomBytes(4).toString('hex')}`;
    const segDir = path.join(job.dir, segId);
    await fs.mkdir(segDir, { recursive: true });

    // Fast sequential decode from exact startSec -> zero browser random-seek lag/stutter!
    await runCommand(
      'ffmpeg',
      [
        '-y',
        '-v', 'error',
        '-ss', startSec.toFixed(3),
        '-t', (durationSec + 0.15).toFixed(3),
        '-i', srcPath,
        '-vf', `fps=${fps},scale=-2:'min(ih,1080)'`,
        '-q:v', '4',
        path.join(segDir, 'f_%05d.jpg'),
      ],
      { timeout: 60000 }
    );

    const files = (await fs.readdir(segDir)).filter((f) => /^f_\d+\.jpg$/.test(f)).sort();
    job.updatedAt = Date.now();
    res.json({ ok: true, segId, frameCount: files.length });
  } catch (err) {
    res.status(500).json({ error: (err.stderr || err.message || 'No se pudieron extraer frames del clip.').slice(0, 350) });
  }
});

router.get('/frames/:jobId/seg/:segId/:index', async (req, res) => {
  const jobId = String(req.params.jobId || '');
  const segId = String(req.params.segId || '');
  const idxNum = Number.parseInt(String(req.params.index || ''), 10);
  const job = frameJobs.get(jobId);
  if (!job || !/^s_[a-f0-9]+$/.test(segId) || !Number.isInteger(idxNum) || idxNum < 1) {
    return res.status(404).end();
  }
  const filePath = path.join(job.dir, segId, `f_${String(idxNum).padStart(5, '0')}.jpg`);
  try {
    await fs.access(filePath);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(filePath);
  } catch {
    res.status(404).end();
  }
});

router.post('/frames/:jobId/chunk', frameUpload.array('frames', 60), async (req, res) => {
  const jobId = String(req.params.jobId || '');
  const job = frameJobs.get(jobId);
  if (!job) {
    return res.status(404).json({ error: 'Sesión de exportación expirada o inexistente.' });
  }

  try {
    const files = req.files || [];
    const rawStart = Number(req.body?.startIndex);
    if (!Number.isInteger(rawStart) || rawStart < 0 || rawStart > 50000) {
      return res.status(400).json({ error: 'Índice de frame inválido.' });
    }
    const startIndex = rawStart;
    if (!files.length) {
      return res.status(400).json({ error: 'No se recibieron frames en el lote.' });
    }

    await Promise.all(
      files.map((file, offset) => {
        const idx = startIndex + offset;
        const name = `frame_${String(idx).padStart(6, '0')}.jpg`;
        return fs.writeFile(path.join(job.dir, name), file.buffer);
      })
    );

    job.frameCount = Math.max(job.frameCount, startIndex + files.length);
    job.updatedAt = Date.now();
    res.json({ ok: true, frameCount: job.frameCount });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Error guardando frames.' });
  }
});

router.post('/frames/:jobId/finish', async (req, res) => {
  const jobId = String(req.params.jobId || '');
  const job = frameJobs.get(jobId);
  if (!job) {
    return res.status(404).json({ error: 'Sesión de exportación expirada o inexistente.' });
  }

  try {
    const firstFramePath = path.join(job.dir, 'frame_000000.jpg');
    try {
      await fs.access(firstFramePath);
    } catch {
      return res.status(400).json({ error: 'No se recibieron frames válidos para generar el MP4. Intenta exportar de nuevo.' });
    }

    const totalFrames = Math.max(1, Number(req.body?.totalFrames) || job.frameCount);
    const exactDuration = Number((totalFrames / job.fps).toFixed(3));
    const unique = crypto.randomBytes(3).toString('hex');
    const outFilename = `${job.title}_${Date.now()}_${unique}.mp4`;
    const outPath = path.join(EXPORTS_DIR, outFilename);

    const ffArgs = [
      '-y',
      '-framerate',
      String(job.fps),
      '-start_number',
      '0',
      '-i',
      path.join(job.dir, 'frame_%06d.jpg'),
    ];

    if (job.audioPath) {
      ffArgs.push(
        '-ss',
        String(job.audioStart.toFixed(3)),
        '-t',
        String(exactDuration.toFixed(3)),
        '-i',
        job.audioPath
      );
    }

    ffArgs.push(
      '-vf',
      'scale=1080:1920:force_original_aspect_ratio=decrease:out_color_matrix=bt709:out_range=tv,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p,setsar=1',
      '-c:v',
      'libx264',
      '-profile:v',
      'high',
      '-level',
      '4.1',
      '-preset',
      'fast',
      '-crf',
      '21',
      '-maxrate',
      '8M',
      '-bufsize',
      '16M',
      '-pix_fmt',
      'yuv420p',
      '-color_range',
      'tv',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-r',
      String(job.fps)
    );

    if (job.audioPath) {
      const afParts = [`apad=whole_dur=${exactDuration.toFixed(3)}`];
      if (job.audioFadeIn > 0.05) {
        afParts.push(`afade=t=in:st=0:d=${Math.min(job.audioFadeIn, exactDuration * 0.4).toFixed(3)}`);
      }
      if (job.audioFadeOut > 0.05) {
        const foDur = Math.min(job.audioFadeOut, exactDuration * 0.4);
        const foStart = Math.max(0, exactDuration - foDur);
        afParts.push(`afade=t=out:st=${foStart.toFixed(3)}:d=${foDur.toFixed(3)}`);
      }
      ffArgs.push(
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-af',
        afParts.join(','),
        '-t',
        String(exactDuration.toFixed(3))
      );
    } else {
      ffArgs.push('-an', '-t', String(exactDuration.toFixed(3)));
    }

    ffArgs.push('-movflags', '+faststart', outPath);

    await runCommand('ffmpeg', ffArgs, { timeout: 300000 });
    const stat = await fs.stat(outPath);

    res.json({
      filename: outFilename,
      url: `/exports/${encodeURIComponent(outFilename)}`,
      downloadUrl: `/api/export/download/${encodeURIComponent(outFilename)}`,
      size: stat.size,
      duration: exactDuration,
      frames: totalFrames,
    });
  } catch (err) {
    const detail = err.stderr || err.message || 'Error al generar el MP4 con ffmpeg.';
    res.status(500).json({ error: detail.slice(0, 600) });
  } finally {
    await cleanupFrameJob(jobId);
  }
});

router.delete('/frames/:jobId', async (req, res) => {
  await cleanupFrameJob(String(req.params.jobId || ''));
  res.json({ ok: true });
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
        'scale=1080:1920:force_original_aspect_ratio=decrease:out_color_matrix=bt709:out_range=tv,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p,setsar=1',
        '-r',
        '30',
        '-vsync',
        'cfr',
        '-c:v',
        'libx264',
        '-profile:v',
        'high',
        '-level',
        '4.1',
        '-preset',
        'fast',
        '-crf',
        '21',
        '-maxrate',
        '8M',
        '-bufsize',
        '16M',
        '-pix_fmt',
        'yuv420p',
        '-color_range',
        'tv',
        '-colorspace',
        'bt709',
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709'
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
          '-af',
          `apad=whole_dur=${audioDuration.toFixed(3)}`,
          '-t',
          String(audioDuration.toFixed(3))
        );
      } else {
        ffArgs.push('-an', '-t', String(audioDuration.toFixed(3)));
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
    const stat = await fs.stat(filePath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
    res.sendFile(filePath);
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
