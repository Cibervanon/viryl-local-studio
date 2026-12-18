import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DATA_DIR } from './tools.js';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  DatabaseSync = null;
}

export const COOKIES_DIR = path.join(DATA_DIR, 'cookies');
export const MANUAL_COOKIES_FILE = path.join(COOKIES_DIR, 'youtube_cookies.txt');

const CHROME_EPOCH_OFFSET = 11644473600; // seconds between 1601-01-01 and 1970-01-01
const AUTH_COOKIE_NAMES = new Set([
  'SID',
  'SAPISID',
  'LOGIN_INFO',
  '__Secure-1PSID',
  '__Secure-3PSID',
  '__Secure-1PAPISID',
  '__Secure-3PAPISID',
]);
const STATUS_TTL_MS = 60 * 1000;
const FAIL_TTL_MS = 10 * 60 * 1000;
const MAX_BROWSER_TRIES = 2;

let statusCache = null; // { at, value }
let workingCandidate = null; // { key, ytdlpArg, label }
const failedCandidates = new Map(); // key -> timestamp

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function nowSeconds() {
  return Date.now() / 1000;
}

/* ------------------------------------------------------------------ */
/* Browser discovery                                                   */
/* ------------------------------------------------------------------ */

function getBrowserDefs() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return {
      chromium: [
        { id: 'chrome', label: 'Google Chrome', ytdlp: 'chrome', root: path.join(local, 'Google', 'Chrome', 'User Data') },
        { id: 'edge', label: 'Microsoft Edge', ytdlp: 'edge', root: path.join(local, 'Microsoft', 'Edge', 'User Data') },
        { id: 'brave', label: 'Brave', ytdlp: 'brave', root: path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data') },
        { id: 'chromium', label: 'Chromium', ytdlp: 'chromium', root: path.join(local, 'Chromium', 'User Data') },
        { id: 'vivaldi', label: 'Vivaldi', ytdlp: 'vivaldi', root: path.join(local, 'Vivaldi', 'User Data') },
        { id: 'opera', label: 'Opera', ytdlp: 'opera', root: path.join(roaming, 'Opera Software', 'Opera Stable'), singleProfile: true },
      ],
      firefoxRoots: [path.join(roaming, 'Mozilla', 'Firefox')],
    };
  }
  if (process.platform === 'darwin') {
    const support = path.join(home, 'Library', 'Application Support');
    return {
      chromium: [
        { id: 'chrome', label: 'Google Chrome', ytdlp: 'chrome', root: path.join(support, 'Google', 'Chrome') },
        { id: 'edge', label: 'Microsoft Edge', ytdlp: 'edge', root: path.join(support, 'Microsoft Edge') },
        { id: 'brave', label: 'Brave', ytdlp: 'brave', root: path.join(support, 'BraveSoftware', 'Brave-Browser') },
        { id: 'chromium', label: 'Chromium', ytdlp: 'chromium', root: path.join(support, 'Chromium') },
        { id: 'vivaldi', label: 'Vivaldi', ytdlp: 'vivaldi', root: path.join(support, 'Vivaldi') },
        { id: 'opera', label: 'Opera', ytdlp: 'opera', root: path.join(support, 'com.operasoftware.Opera'), singleProfile: true },
      ],
      firefoxRoots: [path.join(support, 'Firefox')],
    };
  }
  const config = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return {
    chromium: [
      { id: 'chrome', label: 'Google Chrome', ytdlp: 'chrome', root: path.join(config, 'google-chrome') },
      { id: 'edge', label: 'Microsoft Edge', ytdlp: 'edge', root: path.join(config, 'microsoft-edge') },
      { id: 'brave', label: 'Brave', ytdlp: 'brave', root: path.join(config, 'BraveSoftware', 'Brave-Browser') },
      { id: 'chromium', label: 'Chromium', ytdlp: 'chromium', root: path.join(config, 'chromium') },
      { id: 'vivaldi', label: 'Vivaldi', ytdlp: 'vivaldi', root: path.join(config, 'vivaldi') },
      { id: 'opera', label: 'Opera', ytdlp: 'opera', root: path.join(config, 'opera'), singleProfile: true },
    ],
    firefoxRoots: [path.join(home, '.mozilla', 'firefox'), path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox')],
  };
}

