import express from 'express';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT_DIR } from '../utils/tools.js';

const execFileAsync = promisify(execFile);
const router = express.Router();

async function runGit(args, timeout = 15000) {
  return execFileAsync('git', args, {
    cwd: ROOT_DIR,
    timeout,
    maxBuffer: 4 * 1024 * 1024,
  });
}

async function getCurrentVersion() {
  try {
    const raw = await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf-8');
    const pkg = JSON.parse(raw);
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

router.get('/check', async (_req, res) => {
  const version = await getCurrentVersion();
  try {
    const { stdout: branchOut } = await runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    const branch = branchOut.trim();
    const { stdout: shaOut } = await runGit(['rev-parse', '--short', 'HEAD']);
    const commit = shaOut.trim();

    let hasRemote = false;
    try {
      const { stdout: remOut } = await runGit(['remote']);
      hasRemote = Boolean(remOut.trim());
    } catch {
      hasRemote = false;
    }

    if (!hasRemote) {
      return res.json({
        ok: true,
        gitAvailable: true,
        hasRemote: false,
        updateAvailable: false,
        behind: 0,
        version,
        branch,
        commit,
        message: 'No hay un repositorio remoto configurado en git.',
      });
    }

    await runGit(['fetch', '--quiet'], 20000);

    let behind = 0;
    let latestSummary = '';
    try {
      const { stdout: countOut } = await runGit(['rev-list', '--count', 'HEAD..@{u}']);
      behind = Math.max(0, parseInt(countOut.trim(), 10) || 0);
      if (behind > 0) {
        const { stdout: logOut } = await runGit(['log', '-n', '3', '--oneline', 'HEAD..@{u}']);
        latestSummary = logOut.trim();
      }
    } catch {
      return res.json({
        ok: true,
        gitAvailable: true,
        hasRemote: true,
        updateAvailable: false,
        behind: 0,
        version,
        branch,
        commit,
        message: 'La rama actual no tiene seguimiento remoto (@{u}).',
      });
    }

    res.json({
      ok: true,
      gitAvailable: true,
      hasRemote: true,
      updateAvailable: behind > 0,
      behind,
      version,
      branch,
      commit,
      latestSummary,
      message: behind > 0 ? `${behind} actualización(es) disponible(s)` : 'Estás en la última versión',
    });
  } catch (err) {
    res.json({
      ok: false,
      gitAvailable: false,
      hasRemote: false,
      updateAvailable: false,
      behind: 0,
      version,
      message: err?.message?.slice(0, 180) || 'No se pudo comprobar actualizaciones con git.',
    });
  }
});

router.post('/apply', async (_req, res) => {
  try {
    const { stdout: statusOut } = await runGit(['status', '--porcelain']);
    if (statusOut.trim()) {
      return res.status(409).json({
        error: 'Hay cambios locales sin guardar en git. Guarda o descarta tus cambios antes de actualizar.',
      });
    }

    const pkgBefore = await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf-8').catch(() => '');
    const { stdout: pullOut } = await runGit(['pull', '--ff-only'], 60000);
    const pkgAfter = await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf-8').catch(() => '');

    let installedDeps = false;
    if (pkgBefore && pkgAfter && pkgBefore !== pkgAfter) {
      await execFileAsync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], {
        cwd: ROOT_DIR,
        timeout: 120000,
      });
      installedDeps = true;
    }

    const version = await getCurrentVersion();
    res.json({
      ok: true,
      version,
      installedDeps,
      output: pullOut.trim(),
      message: 'Actualizado correctamente. Reinicia el servidor para aplicar cambios en backend.',
    });
  } catch (err) {
    res.status(500).json({
      error: (err?.stderr || err?.message || 'Error al aplicar la actualización.').slice(0, 350),
    });
  }
});

export default router;
