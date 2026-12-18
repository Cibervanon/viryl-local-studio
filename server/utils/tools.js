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

export async function resolveYtDlpPath() {
  const candidates = [
    path.join(process.env.APPDATA || '', 'Python', 'Python314', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.APPDATA || '', 'Python', 'Python313', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.APPDATA || '', 'Python', 'Python312', 'Scripts', 'yt-dlp.exe'),
    'yt-dlp',
  ];
  for (const cmd of candidates) {
    if (!cmd) continue;
    if (cmd !== 'yt-dlp') {
      try {
        await fs.access(cmd);
        return cmd;
      } catch {
        continue;
      }
    }
    return cmd;
  }
  return 'yt-dlp';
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