function chromiumCookiePath(profileDir) {
  const network = path.join(profileDir, 'Network', 'Cookies');
  if (existsSync(network)) return network;
  const legacy = path.join(profileDir, 'Cookies');
  if (existsSync(legacy)) return legacy;
  return null;
}

async function scanChromiumBrowser(def) {
  const found = [];
  if (!existsSync(def.root)) return found;

  if (def.singleProfile) {
    const cookiesPath = chromiumCookiePath(def.root);
    if (!cookiesPath) return found;
    found.push({
      browser: def.id,
      browserLabel: def.label,
      profile: 'Default',
      label: def.label,
      ytdlpArg: def.ytdlp,
      cookiesPath,
      kind: 'chromium',
      lastUsed: true,
    });
    return found;
  }

  let lastUsed = null;
  try {
    const localState = JSON.parse(await fs.readFile(path.join(def.root, 'Local State'), 'utf8'));
    lastUsed = localState?.profile?.last_used || null;
  } catch {
    // Local State missing or unreadable: fall back to directory scan
  }

  let entries = [];
  try {
    entries = await fs.readdir(def.root, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!/^(Default|Profile \d+|Guest Profile|System Profile)$/.test(entry.name)) continue;
    const cookiesPath = chromiumCookiePath(path.join(def.root, entry.name));
    if (!cookiesPath) continue;
    found.push({
      browser: def.id,
      browserLabel: def.label,
      profile: entry.name,
      label: `${def.label} · ${entry.name}`,
      ytdlpArg: `${def.ytdlp}:${entry.name}`,
      cookiesPath,
      kind: 'chromium',
      lastUsed: entry.name === lastUsed,
    });
  }
  return found;
}

