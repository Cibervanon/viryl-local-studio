import express from 'express';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  ROOT_DIR,
  UPLOADS_DIR,
  EXPORTS_DIR,
  ensureDataDirs,
  checkTool,
  resolveYtDlpPath,
  resolvePythonCommand,
} from './utils/tools.js';
import mediaRouter from './routes/media.js';
import youtubeRouter from './routes/youtube.js';
import exportRouter from './routes/export.js';
import lyricsRouter from './routes/lyrics.js';
import updateRouter from './routes/update.js';

async function cleanupTempArtifacts() {
  let removed = 0;
  for (const dir of [UPLOADS_DIR, EXPORTS_DIR]) {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const name = entry.name;
        if (entry.isDirectory() && name.startsWith('_frames_')) {
          await fs.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
          removed++;
        } else if (
          entry.isFile() &&
          (name.endsWith('.part') || name.endsWith('.ytdl') || name.startsWith('_tmp_lyrics_'))
        ) {
          await fs.unlink(path.join(dir, name)).catch(() => {});
          removed++;
        }
      }
    } catch {
      // ignore missing dir
    }
  }
  return removed;
}

const PORT = Number(process.env.PORT) || 3456;

async function start() {
  await ensureDataDirs();
  const cleaned = await cleanupTempArtifacts();
  if (cleaned > 0) {
    console.log(`  Limpieza: ${cleaned} archivo(s)/carpeta(s) temporal(es) eliminado(s).`);
  }

  const [ytdlpBin, pythonCmd] = await Promise.all([
    resolveYtDlpPath(),
    resolvePythonCommand(),
  ]);
  const [ytdlp, ffmpeg, whisper] = await Promise.all([
    checkTool(ytdlpBin, ['--version']),
    checkTool('ffmpeg', ['-version']),
    checkTool(pythonCmd, ['-c', 'import faster_whisper; print(faster_whisper.__version__)']),
  ]);

  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.use('/uploads', express.static(UPLOADS_DIR, { fallthrough: true }));
  app.use('/exports', express.static(EXPORTS_DIR, { fallthrough: true }));
  app.use(express.static(path.join(ROOT_DIR, 'public')));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      tools: { ytdlp, ffmpeg, whisper },
    });
  });

  app.use('/api/media', mediaRouter);
  app.use('/api/youtube', youtubeRouter);
  app.use('/api/export', exportRouter);
  app.use('/api/lyrics', lyricsRouter);
  app.use('/api/update', updateRouter);

  app.use((err, _req, res, _next) => {
    res.status(500).json({ error: err?.message || 'Error interno del servidor.' });
  });

  const server = app.listen(PORT, () => {
    console.log(`Viryl Local Studio corriendo en http://localhost:${PORT}`);
    console.log(`  yt-dlp:  ${ytdlp.available ? ytdlp.version : 'NO DETECTADO'}`);
    console.log(`  ffmpeg:  ${ffmpeg.available ? ffmpeg.version : 'NO DETECTADO'}`);
    console.log(`  whisper: ${whisper.available ? 'faster-whisper ' + whisper.version : 'NO DETECTADO'}`);
    console.log(`  python:  ${pythonCmd}`);
  });
  server.on('error', (err) => {
    if (err?.code === 'EADDRINUSE') {
      console.error(`\n[AVISO] El puerto ${PORT} ya está en uso. Viryl Local Studio seguramente ya está abierto en http://localhost:${PORT}`);
      process.exit(1);
    }
    console.error('Error del servidor:', err);
    process.exit(1);
  });
}

start().catch((err) => {
  console.error('Error al iniciar el servidor:', err);
  process.exit(1);
});
