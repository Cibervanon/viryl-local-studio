import express from 'express';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {
  UPLOADS_DIR,
  isValidYouTubeUrl,
  parseTimeToSeconds,
  formatSecondsForYtDlp,
  runCommand,
  sanitizeFilename,
  resolveYtDlpPath,
} from '../utils/tools.js';
import {
  MANUAL_COOKIES_FILE,
  buildImportStrategies,
  getCookieStatus,
  getStrategyCacheInfo,
  markBrowserCandidateFailed,
  markBrowserCandidateWorking,
  resetYoutubeCookieCache,
  saveManualCookies,
  removeManualCookies,
} from '../utils/cookies.js';

const router = express.Router();

const COOKIE_ERROR_RE = /failed to decrypt|dpapi|could not copy .*cookies?|could not find .*cookies|cookie database|failed to load cookies|no cookies (were )?found|unsupported browser|invalid.*profile|profile.*(not found|does not exist)|unable to open database|could not open.*cookie|permission.*cookie|cookies?.*not found|not look like a netscape/i;
const BOT_CHECK_RE = /sign in to confirm|not a bot/i;
const AUTH_BLOCK_RE = /sign in to confirm|not a bot|use --cookies|login required|requires authentication|sign in to view|confirm your age|age-restricted/i;
const PRIVATE_VIDEO_RE = /private video|members-only|join this channel|video is only available|only available to/i;

function normalizeYouTubeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl.trim());
    // Strip playlist/radio params so yt-dlp never stalls on a mix/playlist
    u.searchParams.delete('list');
    u.searchParams.delete('index');
    u.searchParams.delete('start_radio');
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function rawErrorText(err) {
  return String(err?.stderr || err?.message || '')
    .replace(/WARNING:[^\n]*\n?/g, '')
    .trim();
}

function isCookieExtractionError(msg) {
  return COOKIE_ERROR_RE.test(msg);
}

function friendlyImportError(detail, cookieStatus) {
  if (AUTH_BLOCK_RE.test(detail)) {
    if (cookieStatus?.manual?.valid) {
      return {
        code: 'YT_AUTH_REQUIRED',
        error:
          'YouTube rechazó la descarga incluso con tu cookies.txt (puede haber caducado o no ser de una sesión con acceso). Vuelve a exportar cookies.txt desde el navegador donde tengas sesión en YouTube y súbelo de nuevo en «Cookies de YouTube».',
      };
    }
    return {
      code: 'YT_AUTH_REQUIRED',
      error:
        'YouTube pidió verificación anti-bot y no se pudieron usar cookies automáticas del navegador. Abre «Cookies de YouTube» (paso 1) y sube un cookies.txt exportado de tu navegador con sesión iniciada, o inténtalo con otro video.',
    };
  }
  if (PRIVATE_VIDEO_RE.test(detail)) {
    return {
      code: 'YT_UNAVAILABLE',
      error: 'Este video no es público (privado o solo para miembros), así que no se puede descargar. Prueba con otro enlace o sube el archivo local.',
    };
  }
  return {
    code: 'YT_IMPORT_FAILED',
    error: (detail.slice(0, 420) || 'Error desconocido al importar desde YouTube.'),
  };
}

async function probeDuration(filePath) {
  try {
    const { stdout } = await runCommand(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
      { timeout: 15000 }
    );
    const d = Number(String(stdout || '').trim());
    return Number.isFinite(d) && d > 0 ? Number(d.toFixed(2)) : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Cookies status + manual cookies.txt                                 */
/* ------------------------------------------------------------------ */

router.get('/cookies/status', async (req, res) => {
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    if (refresh) resetYoutubeCookieCache();
    const status = await getCookieStatus({ refresh });
    res.json({ ...status, auto: getStrategyCacheInfo() });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'No se pudo analizar los navegadores.' });
  }
});

router.post('/cookies/manual', async (req, res) => {
  try {
    const manual = await saveManualCookies(req.body?.content);
    res.json({
      ok: true,
      manual,
      message: `cookies.txt guardado (${manual.youtubeLines} cookies de YouTube/Google, ${manual.validYoutubeLines} vigentes).`,
    });
  } catch (err) {
    res.status(err?.status || 400).json({ error: err?.message || 'No se pudo guardar el archivo de cookies.' });
  }
});

