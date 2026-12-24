import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..', '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const EXPORTS_DIR = path.join(DATA_DIR, 'exports');

export async function ensureDataDirs() {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  await fs.mkdir(EXPORTS_DIR, { recursive: true });
}

async function findPythonScriptBinary(exeName) {
  const bases = [];
  if (process.platform === 'win32') {
    if (process.env.APPDATA) bases.push(path.join(process.env.APPDATA, 'Python'));
    if (process.env.LOCALAPPDATA) bases.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Python'));
    for (const base of bases) {
      try {
        const entries = await fs.readdir(base, { withFileTypes: true });
        const pyDirs = entries
          .filter((e) => e.isDirectory() && /^Python3\d+$/i.test(e.name))
          .map((e) => e.name)
          .sort()
          .reverse();
        for (const dir of pyDirs) {
          const candidate = path.join(base, dir, 'Scripts', exeName);
          try {
            await fs.access(candidate);
            return candidate;
          } catch {}
        }
      } catch {}
    }
  }
  return null;
}

export async function resolveYtDlpPath() {
  if (process.platform === 'win32') {
    const found = await findPythonScriptBinary('yt-dlp.exe');
    if (found) return found;
  }
  return 'yt-dlp';
}

let _cachedPythonCmd = null;
export async function resolvePythonCommand() {
  if (_cachedPythonCmd) return _cachedPythonCmd;
  const candidates = process.platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python'];
  for (const cmd of candidates) {
    try {
      await execFileAsync(cmd, ['--version'], { timeout: 5000 });
      _cachedPythonCmd = cmd;
      return cmd;
    } catch {}
  }
  return candidates[0];
}

export async function checkTool(command, args = ['--version']) {
  try {
    const { stdout } = await execFileAsync(command, args, { timeout: 10000 });
    const firstLine = (stdout || '').split(/\r?\n/)[0]?.trim() || 'disponible';
    return { available: true, version: firstLine };
  } catch (err) {
    return { available: false, version: null, error: err.message };
  }
}

export async function runCommand(command, args, options = {}) {
  return execFileAsync(command, args, {
    maxBuffer: 25 * 1024 * 1024,
    timeout: 300000,
    ...options,
  });
}

export function sanitizeFilename(name, fallback = 'media') {
  const cleaned = String(name || fallback)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

export function isValidYouTubeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtu.be'
    );
  } catch {
    return false;
  }
}

export function parseTimeToSeconds(val) {
  if (val === undefined || val === null || val === '') return null;
  const str = String(val).trim();
  if (!str) return null;
  if (/^\d+(\.\d+)?$/.test(str)) {
    return Number(str);
  }
  const parts = str.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

export function formatSecondsForYtDlp(sec) {
  const total = Math.max(0, Number(sec) || 0);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = (total % 60).toFixed(2).replace(/\.00$/, '');
  const pad = (n) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${String(secs).padStart(2, '0')}`;
  return `${pad(mins)}:${Number(secs) < 10 ? '0' + secs : secs}`;
}
