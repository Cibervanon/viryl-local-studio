import express from 'express';
import path from 'node:path';
import {
  ROOT_DIR,
  UPLOADS_DIR,
  EXPORTS_DIR,
  ensureDataDirs,
  checkTool,
  resolveYtDlpPath,
} from './utils/tools.js';
import mediaRouter from './routes/media.js';
import youtubeRouter from './routes/youtube.js';
import exportRouter from './routes/export.js';
import lyricsRouter from './routes/lyrics.js';

const PORT = Number(process.env.PORT) || 3456;

async function start() {
  await ensureDataDirs();

  const ytdlpBin = await resolveYtDlpPath();
  const [ytdlp, ffmpeg, whisper] = await Promise.all([
    checkTool(ytdlpBin, ['--version']),
    checkTool('ffmpeg', ['-version']),
    checkTool('python', ['-c', 'import faster_whisper; print(faster_whisper.__version__)']),
  ]);

  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.use('/uploads', express.static(UPLOADS_DIR));
  app.use('/exports', express.static(EXPORTS_DIR));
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

  app.use((err, _req, res, _next) => {
    res.status(500).json({ error: err?.message || 'Error interno del servidor.' });
  });

  app.listen(PORT, () => {
    console.log(`Viryl Local Studio corriendo en http://localhost:${PORT}`);
    console.log(`  yt-dlp:  ${ytdlp.available ? ytdlp.version : 'NO DETECTADO'}`);
    console.log(`  ffmpeg:  ${ffmpeg.available ? ffmpeg.version : 'NO DETECTADO'}`);
    console.log(`  whisper: ${whisper.available ? 'faster-whisper ' + whisper.version : 'NO DETECTADO'}`);
  });
}

start().catch((err) => {
  console.error('Error al iniciar el servidor:', err);
  process.exit(1);
});
