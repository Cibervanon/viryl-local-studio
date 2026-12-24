import express from 'express';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { ROOT_DIR, UPLOADS_DIR, runCommand, resolvePythonCommand } from '../utils/tools.js';

const router = express.Router();
const SCRIPT_PATH = path.join(ROOT_DIR, 'server', 'scripts', 'transcribe_lyrics.py');
const ALLOWED_MODELS = new Set(['tiny', 'base', 'small', 'medium']);

router.post('/transcribe', async (req, res) => {
  const {
    audioFilename,
    startSec = 0,
    durationSec = 15,
    language = 'auto',
    modelSize = 'base',
    vocalBoost = true,
    userLyrics = '',
  } = req.body || {};

  if (!audioFilename) {
    return res.status(400).json({ error: 'Sube o importa una canción antes de sincronizar letras.' });
  }

  const safeFile = path.basename(String(audioFilename));
  const srcPath = path.join(UPLOADS_DIR, safeFile);
  try {
    await fs.access(srcPath);
  } catch {
    return res.status(404).json({ error: 'No se encontró el archivo de audio en el servidor.' });
  }

  const start = Math.max(0, Number(startSec) || 0);
  const dur = Math.max(2, Math.min(90, Number(durationSec) || 15));
  const model = ALLOWED_MODELS.has(modelSize) ? modelSize : 'base';
  const lang = String(language || 'auto').trim().slice(0, 8) || 'auto';
  const cleanedLyrics = String(userLyrics || '').trim();

  const tag = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const tmpWav = path.join(UPLOADS_DIR, `_tmp_lyrics_${tag}.wav`);
  const tmpTxt = cleanedLyrics ? path.join(UPLOADS_DIR, `_tmp_lyrics_${tag}.txt`) : '';

  try {
    if (tmpTxt) {
      await fs.writeFile(tmpTxt, cleanedLyrics, 'utf-8');
    }

    const ffArgs = [
      '-y',
      '-ss',
      String(start),
      '-i',
      srcPath,
      '-t',
      String(dur),
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
    ];
    if (vocalBoost) {
      ffArgs.push('-af', 'highpass=f=170,lowpass=f=4200,acompressor=threshold=-18dB:ratio=3:attack=5:release=60');
    }
    ffArgs.push(tmpWav);

    await runCommand('ffmpeg', ffArgs, { timeout: 60000 });

    const pyArgs = [SCRIPT_PATH, tmpWav, model, lang];
    if (tmpTxt) pyArgs.push(tmpTxt);

    const pythonCmd = await resolvePythonCommand();
    const { stdout } = await runCommand(pythonCmd, pyArgs, {
      timeout: 240000,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', HF_HUB_DISABLE_SYMLINKS_WARNING: '1' },
    });

    const parsed = JSON.parse(String(stdout || '{}').trim());
    if (parsed.error) {
      return res.status(500).json({ error: parsed.error });
    }
    res.json(parsed);
  } catch (err) {
    const msg = (err.stderr || err.message || 'No se pudieron sincronizar las letras.').trim();
    res.status(500).json({ error: msg.slice(0, 400) });
  } finally {
    await fs.unlink(tmpWav).catch(() => {});
    if (tmpTxt) await fs.unlink(tmpTxt).catch(() => {});
  }
});

export default router;