async function scanFirefox(roots) {
  const found = [];
  for (const root of roots) {
    const profilesDir = path.join(root, 'Profiles');
    if (!existsSync(profilesDir)) continue;
    let entries = [];
    try {
      entries = await fs.readdir(profilesDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dbPath = path.join(profilesDir, entry.name, 'cookies.sqlite');
      if (!existsSync(dbPath)) continue;
      found.push({
        browser: 'firefox',
        browserLabel: 'Mozilla Firefox',
        profile: entry.name,
        label: `Firefox · ${entry.name}`,
        ytdlpArg: `firefox:${entry.name}`,
        cookiesPath: dbPath,
        kind: 'firefox',
        lastUsed: false,
      });
    }
  }
  return found;
}

/* ------------------------------------------------------------------ */
/* Cookie DB inspection (local, read-only copy; values never returned) */
/* ------------------------------------------------------------------ */

async function inspectProfile(profile) {
  const result = {
    accessible: false,
    locked: false,
    ytCount: 0,
    googleCount: 0,
    authValidCount: 0,
    authExpiredCount: 0,
    encPrefixes: [],
    mtime: null,
    error: null,
  };

  try {
    const stat = await fs.stat(profile.cookiesPath);
    result.mtime = stat.mtime.toISOString();
  } catch {
    result.error = 'missing';
    return result;
  }

  if (!DatabaseSync) {
    result.accessible = true;
    result.error = 'sqlite-unavailable';
    return result;
  }

  await fs.mkdir(COOKIES_DIR, { recursive: true });
  const tmpBase = path.join(COOKIES_DIR, `.inspect-${crypto.randomBytes(6).toString('hex')}`);
  const tmpDb = `${tmpBase}.sqlite`;
  const sidecars = profile.kind === 'chromium' ? ['-journal', '-wal'] : ['-wal', '-shm'];
  const copiedSidecars = [];

  try {
    try {
      await fs.copyFile(profile.cookiesPath, tmpDb);
    } catch (copyErr) {
      if (['EBUSY', 'EPERM', 'EACCES', 'EAGAIN'].includes(copyErr?.code)) {
        result.locked = true;
        result.error = 'locked';
      } else {
        result.error = String(copyErr?.code || copyErr?.message || 'copy-failed').slice(0, 60);
      }
      return result;
    }
    for (const suffix of sidecars) {
      try {
        await fs.copyFile(`${profile.cookiesPath}${suffix}`, `${tmpDb}${suffix}`);
        copiedSidecars.push(`${tmpDb}${suffix}`);
      } catch {
        // Sidecar absent or busy: main DB copy is enough in most cases
      }
    }

    const db = new DatabaseSync(tmpDb, { readOnly: true });
    let rows = [];
    try {
      if (profile.kind === 'chromium') {
        rows = db
          .prepare(
            "SELECT host_key AS host, name, hex(substr(encrypted_value, 1, 3)) AS pref, length(value) AS plain_len, CAST(expires_utc AS TEXT) AS exp FROM cookies WHERE host_key LIKE '%youtube.com%' OR host_key LIKE '%google.com%'"
          )
          .all();
      } else {
        rows = db
          .prepare(
            "SELECT host, name, 'plain' AS pref, length(value) AS plain_len, CAST(expiry AS TEXT) AS exp FROM moz_cookies WHERE host LIKE '%youtube.com%' OR host LIKE '%google.com%'"
          )
          .all();
      }
    } finally {
      db.close();
    }

    result.accessible = true;
    const prefixes = new Set();
    const now = nowSeconds();
    for (const row of rows) {
      const host = String(row.host || '').toLowerCase();
      const name = String(row.name || '');
      const isYt = host.includes('youtube.com');
      if (isYt) result.ytCount += 1;
      else result.googleCount += 1;

      if (row.plain_len > 0) prefixes.add('plain');
      const hex = String(row.pref || '').toLowerCase();
      if (hex === '763130') prefixes.add('v10');
      else if (hex === '763230') prefixes.add('v20');
      else if (hex && row.plain_len === 0) prefixes.add(`0x${hex}`);

      if (!AUTH_COOKIE_NAMES.has(name)) continue;
      let expSec = 0;
      if (profile.kind === 'chromium') {
        const raw = Number(row.exp || 0);
        expSec = raw > 0 ? raw / 1e6 - CHROME_EPOCH_OFFSET : 0;
      } else {
        expSec = Number(row.exp || 0);
      }
      if (expSec === 0 || expSec > now) result.authValidCount += 1;
      else result.authExpiredCount += 1;
    }
    result.encPrefixes = [...prefixes];
  } catch (err) {
    result.error = String(err?.message || err).slice(0, 120);
  } finally {
    await fs.rm(tmpDb, { force: true }).catch(() => {});
    for (const sidecar of copiedSidecars) {
      await fs.rm(sidecar, { force: true }).catch(() => {});
    }
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Manual cookies.txt                                                  */
/* ------------------------------------------------------------------ */

function parseNetscapeCookies(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const now = nowSeconds();
  const stats = { totalLines: lines.length, entries: 0, youtubeLines: 0, validYoutubeLines: 0, hasHeader: false };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('# Netscape') || line.startsWith('# HTTP Cookie File')) {
      stats.hasHeader = true;
      continue;
    }
    let body = line;
    if (body.startsWith('#HttpOnly_')) body = body.slice('#HttpOnly_'.length);
    else if (body.startsWith('#')) continue;
    const parts = body.split('\t');
    if (parts.length < 7) continue;
    stats.entries += 1;
    const domain = parts[0].toLowerCase();
    if (!domain.includes('youtube.com') && !domain.includes('google.com')) continue;
    stats.youtubeLines += 1;
    const exp = Number(parts[4]);
    if (!Number.isFinite(exp) || exp === 0 || exp > now) stats.validYoutubeLines += 1;
  }
  return stats;
}

export async function inspectManualCookies() {
  try {
    const stat = await fs.stat(MANUAL_COOKIES_FILE);
    if (!stat.size) return { present: false, valid: false };
    const text = await fs.readFile(MANUAL_COOKIES_FILE, 'utf8');
    const stats = parseNetscapeCookies(text);
    return {
      present: true,
      valid: stats.youtubeLines > 0 && stats.validYoutubeLines > 0,
      totalLines: stats.totalLines,
      entries: stats.entries,
      youtubeLines: stats.youtubeLines,
      validYoutubeLines: stats.validYoutubeLines,
      modifiedAt: stat.mtime.toISOString(),
    };
  } catch {
    return { present: false, valid: false };
  }
}

export async function saveManualCookies(content) {
  if (typeof content !== 'string' || !content.trim()) {
    throw httpError(400, 'Pega o sube el contenido de un archivo cookies.txt.');
  }
  if (content.length > 8 * 1024 * 1024) {
    throw httpError(413, 'El archivo de cookies es demasiado grande.');
  }
  const stats = parseNetscapeCookies(content);
  if (!stats.entries) {
    throw httpError(400, 'El archivo no tiene formato cookies.txt (Netscape). Exporta las cookies con una extensión como «Get cookies.txt LOCALLY» e inténtalo de nuevo.');
  }
  if (!stats.youtubeLines) {
    throw httpError(400, 'El archivo no contiene cookies de YouTube/Google. Exporta las cookies desde una pestaña de youtube.com con tu sesión iniciada.');
  }
  if (!stats.validYoutubeLines) {
    throw httpError(400, 'Todas las cookies de YouTube/Google del archivo están caducadas. Vuelve a exportarlas desde tu navegador.');
  }
  await fs.mkdir(COOKIES_DIR, { recursive: true });
  const normalized = content.replace(/^\uFEFF/, '');
  await fs.writeFile(MANUAL_COOKIES_FILE, normalized, { encoding: 'utf8', mode: 0o600 });
  statusCache = null;
  return inspectManualCookies();
}

export async function removeManualCookies() {
  await fs.rm(MANUAL_COOKIES_FILE, { force: true }).catch(() => {});
  statusCache = null;
  return inspectManualCookies();
}

/* ------------------------------------------------------------------ */
/* Status + strategy selection                                         */
/* ------------------------------------------------------------------ */

function scoreProfile(p) {
  let score = 0;
  if (p.accessible && !p.locked) score += 30;
  else score -= 60;
  if (p.authValidCount > 0) score += 100;
  if (p.ytCount > 0) score += 10;
  if (p.encPrefixes.length && !p.encPrefixes.includes('v20')) score += 60;
  if (p.lastUsed) score += 15;
  return score;
}

function sanitizeProfile(p) {
  return {
    browser: p.browser,
    browserLabel: p.browserLabel,
    profile: p.profile,
    label: p.label,
    ytdlpArg: p.ytdlpArg,
    lastUsed: p.lastUsed,
    accessible: p.accessible,
    locked: p.locked,
    ytCount: p.ytCount,
    googleCount: p.googleCount,
    authValidCount: p.authValidCount,
    authExpiredCount: p.authExpiredCount,
    encPrefixes: p.encPrefixes,
    ytdlpReliable: p.accessible && !p.locked && !p.encPrefixes.includes('v20'),
    detectedAt: p.mtime,
    error: p.error,
  };
}

export async function getCookieStatus({ refresh = false } = {}) {
  const now = Date.now();
  if (!refresh && statusCache && now - statusCache.at < STATUS_TTL_MS) {
    return statusCache.value;
  }

  const defs = getBrowserDefs();
  const rawProfiles = [];
  for (const def of defs.chromium) {
    try {
      rawProfiles.push(...(await scanChromiumBrowser(def)));
    } catch {
      // Ignore a broken browser installation and continue with the rest
    }
  }
  try {
    rawProfiles.push(...(await scanFirefox(defs.firefoxRoots)));
  } catch {
    // Ignore Firefox scan failures
  }

  const inspected = [];
  for (const raw of rawProfiles) {
    const info = await inspectProfile(raw);
    inspected.push({ ...raw, ...info });
  }

  inspected.sort((a, b) => {
    const diff = scoreProfile(b) - scoreProfile(a);
    if (diff !== 0) return diff;
    return String(b.mtime || '').localeCompare(String(a.mtime || ''));
  });

  const profiles = inspected.map(sanitizeProfile);
  const candidates = inspected
    .filter((p) => p.accessible && !p.locked && p.ytCount > 0 && p.authValidCount > 0)
    .map((p) => ({
      key: `${p.browser}|${p.ytdlpArg}`,
      ytdlpArg: p.ytdlpArg,
      label: p.label,
      encPrefixes: p.encPrefixes,
      ytdlpReliable: !p.encPrefixes.includes('v20'),
    }));

  const manual = await inspectManualCookies();
  const value = {
    scannedAt: new Date(now).toISOString(),
    platform: process.platform,
    sqliteAvailable: Boolean(DatabaseSync),
    manual,
    profiles,
    candidates,
    hasBrowserCandidates: candidates.length > 0,
    hasReliableBrowserCandidate: candidates.some((c) => c.ytdlpReliable),
  };
  statusCache = { at: now, value };
  return value;
}

function notFailedRecently(key) {
  const t = failedCandidates.get(key);
  if (!t) return true;
  if (Date.now() - t > FAIL_TTL_MS) {
    failedCandidates.delete(key);
    return true;
  }
  return false;
}

export function markBrowserCandidateFailed(key) {
  failedCandidates.set(key, Date.now());
}

export function markBrowserCandidateWorking(candidate) {
  if (!candidate?.key) return;
  failedCandidates.delete(candidate.key);
  workingCandidate = { key: candidate.key, ytdlpArg: candidate.ytdlpArg, label: candidate.label };
  statusCache = null;
}

export function resetYoutubeCookieCache() {
  failedCandidates.clear();
  workingCandidate = null;
  statusCache = null;
}

export function getStrategyCacheInfo() {
  return {
    working: workingCandidate ? { label: workingCandidate.label } : null,
    failed: [...failedCandidates.entries()].map(([key, at]) => ({ key, at: new Date(at).toISOString() })),
  };
}

/**
 * Ordered list of download strategies for yt-dlp:
 * manual cookies.txt -> previously working browser profile -> up to MAX_BROWSER_TRIES
 * detected browser profiles -> plain default client -> alternative clients.
 * Browser profiles that failed to decrypt/copy are remembered for FAIL_TTL_MS.
 */
export async function buildImportStrategies() {
  const status = await getCookieStatus();
  const strategies = [];

  if (status.manual.valid) {
    strategies.push({ type: 'manual', key: 'manual', label: 'cookies.txt manual', ytdlpArg: null });
  }

  const browserStrategies = [];
  if (workingCandidate && notFailedRecently(workingCandidate.key)) {
    browserStrategies.push({
      type: 'browser',
      key: workingCandidate.key,
      ytdlpArg: workingCandidate.ytdlpArg,
      label: workingCandidate.label,
    });
  }
  const seen = new Set(browserStrategies.map((s) => s.key));
  const fresh = status.candidates.filter((c) => !seen.has(c.key) && notFailedRecently(c.key));
  const reliable = fresh.filter((c) => c.ytdlpReliable);
  const risky = fresh.filter((c) => !c.ytdlpReliable);
  for (const c of [...reliable, ...risky].slice(0, MAX_BROWSER_TRIES)) {
    browserStrategies.push({ type: 'browser', key: c.key, ytdlpArg: c.ytdlpArg, label: c.label });
  }
  strategies.push(...browserStrategies);

  strategies.push({ type: 'none', key: 'none', label: 'Sin cookies', ytdlpArg: null });
  strategies.push({ type: 'none', key: 'none:android_vr', label: 'Cliente alternativo android_vr', ytdlpArg: null, client: 'android_vr' });
  strategies.push({ type: 'none', key: 'none:android', label: 'Cliente alternativo android', ytdlpArg: null, client: 'android' });
  return strategies;
}