router.delete('/cookies/manual', async (_req, res) => {
  try {
    const manual = await removeManualCookies();
    res.json({ ok: true, manual });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'No se pudo quitar el archivo de cookies.' });
  }
});

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

router.post('/import', async (req, res) => {
  try {
    const { url: rawUrl, mode = 'video', startTime, endTime } = req.body || {};

    if (!rawUrl || !isValidYouTubeUrl(rawUrl)) {
      return res.status(400).json({
        error: 'Introduce una URL válida de YouTube (youtube.com, shorts o youtu.be).',
      });
    }

    const url = normalizeYouTubeUrl(rawUrl);
    const normalizedMode = mode === 'audio' ? 'audio' : 'video';
    const startSec = parseTimeToSeconds(startTime);
    const endSec = parseTimeToSeconds(endTime);

    if (startSec !== null && endSec !== null && endSec <= startSec) {
      return res.status(400).json({
        error: 'El tiempo de fin debe ser mayor que el de inicio.',
      });
    }

    const ytdlpBin = await resolveYtDlpPath();
    const baseFlags = [
      '--no-playlist',
      '--no-update',
      '--no-progress',
      '--js-runtimes',
      'node',
      '--concurrent-fragments',
      '4',
      '--socket-timeout',
      '20',
    ];

    const unique = crypto.randomBytes(4).toString('hex');
    const baseName = `${Date.now()}_${unique}_yt`;
    const ext = normalizedMode === 'audio' ? 'mp3' : 'mp4';
    const outputPath = path.join(UPLOADS_DIR, `${baseName}.${ext}`);

    const buildArgs = (strategy, withSections) => {
      const args = [...baseFlags];
      if (strategy.type === 'manual') {
        args.push('--cookies', MANUAL_COOKIES_FILE);
      } else if (strategy.type === 'browser' && strategy.ytdlpArg) {
        args.push('--cookies-from-browser', strategy.ytdlpArg);
      }
      if (strategy.client) {
        args.push('--extractor-args', `youtube:player_client=${strategy.client}`);
      }
      if (withSections && (startSec !== null || endSec !== null)) {
        const fromStr = startSec !== null ? formatSecondsForYtDlp(startSec) : '00:00';
        const toStr = endSec !== null ? formatSecondsForYtDlp(endSec) : 'inf';
        args.push('--download-sections', `*${fromStr}-${toStr}`);
      }
      args.push('--write-info-json');

      if (normalizedMode === 'audio') {
        args.push(
          '-f',
          'ba/b',
          '-x',
          '--audio-format',
          'mp3',
          '--audio-quality',
          '0',
          '-o',
          path.join(UPLOADS_DIR, `${baseName}.%(ext)s`),
          url
        );
      } else {
        args.push(
          '-f',
          'bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/b[height<=1080]/best',
          '--merge-output-format',
          'mp4',
          '-o',
          outputPath,
          url
        );
      }
      return args;
    };

    const attemptDownload = async (strategy) => {
      const runOnce = (withSections) => runCommand(ytdlpBin, buildArgs(strategy, withSections), { timeout: 240000 });
      try {
        await runOnce(true);
        return { usedManualTrim: false };
      } catch (firstErr) {
        const msg = rawErrorText(firstErr);
        const canRetryWithoutSections =
          (startSec !== null || endSec !== null) &&
          !isCookieExtractionError(msg) &&
          !BOT_CHECK_RE.test(msg);
        if (canRetryWithoutSections) {
          await runOnce(false);
          return { usedManualTrim: true };
        }
        throw firstErr;
      }
    };

    const strategies = await buildImportStrategies();
    let chosenStrategy = null;
    let usedManualTrim = false;
    let lastErr = null;
    let skipBrowser = false;
    let skipPlainClients = false;

    for (const strategy of strategies) {
      if (strategy.type === 'browser' && skipBrowser) continue;
      if (strategy.type === 'none' && strategy.client && skipPlainClients) continue;
      try {
        const outcome = await attemptDownload(strategy);
        chosenStrategy = strategy;
        usedManualTrim = outcome.usedManualTrim;
        if (strategy.type === 'browser') markBrowserCandidateWorking(strategy);
        break;
      } catch (err) {
        const msg = rawErrorText(err);
        lastErr = err;

        if (strategy.type === 'browser') {
          if (isCookieExtractionError(msg)) {
            // Profile could not be read/decrypted by yt-dlp: remember it and try the next one
            markBrowserCandidateFailed(strategy.key);
            continue;
          }
          // yt-dlp did read the cookies; trying more browser profiles will not help
          markBrowserCandidateWorking(strategy);
          skipBrowser = true;
          if (BOT_CHECK_RE.test(msg)) skipPlainClients = true;
          continue;
        }

        if (strategy.type === 'none' && BOT_CHECK_RE.test(msg)) {
          // Alternative anonymous clients hit the same bot check; no point retrying them
          skipPlainClients = true;
        }
      }
    }

    if (!chosenStrategy) {
      throw lastErr || new Error('No se pudo importar desde YouTube.');
    }

    // Read title from the info JSON written by yt-dlp, then clean it up
    let title = 'youtube_clip';
    const allFiles = await fs.readdir(UPLOADS_DIR);
    const infoFiles = allFiles.filter((f) => f.startsWith(baseName) && f.endsWith('.info.json'));
    for (const infoFile of infoFiles) {
      try {
        const info = JSON.parse(await fs.readFile(path.join(UPLOADS_DIR, infoFile), 'utf8'));
        if (info?.title && String(info.title).trim()) {
          title = String(info.title).trim();
          break;
        }
      } catch {
        // Ignore unreadable info JSON
      }
    }
    await Promise.all(infoFiles.map((f) => fs.unlink(path.join(UPLOADS_DIR, f)).catch(() => {})));

    let finalFilename = `${baseName}.${ext}`;
    try {
      await fs.access(path.join(UPLOADS_DIR, finalFilename));
    } catch {
      const updatedFiles = await fs.readdir(UPLOADS_DIR);
      const found = updatedFiles.find((f) => f.startsWith(baseName) && !f.endsWith('.info.json') && !f.endsWith('.part'));
      if (!found) {
        throw new Error('yt-dlp terminó pero no generó el archivo de salida.');
      }
      finalFilename = found;
    }

    if (usedManualTrim && (startSec !== null || endSec !== null)) {
      const fullPath = path.join(UPLOADS_DIR, finalFilename);
      const trimmedFilename = `${baseName}_trim.${ext}`;
      const trimmedPath = path.join(UPLOADS_DIR, trimmedFilename);
      const ffArgs = ['-y'];
      if (startSec !== null) ffArgs.push('-ss', String(startSec));
      ffArgs.push('-i', fullPath);
      if (endSec !== null) {
        const dur = Math.max(0.5, endSec - (startSec || 0));
        ffArgs.push('-t', String(dur));
      }
      if (normalizedMode === 'audio') {
        ffArgs.push('-c:a', 'libmp3lame', '-q:a', '2', trimmedPath);
      } else {
        ffArgs.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', trimmedPath);
      }
      await runCommand('ffmpeg', ffArgs, { timeout: 180000 });
      await fs.unlink(fullPath).catch(() => {});
      finalFilename = trimmedFilename;
    }

    const finalPath = path.join(UPLOADS_DIR, finalFilename);
    const stat = await fs.stat(finalPath);
    const duration = await probeDuration(finalPath);

    res.json({
      item: {
        id: baseName,
        filename: finalFilename,
        originalName: `${title}.${path.extname(finalFilename).slice(1)}`,
        title,
        url: `/uploads/${encodeURIComponent(finalFilename)}`,
        size: stat.size,
        duration,
        kind: normalizedMode,
        source: 'youtube',
      },
      importSource: {
        cookie: chosenStrategy.type === 'browser' || chosenStrategy.type === 'manual' ? chosenStrategy.label : null,
        client: chosenStrategy.client || 'default',
        strategy: chosenStrategy.type,
      },
    });
  } catch (err) {
    const detail = rawErrorText(err);
    const cookieStatus = await getCookieStatus().catch(() => null);
    const { error, code } = friendlyImportError(detail, cookieStatus);
    res.status(500).json({ error, code });
  }
});

export default router;
