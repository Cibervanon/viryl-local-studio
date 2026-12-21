import { TEXT_STYLES, VIRAL_PRESETS } from './presets.js';
import {
  AudioEngine,
  computeSmartCuts,
  drawWaveform,
  formatTime,
  formatShortTime,
} from './audio.js';
import {
  createInitialClips,
  buildClipFromServerItem,
  uploadFilesToServer,
  importFromYouTube,
  trimClipOnServer,
  detectClipHighlights,
  loadImageElement,
  loadMoodboards,
  saveMoodboards,
} from './media.js';
import {
  parseLyricsText,
  parseImportedLyricsFile,
  distributeLyricTimes,
  serializeLyricsToLrc,
  serializeLyricsToSrt,
  hasWordLevelTimings,
  splitLongLyricLines,
  ensureLineWordTimings,
} from './lyrics.js';
import { renderFrame } from './renderer.js';
import {
  createDefaultVariation,
  cloneVariation,
  generateSmartVariations,
  shuffleArray,
} from './variations.js';
import { exportVariationToMp4 } from './exporter.js';
import { initYoutubeCookies, openYoutubeCookiesPanel } from './ytCookies.js';

function describeImportSource(src) {
  if (!src) return '';
  if (src.cookie) return ` · cookies: ${src.cookie}`;
  if (src.client && src.client !== 'default') return ` · cliente ${src.client}`;
  return '';
}

const audioEngine = new AudioEngine();

const state = {
  audio: {
    filename: null,
    url: null,
    name: 'Sin canción cargada',
    totalDuration: 0,
    startSec: 0,
    durationSec: 15,
    bpm: 120,
    beatStep: 2,
    beatOffset: 0,
    cutPattern: 'smart',
    manualCuts: [],
  },
  clips: createInitialClips(),
  clipsById: new Map(),
  colorFilter: 'all',
  moodboards: loadMoodboards(),
  lyrics: [
    { time: 0.4, text: 'cuando sube el ritmo' },
    { time: 3.8, text: 'nadie mira el reloj' },
    { time: 7.4, text: 'las luces en la ciudad' },
    { time: 11.0, text: 'todo suena mejor' },
  ],
  variations: [createDefaultVariation(1)],
  activeVariationIndex: 0,
  coverImagesByUrl: new Map(),
  beatOverlayImage: null,
  beatOverlayImageName: 'Por defecto / Portada',
  playback: {
    playing: false,
    currentTime: 0,
    lastFrameTs: 0,
    lastCutIndex: -1,
  },
  tapSync: {
    active: false,
    lineIndex: 0,
    wordIndex: 0,
    singleBlockOnly: false,
    targetLineIndex: -1,
  },
  overlayObjectUrl: null,
};

function rebuildClipsMap() {
  state.clipsById = new Map(state.clips.map((c) => [c.id, c]));
}
rebuildClipsMap();

function getActiveVariation() {
  return state.variations[state.activeVariationIndex] || state.variations[0];
}

let _beatInfoCacheKey = '';
let _beatInfoCacheVal = null;
let _waveformDirty = true;
let _lastTimecodeText = '';
let _lastScrubVal = -1;
let _lastHighlightedLine = -1;
let _lastHighlightedWord = -1;

function invalidateBeatCache() {
  _beatInfoCacheKey = '';
  _waveformDirty = true;
}

function getBeatInfo() {
  const manualKey = (state.audio.manualCuts || []).join(',');
  const analysisKey = audioEngine.segmentAnalysis
    ? `${audioEngine.segmentAnalysis.dropTime}|${audioEngine.segmentAnalysis.onsets?.length || 0}|${audioEngine.segmentAnalysis.durationSec}`
    : 'none';
  const key = `${state.audio.durationSec}|${state.audio.bpm}|${state.audio.beatStep}|${state.audio.beatOffset}|${state.audio.cutPattern}|${manualKey}|${analysisKey}`;
  if (key === _beatInfoCacheKey && _beatInfoCacheVal) {
    return _beatInfoCacheVal;
  }
  const info = computeSmartCuts({
    duration: state.audio.durationSec,
    bpm: state.audio.bpm,
    beatStep: state.audio.beatStep,
    offset: state.audio.beatOffset,
    cutPattern: state.audio.cutPattern,
    manualCuts: state.audio.manualCuts,
    analysis: audioEngine.segmentAnalysis,
  });
  _beatInfoCacheKey = key;
  _beatInfoCacheVal = {
    ...info,
    getEnergyAt: (t) => audioEngine.getEnergyAt(t),
  };
  return _beatInfoCacheVal;
}

// DOM Refs
const $ = (id) => document.getElementById(id);

const previewCanvas = $('previewCanvas');
const previewCtx = previewCanvas.getContext('2d');
const waveformCanvas = $('waveformCanvas');

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

// Health check
async function checkServerHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    const setPill = (id, label, ok) => {
      const el = $(id);
      if (!el) return;
      el.textContent = ok ? `${label} ✓` : `${label} ✕`;
      el.classList.toggle('ok', Boolean(ok));
      el.classList.toggle('err', !ok);
    };
    setPill('pillYtdlp', 'YT', data.tools?.ytdlp?.available);
    setPill('pillFfmpeg', 'FF', data.tools?.ffmpeg?.available);
    setPill('pillWhisper', 'IA', data.tools?.whisper?.available);
  } catch {
    showToast('No se pudo conectar con el servidor local.');
  }
}

// Build static UI grids
function initGenreGrid() {
  const grid = $('genreGrid');
  grid.innerHTML = '';
  for (const g of VIRAL_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'genre-btn';
    btn.dataset.genre = g.id;
    btn.innerHTML = `<strong>${g.label}</strong><small>${g.tag || ''}</small>`;
    btn.addEventListener('click', () => applyGenreTemplate(g));
    grid.appendChild(btn);
  }
}

function initStylesGrid() {
  const grid = $('stylesGrid');
  grid.innerHTML = '';
  for (const s of TEXT_STYLES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'style-btn';
    btn.dataset.style = s.id;
    btn.textContent = s.label;
    btn.addEventListener('click', () => {
      const v = getActiveVariation();
      v.textStyle = s.id;
      if (s.defaultColor) v.textColor = s.defaultColor;
      if (s.defaultInvert !== undefined) v.invert = Boolean(s.defaultInvert);
      syncUiFromVariation();
      renderVariationsStrip();
    });
    grid.appendChild(btn);
  }
}

function applyGenreTemplate(g) {
  const v = getActiveVariation();
  // Clicking the already-active preset deselects it (Custom / Free mode)
  if (v.activePreset === g.id) {
    v.activePreset = null;
    syncUiFromVariation();
    showToast('Preset desactivado (modo libre)');
    return;
  }

  v.activePreset = g.id;
  v.textStyle = g.textStyle;
  v.textColor = g.textColor;
  v.invert = Boolean(g.invert);
  v.beatFx = g.beatFx || 'zoom-punch';
  v.colorLook = g.colorLook || 'none';
  v.hookStyle = g.hookStyle || 'glass';
  v.cinematicBars = Boolean(g.cinematicBars);
  v.filmGrain = Boolean(g.filmGrain);
  v.hookText = g.hook;

  if (g.cutPattern && state.audio.cutPattern !== 'manual') {
    state.audio.cutPattern = g.cutPattern;
    syncCutPatternUi();
  }

  const hasUserClips = v.clipIds.some((id) => {
    const c = state.clipsById.get(id);
    return c && c.kind !== 'generative';
  });
  if (!hasUserClips) {
    v.clipIds = [...g.scenes];
  }

  syncUiFromVariation();
  renderClipsGrid();
  renderVariationsStrip();
  renderBeatTicks();
  showToast(`Preset viral "${g.label}" aplicado`);
}

// Clips UI
function renderClipsGrid() {
  const grid = $('clipsGrid');
  grid.innerHTML = '';
  const v = getActiveVariation();
  const selectedSet = new Set(v.clipIds || []);

  const visible = state.clips.filter(
    (c) => state.colorFilter === 'all' || c.colorBucket === state.colorFilter
  );

  for (const clip of visible) {
    const tile = document.createElement('div');
    tile.className = 'clip-tile' + (selectedSet.has(clip.id) ? ' selected' : '');

    const img = document.createElement('img');
    img.src = clip.thumbDataUrl || '';
    img.alt = clip.name;
    tile.appendChild(img);

    const badge = document.createElement('span');
    badge.className = 'clip-tile-badge';
    badge.textContent =
      clip.source === 'youtube' ? 'YT' : clip.kind === 'generative' ? 'GEN' : clip.kind === 'video' ? 'VID' : 'IMG';
    tile.appendChild(badge);

    if (clip.kind === 'video' && Array.isArray(clip.highlights) && clip.highlights.length > 1) {
      const hlBadge = document.createElement('span');
      hlBadge.className = 'clip-tile-highlights';
      hlBadge.textContent = `✨ ${clip.highlights.length}`;
      hlBadge.title = `${clip.highlights.length} momentos interesantes detectados (salta entre ellos en cada corte)`;
      tile.appendChild(hlBadge);
    }

    if (clip.kind !== 'generative') {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'clip-tile-edit';
      editBtn.textContent = '✂';
      editBtn.title = 'Recortar y encuadrar clip 9:16';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openClipTrimmer(clip);
      });
      tile.appendChild(editBtn);

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'clip-tile-remove';
      rm.textContent = '×';
      rm.title = 'Eliminar clip';
      rm.addEventListener('click', async (e) => {
        e.stopPropagation();
        state.clips = state.clips.filter((x) => x.id !== clip.id);
        rebuildClipsMap();
        state.variations.forEach((vr) => {
          vr.clipIds = vr.clipIds.filter((id) => id !== clip.id);
        });
        if (clip.filename) {
          fetch(`/api/media/${encodeURIComponent(clip.filename)}`, { method: 'DELETE' }).catch(() => {});
        }
        renderClipsGrid();
      });
      tile.appendChild(rm);
    }

    const label = document.createElement('div');
    label.className = 'clip-tile-label';
    label.textContent = clip.name;
    tile.appendChild(label);

    tile.addEventListener('click', () => {
      if (v.videoMode === 'single-video') {
        v.clipIds = [clip.id];
      } else if (selectedSet.has(clip.id)) {
        if (v.clipIds.length > 1) {
          v.clipIds = v.clipIds.filter((id) => id !== clip.id);
        }
      } else {
        v.clipIds.push(clip.id);
      }
      renderClipsGrid();
      renderVariationsStrip();
    });

    grid.appendChild(tile);
  }

  $('clipCountBadge').textContent = `${v.clipIds.length} activos`;
}

// Moodboards UI
function renderMoodboards() {
  const list = $('moodboardList');
  list.innerHTML = '';
  if (state.moodboards.length === 0) {
    list.innerHTML = '<span class="mono-val">Guarda tus clips favoritos como tablero</span>';
    return;
  }
  for (const mb of state.moodboards) {
    const pill = document.createElement('div');
    pill.className = 'moodboard-pill';
    const labelSpan = document.createElement('span');
    labelSpan.textContent = `${mb.name} (${mb.clipIds.length})`;
    pill.appendChild(labelSpan);
    pill.addEventListener('click', () => {
      const validIds = mb.clipIds.filter((id) => state.clipsById.has(id));
      if (validIds.length === 0) {
        showToast('Los clips de este tablero ya no están cargados.');
        return;
      }
      getActiveVariation().clipIds = validIds;
      renderClipsGrid();
      showToast(`Moodboard "${mb.name}" aplicado`);
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = '×';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      state.moodboards = state.moodboards.filter((x) => x.id !== mb.id);
      saveMoodboards(state.moodboards);
      renderMoodboards();
    });
    pill.appendChild(del);
    list.appendChild(pill);
  }
}

// Variations UI
function renderVariationsStrip() {
  const strip = $('variationsStrip');
  strip.innerHTML = '';
  $('variationCountBadge').textContent = `${state.variations.length} / 50`;

  state.variations.forEach((v, idx) => {
    const card = document.createElement('div');
    card.className = 'variation-card' + (idx === state.activeVariationIndex ? ' active' : '');

    const top = document.createElement('div');
    top.className = 'variation-top';
    const vLabel = document.createElement('span');
    vLabel.textContent = `Aa ${v.label}`;
    top.appendChild(vLabel);

    if (state.variations.length > 1) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'variation-del';
      del.textContent = '×';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        state.variations.splice(idx, 1);
        if (state.activeVariationIndex >= state.variations.length) {
          state.activeVariationIndex = state.variations.length - 1;
        }
        syncUiFromVariation();
        renderClipsGrid();
        renderVariationsStrip();
      });
      top.appendChild(del);
    }

    const meta1 = document.createElement('div');
    meta1.className = 'variation-meta';
    meta1.textContent = `${v.textStyle.toUpperCase()} · ${v.clipIds.length} clips`;

    const meta2 = document.createElement('div');
    meta2.className = 'variation-meta';
    meta2.textContent = v.hookText || 'Sin hook';

    card.appendChild(top);
    card.appendChild(meta1);
    card.appendChild(meta2);

    card.addEventListener('click', () => {
      state.activeVariationIndex = idx;
      syncUiFromVariation();
      renderClipsGrid();
      renderVariationsStrip();
    });

    strip.appendChild(card);
  });
}

// Lyrics UI
function renderLyricsEditor() {
  $('inputLyricsRaw').value = serializeLyricsToLrc(state.lyrics);
  const badge = $('wordLevelBadge');
  if (badge) {
    badge.textContent = hasWordLevelTimings(state.lyrics) ? 'Palabra a palabra ✓' : 'Líneas (auto-palabras)';
  }
  renderTimedLinesList();
}

function renderTimedLinesList() {
  const container = $('timedLinesList');
  const prevScroll = container.scrollTop;
  container.innerHTML = '';
  _lastHighlightedLine = -1;
  _lastHighlightedWord = -1;

  if (state.lyrics.length === 0) {
    container.innerHTML = '<p class="hint-text">Sin letras aún. Pulsa <b>✨ Transcribir con IA</b> arriba, importa un archivo o añade una línea manual.</p>';
    return;
  }

  state.lyrics.forEach((line, idx) => {
    const row = document.createElement('div');
    row.className = 'lyric-card-row';
    row.dataset.lineIdx = String(idx);
    if (state.tapSync.active && state.tapSync.singleBlockOnly && state.tapSync.targetLineIndex === idx) {
      row.classList.add('is-editing');
    }

    const top = document.createElement('div');
    top.className = 'lyric-card-top';

    const timeInput = document.createElement('input');
    timeInput.type = 'number';
    timeInput.step = '0.05';
    timeInput.min = '0';
    timeInput.value = String(line.time);
    timeInput.title = 'Segundo de entrada';
    timeInput.addEventListener('change', () => {
      const nextT = Math.max(0, Number(timeInput.value) || 0);
      const delta = nextT - state.lyrics[idx].time;
      state.lyrics[idx].time = Number(nextT.toFixed(2));
      if (Array.isArray(state.lyrics[idx].words)) {
        state.lyrics[idx].words = state.lyrics[idx].words.map((w) => ({
          ...w,
          time: Math.max(0, Number((w.time + delta).toFixed(2))),
          ...(Number.isFinite(w.end) ? { end: Math.max(0, Number((w.end + delta).toFixed(2))) } : {}),
        }));
      }
      state.lyrics.sort((a, b) => a.time - b.time);
      renderLyricsEditor();
    });

    const textInput = document.createElement('input');
    textInput.type = 'text';
    textInput.value = line.text;
    textInput.placeholder = 'Frase...';
    textInput.addEventListener('change', () => {
      const newText = textInput.value.trim();
      const newTokens = newText.split(/\s+/).filter(Boolean);
      const curLine = state.lyrics[idx];
      curLine.text = newText;
      // Preserve exact word timestamps if the user only fixed a typo (same word count)!
      if (Array.isArray(curLine.words) && curLine.words.length === newTokens.length) {
        curLine.words = curLine.words.map((w, wi) => ({ ...w, word: newTokens[wi] }));
      } else {
        delete curLine.words;
        ensureLineWordTimings(state.lyrics, state.audio.durationSec);
      }
      renderLyricsEditor();
    });

    const tag = document.createElement('span');
    tag.className = 'lyric-word-tag';
    if (Array.isArray(line.words) && line.words.length > 0) {
      tag.textContent = `✓ ${line.words.length}p`;
      tag.title = 'Sincronizado palabra a palabra';
    } else {
      tag.style.display = 'none';
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'lyric-row-del';
    delBtn.textContent = '×';
    delBtn.title = 'Eliminar bloque';
    delBtn.addEventListener('click', () => {
      state.lyrics.splice(idx, 1);
      renderLyricsEditor();
    });

    top.appendChild(timeInput);
    top.appendChild(textInput);
    top.appendChild(tag);
    top.appendChild(delBtn);
    row.appendChild(top);

    // Per-block precision controls (jump, re-sync ONLY this block, nudge ±0.1s)
    const actionsRow = document.createElement('div');
    actionsRow.className = 'lyric-block-actions';

    const idxTag = document.createElement('span');
    idxTag.className = 'lyric-block-idx';
    idxTag.textContent = `#${idx + 1}`;
    actionsRow.appendChild(idxTag);

    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'lyric-mini-btn';
    jumpBtn.textContent = '▶ Ir';
    jumpBtn.title = 'Saltar a este bloque y reproducir desde 0.35s antes';
    jumpBtn.addEventListener('click', () => {
      const target = Math.max(0, Number(line.time) - 0.35);
      state.playback.currentTime = target;
      startPlayback();
    });
    actionsRow.appendChild(jumpBtn);

    const resyncBtn = document.createElement('button');
    resyncBtn.type = 'button';
    resyncBtn.className = 'lyric-mini-btn accent';
    resyncBtn.textContent = '⏱ Re-marcar bloque';
    resyncBtn.title = 'Re-marcar palabra a palabra SOLO este bloque (sin tocar los demás)';
    resyncBtn.addEventListener('click', () => startTapSync(idx));
    actionsRow.appendChild(resyncBtn);

    const shiftBlock = (delta) => {
      const cur = state.lyrics[idx];
      const nextLineT = Math.max(0, Number((cur.time + delta).toFixed(2)));
      const applied = nextLineT - cur.time;
      cur.time = nextLineT;
      if (Array.isArray(cur.words)) {
        cur.words = cur.words.map((w) => ({
          ...w,
          time: Math.max(0, Number((w.time + applied).toFixed(2))),
          ...(Number.isFinite(w.end) ? { end: Math.max(0, Number((w.end + applied).toFixed(2))) } : {}),
        }));
      }
      renderLyricsEditor();
    };

    const minusBtn = document.createElement('button');
    minusBtn.type = 'button';
    minusBtn.className = 'lyric-mini-btn';
    minusBtn.textContent = '−0.1s';
    minusBtn.title = 'Adelantar todo este bloque 0.1s';
    minusBtn.addEventListener('click', () => shiftBlock(-0.1));
    actionsRow.appendChild(minusBtn);

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.className = 'lyric-mini-btn';
    plusBtn.textContent = '+0.1s';
    plusBtn.title = 'Retrasar todo este bloque 0.1s';
    plusBtn.addEventListener('click', () => shiftBlock(0.1));
    actionsRow.appendChild(plusBtn);

    const aiBlockBtn = document.createElement('button');
    aiBlockBtn.type = 'button';
    aiBlockBtn.className = 'lyric-mini-btn';
    aiBlockBtn.textContent = '✨ IA';
    aiBlockBtn.title = 'Re-sincronizar SOLO este bloque con Whisper IA local';
    aiBlockBtn.addEventListener('click', () => resyncSingleBlockWithAi(idx, aiBlockBtn));
    actionsRow.appendChild(aiBlockBtn);

    row.appendChild(actionsRow);

    // Interactive clickable word pills: click any word while song plays to stamp its exact second!
    const nextLineT = idx + 1 < state.lyrics.length ? state.lyrics[idx + 1].time : state.audio.durationSec;
    const rawWords =
      Array.isArray(line.words) && line.words.length > 0
        ? line.words
        : line.text
            .split(/\s+/)
            .filter(Boolean)
            .map((w, wi, arr) => ({
              word: w,
              time: Number((line.time + (Math.max(0.4, nextLineT - line.time) * wi) / arr.length).toFixed(2)),
            }));

    if (rawWords.length > 0) {
      const wordsRow = document.createElement('div');
      wordsRow.className = 'lyric-words-row';
      rawWords.forEach((wObj, wIdx) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'word-pill';
        pill.dataset.wordIdx = String(wIdx);
        const timeSpan = document.createElement('span');
        timeSpan.textContent = `${Number(wObj.time).toFixed(2)}s`;
        pill.appendChild(timeSpan);
        pill.appendChild(document.createTextNode(` ${wObj.word}`));
        pill.title = 'Haz clic para marcar esta palabra en el segundo actual del reproductor';
        pill.addEventListener('click', () => {
          ensureLineWordTimings(state.lyrics, state.audio.durationSec);
          const nowT = Number(state.playback.currentTime.toFixed(2));
          state.lyrics[idx].words[wIdx].time = nowT;
          if (wIdx === 0) {
            state.lyrics[idx].time = nowT;
          }
          // Smoothly push subsequent words in the same block if they are earlier than nowT
          for (let k = wIdx + 1; k < state.lyrics[idx].words.length; k++) {
            if (state.lyrics[idx].words[k].time <= state.lyrics[idx].words[k - 1].time) {
              state.lyrics[idx].words[k].time = Number((state.lyrics[idx].words[k - 1].time + 0.18).toFixed(2));
            }
          }
          renderLyricsEditor();
          showToast(`"${wObj.word}" marcada en ${nowT.toFixed(2)}s`);
        });
        wordsRow.appendChild(pill);
      });
      row.appendChild(wordsRow);
    }

    container.appendChild(row);
  });

  container.scrollTop = prevScroll;
}

function updateLiveLyricHighlight(t) {
  if (!state.lyrics.length) return;
  const list = $('timedLinesList');
  if (!list || list.offsetParent === null) return;

  let activeLi = -1;
  for (let i = 0; i < state.lyrics.length; i++) {
    if (state.lyrics[i].time <= t + 0.03) activeLi = i;
    else break;
  }

  let activeWi = -1;
  if (activeLi >= 0) {
    const line = state.lyrics[activeLi];
    if (Array.isArray(line.words) && line.words.length > 0) {
      for (let i = 0; i < line.words.length; i++) {
        if (line.words[i].time <= t + 0.03) activeWi = i;
        else break;
      }
    }
  }

  if (activeLi === _lastHighlightedLine && activeWi === _lastHighlightedWord) return;
  _lastHighlightedLine = activeLi;
  _lastHighlightedWord = activeWi;

  list.querySelectorAll('.lyric-card-row.is-active').forEach((el) => el.classList.remove('is-active'));
  list.querySelectorAll('.word-pill.is-active').forEach((el) => el.classList.remove('is-active'));

  if (activeLi >= 0) {
    const row = list.querySelector(`.lyric-card-row[data-line-idx="${activeLi}"]`);
    if (row) {
      row.classList.add('is-active');
      if (activeWi >= 0) {
        const pill = row.querySelector(`.word-pill[data-word-idx="${activeWi}"]`);
        if (pill) pill.classList.add('is-active');
      }
    }
  }
}

function syncUiFromVariation() {
  const v = getActiveVariation();

  document.querySelectorAll('#videoModeGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === v.videoMode);
  });

  document.querySelectorAll('#textModeGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.textmode === v.textMode);
  });

  $('inputHookText').value = v.hookText || '';
  $('inputHookDuration').value = String(v.hookDuration || 3.5);
  $('hookDurVal').textContent = `${Number(v.hookDuration || 3.5).toFixed(1)}s`;

  document.querySelectorAll('#hookPosGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.hookpos === (v.hookPos || 'top'));
  });

  document.querySelectorAll('#hookStyleGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.hookstyle === (v.hookStyle || 'glass'));
  });

  if ($('previewMetaLabel')) {
    $('previewMetaLabel').textContent = `9:16 · 1080×1920 · Var ${v.label}`;
  }

  const activeStyleObj = TEXT_STYLES.find((s) => s.id === v.textStyle);
  if ($('revealModeBadge') && activeStyleObj) {
    $('revealModeBadge').textContent = activeStyleObj.revealMode;
  }

  document.querySelectorAll('.style-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.style === v.textStyle);
  });

  document.querySelectorAll('#colorSwatches .swatch').forEach((s) => {
    s.classList.toggle('active', s.dataset.hex.toLowerCase() === (v.textColor || '#ffffff').toLowerCase());
  });
  $('inputCustomColor').value = v.textColor || '#ffffff';
  $('toggleInvert').checked = Boolean(v.invert);

  $('inputTextScale').value = String(v.textScale || 100);
  $('textScaleVal').textContent = `${v.textScale || 100}%`;
  $('inputHookScale').value = String(v.hookScale || 100);
  $('hookScaleVal').textContent = `${v.hookScale || 100}%`;

  $('selectBeatFx').value = v.beatFx || 'zoom-punch';
  $('selectColorLook').value = v.colorLook || 'none';
  $('toggleCinematic').checked = Boolean(v.cinematicBars);
  $('toggleFilmGrain').checked = Boolean(v.filmGrain);

  // Sync preset active state (supports null = None / Custom)
  document.querySelectorAll('.genre-btn').forEach((b) => {
    b.classList.toggle('active', Boolean(v.activePreset) && b.dataset.genre === v.activePreset);
  });

  // Sync Lyric Display Mode & Entrance Animation
  document.querySelectorAll('#lyricDisplayModeGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.ldmode === (v.lyricDisplayMode || 'auto'));
  });
  if ($('selectLyricEntrance')) {
    $('selectLyricEntrance').value = v.lyricEntrance || 'pop';
  }
  if ($('selectClipTransition')) {
    $('selectClipTransition').value = v.clipTransition || 'none';
  }
  if ($('inputHighlightColor') && v.lyricHighlightColor) {
    $('inputHighlightColor').value = v.lyricHighlightColor;
  }
  const fi = Number(v.audioFadeIn) || 0;
  const fo = Number(v.audioFadeOut ?? 0.6);
  if ($('inputAudioFadeIn')) $('inputAudioFadeIn').value = String(fi);
  if ($('audioFadeInVal')) $('audioFadeInVal').textContent = `${fi.toFixed(1)}s`;
  if ($('inputAudioFadeOut')) $('inputAudioFadeOut').value = String(fo);
  if ($('audioFadeOutVal')) $('audioFadeOutVal').textContent = `${fo.toFixed(1)}s`;

  // Sync Beat-Reactive FX & Visual Overlays
  if ($('selectReactiveFx')) $('selectReactiveFx').value = v.reactiveFx || 'bass-pump';
  const rInt = v.reactiveIntensity ?? 55;
  if ($('inputReactiveIntensity')) $('inputReactiveIntensity').value = String(rInt);
  if ($('reactiveIntensityVal')) $('reactiveIntensityVal').textContent = `${rInt}%`;
  const bpStr = v.bassPumpStrength ?? 100;
  if ($('inputBassPumpStrength')) $('inputBassPumpStrength').value = String(bpStr);
  if ($('bassPumpStrengthVal')) $('bassPumpStrengthVal').textContent = `${bpStr}%`;
  const bpDec = Number(v.bassPumpDecay) || 0.42;
  if ($('inputBassPumpDecay')) $('inputBassPumpDecay').value = String(bpDec);
  if ($('bassPumpDecayVal')) $('bassPumpDecayVal').textContent = `${bpDec.toFixed(2)}s`;
  syncBassPumpUi();

  const bOv = v.beatOverlay || 'none';
  document.querySelectorAll('#beatOverlayGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.overlay === bOv);
  });
  $('beatOverlayExtras')?.classList.toggle('hidden', bOv === 'none');
  document.querySelectorAll('#beatOverlayPosGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.opos === (v.beatOverlayPos || 'bottom'));
  });
  const oScale = v.beatOverlayScale || 100;
  if ($('inputBeatOverlayScale')) $('inputBeatOverlayScale').value = String(oScale);
  if ($('beatOverlayScaleVal')) $('beatOverlayScaleVal').textContent = `${oScale}%`;
  if ($('beatOverlayImgLabel')) $('beatOverlayImgLabel').textContent = state.beatOverlayImageName || 'Por defecto / Portada';

  $('toggleOutro').checked = Boolean(v.outro?.enabled);
  $('outroFields').classList.toggle('disabled', !v.outro?.enabled);
  $('inputSongTitle').value = v.outro?.songTitle || '';
  $('inputArtistName').value = v.outro?.artistName || '';
  $('inputOutroDuration').value = String(v.outro?.duration || 2.5);
  $('outroDurVal').textContent = `${Number(v.outro?.duration || 2.5).toFixed(1)}s`;
  $('coverNameLabel').textContent = v.outro?.coverName || 'Sin portada';
}

function syncCutPatternUi() {
  const pat = state.audio.cutPattern || 'smart';
  document.querySelectorAll('#cutPatternGroup .pattern-card').forEach((c) => {
    c.classList.toggle('active', c.dataset.pattern === pat);
  });
  $('fixedBeatControls')?.classList.toggle('hidden', pat !== 'fixed');
  $('manualCutControls')?.classList.toggle('hidden', pat !== 'manual');
  renderManualCutChips();
}

function renderManualCutChips() {
  const box = $('manualCutChips');
  if (!box) return;
  box.innerHTML = '';
  const list = state.audio.manualCuts || [];
  if (list.length === 0) {
    box.innerHTML = '<span class="mono-val">Aún no has marcado cortes manuales.</span>';
    return;
  }
  list.forEach((sec, idx) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'cut-chip';
    chip.textContent = `${sec.toFixed(2)}s ×`;
    chip.title = 'Haz clic para quitar este corte';
    chip.addEventListener('click', () => {
      state.audio.manualCuts.splice(idx, 1);
      renderManualCutChips();
      renderBeatTicks();
    });
    box.appendChild(chip);
  });
}

function addManualCutAtPlayhead() {
  if (state.audio.cutPattern !== 'manual') {
    state.audio.cutPattern = 'manual';
    syncCutPatternUi();
  }
  const t = Number(state.playback.currentTime.toFixed(2));
  if (t <= 0.08 || t >= state.audio.durationSec - 0.08) return;
  const dup = state.audio.manualCuts.some((c) => Math.abs(c - t) < 0.12);
  if (!dup) {
    state.audio.manualCuts.push(t);
    state.audio.manualCuts.sort((a, b) => a - b);
    renderManualCutChips();
    renderBeatTicks();
    const ind = $('beatPulseIndicator');
    ind.classList.add('pulse');
    setTimeout(() => ind.classList.remove('pulse'), 140);
  }
}

// Bass Pump timing: auto (heavy hits) or user-marked moments
function renderBassPumpChips() {
  const box = $('bassPumpChips');
  if (!box) return;
  const v = getActiveVariation();
  const list = Array.isArray(v.bassPumpMarks) ? v.bassPumpMarks : [];
  box.innerHTML = '';
  if (list.length === 0) {
    box.innerHTML = '<span class="mono-val">Sin marcas: va en automático.</span>';
    return;
  }
  list.forEach((sec, idx) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'cut-chip';
    chip.textContent = `💓 ${Number(sec).toFixed(2)}s ×`;
    chip.title = 'Haz clic para quitar esta marca';
    chip.addEventListener('click', () => {
      v.bassPumpMarks.splice(idx, 1);
      syncBassPumpUi();
    });
    box.appendChild(chip);
  });
}

function syncBassPumpUi() {
  const v = getActiveVariation();
  const fx = v.reactiveFx || 'bass-pump';
  const mode = v.bassPumpMode || 'auto';
  const usesTiming = fx === 'bass-pump' || fx === 'zoom-tilt' || fx === 'flash-beat';
  $('bassPumpTimingField')?.classList.toggle('hidden', !usesTiming);
  document.querySelectorAll('#bassPumpModeGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.bpmode === mode);
  });
  $('bassPumpManualBox')?.classList.toggle('hidden', !(usesTiming && mode === 'manual'));
  renderBassPumpChips();
}

function addBassPumpMarkAtPlayhead() {
  const v = getActiveVariation();
  v.reactiveFx = 'bass-pump';
  v.bassPumpMode = 'manual';
  if (!Array.isArray(v.bassPumpMarks)) v.bassPumpMarks = [];
  const dur = Math.max(0.1, state.audio.durationSec || 0);
  const t = Number(Math.max(0, Math.min(dur, state.playback.currentTime)).toFixed(2));
  const dup = v.bassPumpMarks.some((m) => Math.abs(Number(m) - t) < 0.08);
  if (!dup) {
    v.bassPumpMarks.push(t);
    v.bassPumpMarks.sort((a, b) => a - b);
    showToast(`💓 Bass Pump marcado en ${t.toFixed(2)}s`);
  }
  syncBassPumpUi();
  const ind = $('beatPulseIndicator');
  if (ind) {
    ind.classList.add('pulse');
    setTimeout(() => ind.classList.remove('pulse'), 140);
  }
}

function renderBeatTicks() {
  invalidateBeatCache();
  const container = $('beatTicks');
  container.innerHTML = '';
  const { cuts, dropTime } = getBeatInfo();
  const dur = Math.max(1, state.audio.durationSec);
  for (const c of cuts) {
    const tick = document.createElement('div');
    tick.className = 'beat-tick';
    tick.style.left = `${(c / dur) * 100}%`;
    container.appendChild(tick);
  }
  $('scrubBar').max = String(dur);
  if ($('cutCountBadge')) {
    $('cutCountBadge').textContent = `${Math.max(0, cuts.length - 1)} cortes`;
  }
  const dropBadge = $('dropDetectedBadge');
  if (dropBadge) {
    if (dropTime !== null && dropTime > 0 && audioEngine.buffer) {
      dropBadge.textContent = `Drop ~${dropTime.toFixed(1)}s`;
      dropBadge.classList.remove('hidden');
    } else {
      dropBadge.classList.add('hidden');
    }
  }
}

function updateAudioRangeUi() {
  const start = state.audio.startSec;
  const dur = state.audio.durationSec;
  $('inputStartSec').value = String(Number(start.toFixed(1)));
  $('inputDurationSec').value = String(dur);
  const rangeStr = `${formatShortTime(start)} → ${formatShortTime(start + dur)}`;
  $('trackRangeLabel').textContent = rangeStr;
  if ($('aiSliceLabel')) {
    $('aiSliceLabel').textContent = `Tramo ${rangeStr}`;
  }
  $('bpmBadge').textContent = `${state.audio.bpm} BPM`;
  $('inputBpm').value = String(state.audio.bpm);
  $('beatOffsetVal').textContent = `${Number(state.audio.beatOffset).toFixed(2)}s`;

  document.querySelectorAll('#durationPresets button').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.dur) === dur);
  });

  if (audioEngine.buffer) {
    audioEngine.analyzeSegment(start, dur);
  }

  invalidateBeatCache();
  renderBeatTicks();
  const { cuts, dropTime } = getBeatInfo();
  drawWaveform(
    waveformCanvas,
    audioEngine.peaks,
    state.audio.totalDuration,
    state.audio.startSec,
    state.audio.durationSec,
    state.playback.currentTime,
    cuts,
    dropTime
  );
}

// Audio loading helper
async function loadTrackFromServerItem(item) {
  showToast('Analizando forma de onda y detectando BPM…');
  const info = await audioEngine.loadFromUrl(item.url);
  state.audio.filename = item.filename;
  state.audio.url = item.url;
  state.audio.name = item.title || item.originalName || 'Canción';
  state.audio.totalDuration = info.duration;
  state.audio.startSec = 0;
  state.audio.durationSec = Math.min(state.audio.durationSec || 15, Math.max(3, Math.floor(info.duration)));
  state.audio.bpm = info.bpm;

  $('trackName').textContent = state.audio.name;
  $('waveformHint').style.display = 'none';
  stopPlayback();
  state.playback.currentTime = 0;
  updateAudioRangeUi();
  showToast(`Canción lista · ${info.bpm} BPM detectados`);
}

// Playback loop
function startPlayback() {
  state.playback.playing = true;
  state.playback.lastFrameTs = performance.now();
  $('btnPlayPause').textContent = '⏸';
  if (audioEngine.buffer) {
    audioEngine.playSegment(state.audio.startSec, state.audio.durationSec, state.playback.currentTime);
  }
}

function stopPlayback() {
  state.playback.playing = false;
  $('btnPlayPause').textContent = '▶';
  audioEngine.stop();
}

function togglePlayback() {
  if (state.playback.playing) {
    stopPlayback();
  } else {
    if (state.playback.currentTime >= state.audio.durationSec - 0.05) {
      state.playback.currentTime = 0;
    }
    startPlayback();
  }
}

function animationLoop(now) {
  const dt = state.playback.lastFrameTs ? (now - state.playback.lastFrameTs) / 1000 : 0;
  state.playback.lastFrameTs = now;

  if (state.playback.playing) {
    if (audioEngine.buffer && audioEngine.isPlaying) {
      state.playback.currentTime = audioEngine.getRelativeTime();
    } else {
      state.playback.currentTime += dt;
    }

    if (state.playback.currentTime >= state.audio.durationSec) {
      state.playback.currentTime = 0;
      if (state.tapSync.active) {
        stopTapSync();
        stopPlayback();
      } else if (audioEngine.buffer) {
        audioEngine.playSegment(state.audio.startSec, state.audio.durationSec, 0);
      }
    }
  }

  const v = getActiveVariation();
  const beatInfo = getBeatInfo();
  const coverImage = v.outro?.coverUrl ? state.coverImagesByUrl.get(v.outro.coverUrl) || null : null;

  // Detect cut change BEFORE rendering so video only seeks at exact cut boundary
  const cuts = beatInfo.cuts && beatInfo.cuts.length ? beatInfo.cuts : [0];
  let nextCutIndex = 0;
  for (let i = 0; i < cuts.length; i++) {
    if (cuts[i] <= state.playback.currentTime + 0.005) nextCutIndex = i;
    else break;
  }
  const cutChanged = nextCutIndex !== state.playback.lastCutIndex;

  // Pause non-active video clips so only the active clip plays smoothly
  const activeIds = v.clipIds && v.clipIds.length ? v.clipIds : [];
  const activeClipId =
    activeIds.length > 0
      ? v.videoMode === 'single-video'
        ? activeIds[0]
        : activeIds[nextCutIndex % activeIds.length]
      : null;

  for (const c of state.clips) {
    if (c.kind === 'video' && c.element && c.id !== activeClipId && !c.element.paused) {
      c.element.pause();
    }
  }

  const { cutIndex } = renderFrame(
    previewCtx,
    previewCanvas.width,
    previewCanvas.height,
    {
      audio: state.audio,
      variation: v,
      clipsById: state.clipsById,
      lyrics: state.lyrics,
      coverImage,
      beatOverlayImage: state.beatOverlayImage,
      isPlaying: state.playback.playing,
      cutChanged,
    },
    state.playback.currentTime,
    beatInfo
  );

  // Beat indicator pulse on cut change
  if (cutIndex !== state.playback.lastCutIndex) {
    state.playback.lastCutIndex = cutIndex;
    if (state.playback.playing) {
      const ind = $('beatPulseIndicator');
      ind.classList.add('pulse');
      setTimeout(() => ind.classList.remove('pulse'), 110);
    }
  }

  const curT = state.playback.currentTime;
  if (Math.abs(curT - _lastScrubVal) > 0.015) {
    _lastScrubVal = curT;
    $('scrubBar').value = String(curT);
    const tc = `${formatTime(curT)} / ${formatTime(state.audio.durationSec)}`;
    if (tc !== _lastTimecodeText) {
      _lastTimecodeText = tc;
      $('timecode').textContent = tc;
    }
    updateLiveLyricHighlight(curT);
  }

  if (audioEngine.peaks.length > 0 && (state.playback.playing || _waveformDirty)) {
    _waveformDirty = false;
    drawWaveform(
      waveformCanvas,
      audioEngine.peaks,
      state.audio.totalDuration,
      state.audio.startSec,
      state.audio.durationSec,
      curT,
      beatInfo.cuts,
      beatInfo.dropTime
    );
  }

  requestAnimationFrame(animationLoop);
}

// Tap-to-Sync (Word-by-Word interactive stamping — full song OR single block!)
function updateTapSyncPreviewLabel() {
  const line = state.lyrics[state.tapSync.lineIndex];
  const word = line?.words?.[state.tapSync.wordIndex];
  if (!line || !word) return;
  const scopeTag = state.tapSync.singleBlockOnly ? `[Solo bloque #${state.tapSync.targetLineIndex + 1}] ` : '';
  $('tapNextLinePreview').textContent = `${scopeTag}Línea ${state.tapSync.lineIndex + 1} · Palabra ${state.tapSync.wordIndex + 1}/${line.words.length}: "${word.word}"`;
}

function startTapSync(onlyLineIndex = null) {
  if (state.lyrics.length === 0) {
    showToast('Escribe o genera letras primero.');
    return;
  }
  ensureLineWordTimings(state.lyrics, state.audio.durationSec);
  const singleBlock = Number.isInteger(onlyLineIndex) && onlyLineIndex >= 0 && onlyLineIndex < state.lyrics.length;
  state.tapSync.active = true;
  state.tapSync.singleBlockOnly = singleBlock;
  state.tapSync.targetLineIndex = singleBlock ? onlyLineIndex : -1;
  state.tapSync.lineIndex = singleBlock ? onlyLineIndex : 0;
  state.tapSync.wordIndex = 0;

  $('tapSyncPanel').classList.remove('hidden');
  updateTapSyncPreviewLabel();

  if (singleBlock) {
    const startAt = Math.max(0, Number(state.lyrics[onlyLineIndex].time) - 0.6);
    state.playback.currentTime = startAt;
    showToast(`Re-marcando solo el bloque #${onlyLineIndex + 1} — pulsa Espacio en cada palabra`);
  } else {
    state.playback.currentTime = 0;
  }
  renderTimedLinesList();
  startPlayback();
}

function stampTapSyncLine() {
  if (!state.tapSync.active) return;
  const li = state.tapSync.lineIndex;
  const wi = state.tapSync.wordIndex;
  const line = state.lyrics[li];
  if (!line || !line.words || wi >= line.words.length) {
    stopTapSync();
    return;
  }

  const nowT = Number(state.playback.currentTime.toFixed(2));
  line.words[wi].time = nowT;
  if (wi === 0) line.time = nowT;
  if (wi > 0) line.words[wi - 1].end = nowT;

  // Advance to next word or next line
  if (wi + 1 < line.words.length) {
    state.tapSync.wordIndex = wi + 1;
  } else if (state.tapSync.singleBlockOnly) {
    stopTapSync();
    renderLyricsEditor();
    showToast(`¡Bloque #${li + 1} re-marcado!`);
    return;
  } else {
    state.tapSync.lineIndex = li + 1;
    state.tapSync.wordIndex = 0;
  }

  renderLyricsEditor();

  if (state.tapSync.lineIndex >= state.lyrics.length) {
    stopTapSync();
    showToast('¡Todas las palabras sincronizadas!');
  } else {
    updateTapSyncPreviewLabel();
  }
}

function stopTapSync() {
  state.tapSync.active = false;
  state.tapSync.singleBlockOnly = false;
  state.tapSync.targetLineIndex = -1;
  $('tapSyncPanel').classList.add('hidden');
  renderTimedLinesList();
}

// Clip Trimmer & Framing Modal
let editingClip = null;
let trimRafId = null;

function drawTrimPreview() {
  if (!editingClip) return;
  const c = $('trimPreviewCanvas');
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, c.width, c.height);

  const el = editingClip.element;
  if (el && (editingClip.kind === 'image' || el.readyState >= 2)) {
    const sw = el.videoWidth || el.naturalWidth || c.width;
    const sh = el.videoHeight || el.naturalHeight || c.height;
    const zoom = Number($('inputClipZoom').value) || 1;
    const fx = (Number($('inputClipFocalX').value) || 50) / 100;
    const sc = Math.max(c.width / sw, c.height / sh) * zoom;
    const dw = sw * sc;
    const dh = sh * sc;
    ctx.drawImage(el, (c.width - dw) * fx, (c.height - dh) / 2, dw, dh);

    if (editingClip.kind === 'video') {
      const tStart = Math.max(0, Number($('inputClipTrimStart').value) || 0);
      const tEnd = Math.max(tStart + 0.2, Number($('inputClipTrimEnd').value) || editingClip.duration || 5);
      if (el.currentTime < tStart || el.currentTime >= tEnd) {
        try { el.currentTime = tStart; } catch {}
      }
    }
  }
  trimRafId = requestAnimationFrame(drawTrimPreview);
}

function openClipTrimmer(clip) {
  stopPlayback();
  editingClip = clip;
  $('trimModalTitle').textContent = `Recortar: ${clip.name}`;
  const isVideo = clip.kind === 'video';
  $('trimTimeRow').classList.toggle('hidden', !isVideo);
  $('btnApplyFfmpegTrim').classList.toggle('hidden', !isVideo || !clip.filename);

  if (isVideo) {
    const dur = Number((clip.duration || clip.element?.duration || 5).toFixed(2));
    $('inputClipTrimStart').max = String(dur);
    $('inputClipTrimEnd').max = String(dur);
    $('inputClipTrimStart').value = String(Number((clip.trimStart || 0).toFixed(2)));
    $('inputClipTrimEnd').value = String(Number((clip.trimEnd || dur).toFixed(2)));
    if (clip.element) {
      try { clip.element.currentTime = clip.trimStart || 0; } catch {}
      clip.element.play().catch(() => {});
    }
  }

  $('inputClipFocalX').value = String(clip.focalX ?? 50);
  $('clipFocalXVal').textContent = `${clip.focalX ?? 50}%`;
  $('inputClipZoom').value = String(clip.zoom ?? 1);
  $('clipZoomVal').textContent = `${Number(clip.zoom ?? 1).toFixed(2)}×`;

  $('clipTrimModal').classList.remove('hidden');
  cancelAnimationFrame(trimRafId);
  drawTrimPreview();
}

function closeClipTrimmer() {
  cancelAnimationFrame(trimRafId);
  if (editingClip?.kind === 'video' && editingClip.element) {
    editingClip.element.pause();
  }
  editingClip = null;
  $('clipTrimModal').classList.add('hidden');
}

// Re-align ONLY one lyric block with local Whisper AI
async function resyncSingleBlockWithAi(idx, btn) {
  const line = state.lyrics[idx];
  if (!line) return;
  if (!state.audio.filename) {
    showToast('Sube o importa una canción en el Paso 1 primero.');
    return;
  }
  const nextLine = state.lyrics[idx + 1];
  const relStart = Math.max(0, Number(line.time) - 0.5);
  const relEnd = Math.min(
    state.audio.durationSec,
    nextLine ? Number(nextLine.time) + 0.5 : state.audio.durationSec
  );
  const sliceDur = Math.max(2, relEnd - relStart);
  const prevText = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '…';
  }
  try {
    const res = await fetch('/api/lyrics/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioFilename: state.audio.filename,
        startSec: state.audio.startSec + relStart,
        durationSec: sliceDur,
        language: $('selectAiLang')?.value || 'auto',
        modelSize: $('selectAiModel')?.value || 'base',
        vocalBoost: true,
        userLyrics: line.text,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo re-sincronizar el bloque.');
    const allWords = [];
    for (const l of data.lines || []) {
      if (Array.isArray(l.words)) {
        for (const w of l.words) allWords.push(w);
      }
    }
    if (!allWords.length) {
      throw new Error('No se detectaron palabras claras en ese bloque.');
    }
    const shifted = allWords.map((w) => ({
      ...w,
      time: Number((relStart + Number(w.time || 0)).toFixed(2)),
      ...(Number.isFinite(Number(w.end)) ? { end: Number((relStart + Number(w.end)).toFixed(2)) } : {}),
    }));
    state.lyrics[idx] = {
      time: shifted[0].time,
      text: shifted.map((w) => w.word).join(' '),
      words: shifted,
    };
    renderLyricsEditor();
    scheduleAutoSave();
    showToast(`✨ Bloque #${idx + 1} re-sincronizado con IA`);
  } catch (err) {
    showToast(err.message || 'Error al re-sincronizar el bloque.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevText || '✨ IA';
    }
  }
}

// Auto-save lightweight project state to localStorage
const AUTOSAVE_KEY = 'viryl_autosave_v1';
let _autoSaveTimer = null;
function scheduleAutoSave() {
  clearTimeout(_autoSaveTimer);
  _autoSaveTimer = setTimeout(() => {
    try {
      const payload = {
        savedAt: Date.now(),
        audioSettings: {
          durationSec: state.audio.durationSec,
          bpm: state.audio.bpm,
          beatStep: state.audio.beatStep,
          beatOffset: state.audio.beatOffset,
          cutPattern: state.audio.cutPattern,
          manualCuts: state.audio.manualCuts,
        },
        lyrics: state.lyrics,
        variations: state.variations.map((v) => ({ ...v })),
        activeVariationIndex: state.activeVariationIndex,
      };
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(payload));
    } catch {
      // ignore quota errors
    }
  }, 500);
}

function restoreAutoSave() {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (Array.isArray(data.lyrics) && data.lyrics.length > 0) {
      state.lyrics = data.lyrics;
    }
    if (Array.isArray(data.variations) && data.variations.length > 0) {
      state.variations = data.variations;
      state.activeVariationIndex = Math.max(
        0,
        Math.min(state.variations.length - 1, Number(data.activeVariationIndex) || 0)
      );
    }
    if (data.audioSettings) {
      Object.assign(state.audio, data.audioSettings);
    }
  } catch {
    // ignore corrupt cache
  }
}

// Check / apply local git updates
async function checkForAppUpdates(interactive = false) {
  const btn = $('btnCheckUpdate');
  if (btn && interactive) {
    btn.disabled = true;
    btn.textContent = '↻ Buscando…';
  }
  try {
    const res = await fetch('/api/update/check');
    const data = await res.json();
    if (data.updateAvailable) {
      if (btn) {
        btn.textContent = `↻ Actualizar (${data.behind})`;
        btn.title = `${data.message}. Haz clic para actualizar.`;
      }
      if (interactive) {
        const ok = confirm(
          `Hay ${data.behind} actualización(es) nueva(s):\n${data.latestSummary || ''}\n\n¿Actualizar ahora con git pull?`
        );
        if (ok) {
          showToast('Actualizando proyecto…');
          const applyRes = await fetch('/api/update/apply', { method: 'POST' });
          const applyData = await applyRes.json();
          if (!applyRes.ok) throw new Error(applyData.error || 'No se pudo actualizar.');
          showToast('¡Actualizado! Reinicia npm start si hubo cambios de servidor.');
          if (btn) btn.textContent = '↻ Actualizar';
        }
      }
    } else {
      if (btn) {
        btn.textContent = '↻ Actualizar';
        btn.title = data.message || 'Sin actualizaciones disponibles';
      }
      if (interactive) showToast(data.message || 'Ya estás en la última versión.');
    }
  } catch (err) {
    if (interactive) showToast(err.message || 'No se pudo buscar actualizaciones.');
    if (btn) btn.textContent = '↻ Actualizar';
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Export Modal Flow (with inline MP4 preview + Cancel button)
let activeExportAbort = null;

function stopExportPreviews() {
  const resultsEl = $('exportResults');
  if (!resultsEl) return;
  resultsEl.querySelectorAll('video').forEach((vid) => {
    try {
      vid.pause();
      vid.currentTime = 0;
      vid.removeAttribute('src');
      vid.load();
    } catch {}
  });
}

function closeExportModal() {
  stopExportPreviews();
  $('exportModal')?.classList.add('hidden');
}

async function runExport(variationsToExport) {
  stopPlayback();
  stopExportPreviews();
  const modal = $('exportModal');
  const bar = $('exportProgressBar');
  const resultsEl = $('exportResults');
  const closeBtn = $('btnCloseExportModal');
  const cancelBtn = $('btnCancelExport');

  activeExportAbort = new AbortController();
  modal.classList.remove('hidden');
  closeBtn.classList.add('hidden');
  cancelBtn?.classList.remove('hidden');
  resultsEl.innerHTML = '';
  bar.style.width = '2%';

  const beatInfo = getBeatInfo();
  const total = variationsToExport.length;

  try {
    for (let i = 0; i < total; i++) {
      if (activeExportAbort.signal.aborted) {
        throw Object.assign(new Error('Exportación cancelada.'), { name: 'AbortError' });
      }
      const v = variationsToExport[i];
      $('exportModalTitle').textContent =
        total > 1 ? `Exportando variación ${i + 1} de ${total} (Aa ${v.label})…` : `Exportando MP4 1080×1920…`;

      const coverImage = v.outro?.coverUrl ? state.coverImagesByUrl.get(v.outro.coverUrl) || null : null;
      const result = await exportVariationToMp4({
        state: {
          audio: state.audio,
          clipsById: state.clipsById,
          lyrics: state.lyrics,
          coverImage,
          beatOverlayImage: state.beatOverlayImage,
        },
        variation: v,
        beatInfo,
        signal: activeExportAbort.signal,
        onProgress: (pct, text) => {
          const globalPct = Math.round(((i + pct / 100) / total) * 100);
          bar.style.width = `${globalPct}%`;
          $('exportModalDesc').textContent = text;
        },
      });

      const row = document.createElement('div');
      row.className = 'export-result-row';

      const head = document.createElement('div');
      head.className = 'export-result-head';
      const mb = (result.size / (1024 * 1024)).toFixed(2);
      const infoSpan = document.createElement('span');
      const durTxt = Number.isFinite(result.duration) ? ` · ${result.duration.toFixed(1)}s` : '';
      infoSpan.textContent = `Aa ${v.label}${durTxt} · ${mb} MB`;
      const dlLink = document.createElement('a');
      dlLink.className = 'btn btn-primary btn-sm';
      dlLink.href = result.downloadUrl;
      dlLink.setAttribute('download', result.filename || '');
      dlLink.textContent = 'Descargar MP4';
      head.appendChild(infoSpan);
      head.appendChild(dlLink);

      const previewVid = document.createElement('video');
      previewVid.className = 'export-result-preview';
      previewVid.src = result.url;
      previewVid.controls = true;
      previewVid.loop = true;
      previewVid.playsInline = true;
      previewVid.preload = 'metadata';

      row.appendChild(head);
      row.appendChild(previewVid);
      resultsEl.appendChild(row);
    }

    $('exportModalTitle').textContent = total > 1 ? `¡${total} videos MP4 listos!` : '¡Video MP4 listo!';
    $('exportModalDesc').textContent = 'Revisa la previsualización abajo o descarga tu MP4 (guardado en data/exports/).';
    bar.style.width = '100%';
  } catch (err) {
    if (err?.name === 'AbortError') {
      $('exportModalTitle').textContent = 'Exportación cancelada';
      $('exportModalDesc').textContent = 'Se han limpiado los frames temporales.';
    } else {
      $('exportModalTitle').textContent = 'Error al exportar';
      $('exportModalDesc').textContent = err.message || 'Ocurrió un fallo durante la exportación.';
    }
  } finally {
    activeExportAbort = null;
    cancelBtn?.classList.add('hidden');
    closeBtn.classList.remove('hidden');
  }
}

function goToStep(stepId) {
  document.querySelectorAll('.step-view').forEach((v) => v.classList.toggle('active', v.id === stepId));
  document.querySelectorAll('#stepperNav .step-pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.step === stepId);
  });
  document.querySelector('.workspace-pane')?.scrollTo({ top: 0, behavior: 'smooth' });
}

// Event Listeners
function bindEvents() {
  // 4-Step Flow Navigation
  document.querySelectorAll('#stepperNav .step-pill').forEach((pill) => {
    pill.addEventListener('click', () => goToStep(pill.dataset.step));
  });
  document.querySelectorAll('[data-goto]').forEach((btn) => {
    btn.addEventListener('click', () => goToStep(btn.dataset.goto));
  });

  // Step 3 Sub-tabs (Vibe vs Letras IA)
  document.querySelectorAll('#styleSubTabs .sub-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.subtab;
      document.querySelectorAll('#styleSubTabs .sub-tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('#step-style .sub-pane').forEach((p) => p.classList.toggle('active', p.id === target));
    });
  });

  // Smart Cut Patterns & Manual Tap-to-Cut
  document.querySelectorAll('#cutPatternGroup .pattern-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.audio.cutPattern = card.dataset.pattern;
      syncCutPatternUi();
      renderBeatTicks();
    });
  });
  $('btnTapCut').addEventListener('click', addManualCutAtPlayhead);
  $('btnUndoCut').addEventListener('click', () => {
    state.audio.manualCuts.pop();
    renderManualCutChips();
    renderBeatTicks();
  });
  $('btnClearCuts').addEventListener('click', () => {
    state.audio.manualCuts = [];
    renderManualCutChips();
    renderBeatTicks();
  });

  // Quick YouTube Audio Import in Step 1
  $('btnYtAudioQuick').addEventListener('click', async () => {
    const url = $('inputYtAudioUrl').value.trim();
    const status = $('ytAudioStatus');
    const btn = $('btnYtAudioQuick');
    status.className = 'yt-status';
    if (!url) {
      status.classList.add('error');
      status.textContent = 'Pega una URL de YouTube primero.';
      return;
    }
    btn.disabled = true;
    status.classList.add('loading');
    let secs = 0;
    status.textContent = 'Descargando audio de YouTube… (0s)';
    const timer = setInterval(() => {
      secs += 1;
      status.textContent = `Descargando audio de YouTube… (${secs}s)`;
    }, 1000);
    try {
      const { item, importSource } = await importFromYouTube({ url, mode: 'audio' });
      clearInterval(timer);
      status.className = 'yt-status';
      await loadTrackFromServerItem(item);
      status.textContent = `✓ Audio listo: ${item.title}${describeImportSource(importSource)}`;
    } catch (err) {
      clearInterval(timer);
      status.className = 'yt-status error';
      status.textContent = `Error: ${err.message}`;
      if (err.code === 'YT_AUTH_REQUIRED') openYoutubeCookiesPanel();
    } finally {
      btn.disabled = false;
    }
  });

  // Dynamic button label when user pastes lyrics to align
  const syncAiBtnLabel = () => {
    const hasCustom = Boolean($('inputUserLyricsAi')?.value.trim());
    $('btnAiLyrics').textContent = hasCustom ? '✨ Sincronizar mi letra' : '✨ Transcribir con IA';
  };
  $('inputUserLyricsAi')?.addEventListener('input', syncAiBtnLabel);
  syncAiBtnLabel();

  // Local AI Auto-Lyrics (faster-whisper word-level transcription OR forced alignment of pasted lyrics)
  $('btnAiLyrics').addEventListener('click', async () => {
    const status = $('aiLyricsStatus');
    const btn = $('btnAiLyrics');
    status.className = 'yt-status';
    if (!state.audio.filename) {
      status.classList.add('error');
      status.textContent = 'Sube o importa primero una canción en el Paso 1.';
      showToast('Sube una canción primero');
      return;
    }
    btn.disabled = true;
    status.classList.add('loading');
    let secs = 0;
    const modelSize = $('selectAiModel').value || 'base';
    const language = $('selectAiLang').value || 'auto';
    const userLyrics = ($('inputUserLyricsAi')?.value || '').trim();
    const sliceLabel = `${formatShortTime(state.audio.startSec)} → ${formatShortTime(state.audio.startSec + state.audio.durationSec)}`;
    const verb = userLyrics ? 'Sincronizando tu letra' : 'Transcribiendo con IA';
    status.textContent = `${verb} (${sliceLabel} · ${modelSize})… (0s)`;
    const timer = setInterval(() => {
      secs += 1;
      status.textContent = `${verb} (${sliceLabel} · ${modelSize})… (${secs}s)`;
    }, 1000);

    try {
      const res = await fetch('/api/lyrics/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioFilename: state.audio.filename,
          startSec: state.audio.startSec,
          durationSec: state.audio.durationSec,
          language,
          modelSize,
          vocalBoost: true,
          userLyrics,
        }),
      });
      const data = await res.json();
      clearInterval(timer);
      if (!res.ok) throw new Error(data.error || 'Error al procesar letras.');
      if (!data.lines || data.lines.length === 0) {
        status.className = 'yt-status error';
        status.textContent = 'No se detectó voz clara en este fragmento. Prueba a pegar tu letra arriba para sincronizarla.';
        return;
      }
      state.lyrics = data.lines;
      renderLyricsEditor();
      status.className = 'yt-status';
      const modeTag = data.mode === 'aligned' ? 'tu letra alineada' : 'transcrito';
      status.textContent = `✓ ${data.wordCount} palabras (${modeTag} · ${secs}s · ${(data.language || language).toUpperCase()})`;
      showToast(`✨ ${data.wordCount} palabras sincronizadas en ${secs}s`);
    } catch (err) {
      clearInterval(timer);
      status.className = 'yt-status error';
      status.textContent = `Error: ${err.message}`;
    } finally {
      btn.disabled = false;
    }
  });

  // Safe-Zone Overlay Toggle
  $('toggleSafeZone').addEventListener('change', (e) => {
    $('safeZoneOverlay').classList.toggle('hidden', !e.target.checked);
  });

  // Audio upload
  $('inputAudio').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const items = await uploadFilesToServer([file]);
      if (items[0]) await loadTrackFromServerItem(items[0]);
    } catch (err) {
      showToast(err.message);
    } finally {
      e.target.value = '';
    }
  });

  // Waveform interactive scrubbing of startSec
  let draggingWave = false;
  const pickWaveStart = (clientX) => {
    if (!state.audio.totalDuration) return;
    const rect = waveformCanvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const maxStart = Math.max(0, state.audio.totalDuration - state.audio.durationSec);
    state.audio.startSec = Math.min(maxStart, ratio * state.audio.totalDuration);
    updateAudioRangeUi();
    if (state.playback.playing) {
      audioEngine.playSegment(state.audio.startSec, state.audio.durationSec, 0);
      state.playback.currentTime = 0;
    }
  };
  waveformCanvas.addEventListener('pointerdown', (e) => {
    draggingWave = true;
    pickWaveStart(e.clientX);
  });
  window.addEventListener('pointermove', (e) => {
    if (draggingWave) pickWaveStart(e.clientX);
  });
  window.addEventListener('pointerup', () => {
    draggingWave = false;
  });

  $('inputStartSec').addEventListener('change', (e) => {
    const maxStart = state.audio.totalDuration
      ? Math.max(0, state.audio.totalDuration - state.audio.durationSec)
      : 600;
    state.audio.startSec = Math.max(0, Math.min(maxStart, Number(e.target.value) || 0));
    updateAudioRangeUi();
  });

  document.querySelectorAll('#durationPresets button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.audio.durationSec = Number(btn.dataset.dur);
      updateAudioRangeUi();
    });
  });

  $('inputDurationSec').addEventListener('change', (e) => {
    state.audio.durationSec = Math.max(3, Math.min(90, Number(e.target.value) || 15));
    updateAudioRangeUi();
  });

  $('inputBpm').addEventListener('change', (e) => {
    state.audio.bpm = Math.max(50, Math.min(220, Number(e.target.value) || 120));
    updateAudioRangeUi();
  });

  $('selectBeatStep').addEventListener('change', (e) => {
    state.audio.beatStep = Number(e.target.value) || 2;
    renderBeatTicks();
  });

  $('btnTapBpm').addEventListener('click', () => {
    const bpm = audioEngine.registerTap();
    if (bpm) {
      state.audio.bpm = bpm;
      updateAudioRangeUi();
    }
  });

  $('inputBeatOffset').addEventListener('input', (e) => {
    state.audio.beatOffset = Number(e.target.value) || 0;
    $('beatOffsetVal').textContent = `${state.audio.beatOffset.toFixed(2)}s`;
    renderBeatTicks();
  });

  // Video mode
  document.querySelectorAll('#videoModeGroup button').forEach((btn) => {
    btn.addEventListener('click', () => {
      getActiveVariation().videoMode = btn.dataset.mode;
      syncUiFromVariation();
      renderClipsGrid();
    });
  });

  // Helper: auto-detect interesting scene-change highlights for a video clip
  const analyzeVideoHighlights = async (clip, silent = false) => {
    if (!clip || clip.kind !== 'video' || !clip.filename) return;
    try {
      const res = await detectClipHighlights(clip.filename, 16);
      if (Array.isArray(res.highlights) && res.highlights.length > 0) {
        clip.highlights = res.highlights;
        renderClipsGrid();
        if (!silent) {
          showToast(`✨ ${res.highlights.length} momentos detectados en "${clip.name}"`);
        }
      }
    } catch {
      // Non-fatal: renderer falls back to evenly spaced offsets
    }
  };

  // Local clips upload
  $('inputClips').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    try {
      showToast(`Subiendo ${files.length} clip(s)…`);
      const items = await uploadFilesToServer(files);
      const v = getActiveVariation();
      // Replace default generative-only selection when user uploads first real clips
      const onlyGenerative = v.clipIds.every((id) => state.clipsById.get(id)?.kind === 'generative');
      if (onlyGenerative) v.clipIds = [];

      const newVideos = [];
      for (const item of items) {
        if (item.kind === 'video' || item.kind === 'image') {
          const clip = await buildClipFromServerItem(item);
          state.clips.unshift(clip);
          v.clipIds.push(clip.id);
          if (clip.kind === 'video') newVideos.push(clip);
        }
      }
      rebuildClipsMap();
      renderClipsGrid();
      renderVariationsStrip();
      showToast(
        newVideos.length > 0
          ? `${items.length} clip(s) añadidos · buscando mejores momentos…`
          : `${items.length} clip(s) añadidos y analizados por color`
      );
      for (const vid of newVideos) {
        analyzeVideoHighlights(vid, false);
      }
    } catch (err) {
      showToast(err.message);
    } finally {
      e.target.value = '';
    }
  });

  // Manual Auto-Highlights scan for active video clips
  $('btnAutoHighlights')?.addEventListener('click', async () => {
    const v = getActiveVariation();
    const videos = v.clipIds
      .map((id) => state.clipsById.get(id))
      .filter((c) => c && c.kind === 'video' && c.filename);
    if (videos.length === 0) {
      showToast('Sube o selecciona al menos un video primero.');
      return;
    }
    const btn = $('btnAutoHighlights');
    btn.disabled = true;
    btn.textContent = 'Analizando…';
    let total = 0;
    try {
      for (const vid of videos) {
        const res = await detectClipHighlights(vid.filename, 16);
        if (Array.isArray(res.highlights) && res.highlights.length > 0) {
          vid.highlights = res.highlights;
          total += res.highlights.length;
        }
      }
      renderClipsGrid();
      showToast(`✨ ${total} momentos interesantes detectados en ${videos.length} video(s)`);
    } catch (err) {
      showToast(`Error analizando momentos: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ Auto-momentos';
    }
  });

  // Shuffle clips
  $('btnShuffleClips').addEventListener('click', () => {
    const v = getActiveVariation();
    v.clipIds = shuffleArray(v.clipIds);
    // Also shuffle highlights order on single-video edits so each shuffle feels fresh
    for (const id of v.clipIds) {
      const c = state.clipsById.get(id);
      if (c && Array.isArray(c.highlights) && c.highlights.length > 1) {
        c.highlights = shuffleArray(c.highlights);
      }
    }
    showToast('Orden de clips y momentos mezclado');
  });

  // YouTube import (video or audio)
  const handleYoutubeImport = async (mode) => {
    const url = $('inputYtUrl').value.trim();
    const startTime = $('inputYtStart').value.trim();
    const endTime = $('inputYtEnd').value.trim();
    const status = $('ytStatus');
    const btnVid = $('btnYtVideo');
    const btnAud = $('btnYtAudio');

    status.className = 'yt-status';
    if (!url) {
      status.classList.add('error');
      status.textContent = 'Pega una URL de YouTube primero.';
      return;
    }

    btnVid.disabled = true;
    btnAud.disabled = true;
    status.classList.add('loading');
    let elapsed = 0;
    const label = mode === 'audio' ? 'Descargando audio de YouTube' : 'Descargando video de YouTube';
    status.textContent = `${label}… (0s)`;
    const timer = setInterval(() => {
      elapsed += 1;
      status.textContent = `${label}… (${elapsed}s)`;
    }, 1000);

    try {
      const { item, importSource } = await importFromYouTube({ url, mode, startTime, endTime });
      const sourceNote = describeImportSource(importSource);
      clearInterval(timer);
      status.className = 'yt-status';
      if (mode === 'audio') {
        await loadTrackFromServerItem(item);
        status.textContent = `✓ Audio importado: ${item.title}${sourceNote}`;
        showToast(`Audio listo: ${item.title}`);
      } else {
        const clip = await buildClipFromServerItem(item);
        state.clips.unshift(clip);
        rebuildClipsMap();
        const v = getActiveVariation();
        const onlyGenerative = v.clipIds.every((id) => state.clipsById.get(id)?.kind === 'generative');
        if (onlyGenerative) v.clipIds = [];
        v.clipIds.push(clip.id);
        renderClipsGrid();
        renderVariationsStrip();
        status.textContent = `✓ Clip importado (${item.duration ? `${item.duration}s` : 'listo'}): ${item.title}${sourceNote} · detectando momentos…`;
        showToast(`Clip añadido: ${item.title}`);
        analyzeVideoHighlights(clip, false).then(() => {
          if (clip.highlights?.length) {
            status.textContent = `✓ Clip listo (${clip.highlights.length} momentos detectados): ${item.title}${sourceNote}`;
          }
        });
      }
    } catch (err) {
      clearInterval(timer);
      status.className = 'yt-status error';
      status.textContent = `Error: ${err.message}`;
      showToast('Error al importar de YouTube');
      if (err.code === 'YT_AUTH_REQUIRED') openYoutubeCookiesPanel();
    } finally {
      btnVid.disabled = false;
      btnAud.disabled = false;
    }
  };
  $('btnYtVideo').addEventListener('click', () => handleYoutubeImport('video'));
  $('btnYtAudio').addEventListener('click', () => handleYoutubeImport('audio'));

  // Color filter
  document.querySelectorAll('#colorFilterBar .color-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.colorFilter = chip.dataset.color;
      document.querySelectorAll('#colorFilterBar .color-chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      renderClipsGrid();
    });
  });

  // Moodboards
  $('btnSaveMoodboard').addEventListener('click', () => {
    const v = getActiveVariation();
    if (!v.clipIds.length) return;
    const name = prompt('Nombre del moodboard:', `Tablero ${state.moodboards.length + 1}`);
    if (!name || !name.trim()) return;
    state.moodboards.push({
      id: `mb_${Date.now()}`,
      name: name.trim(),
      clipIds: [...v.clipIds],
    });
    saveMoodboards(state.moodboards);
    renderMoodboards();
    showToast(`Moodboard "${name.trim()}" guardado`);
  });

  // Transport
  $('btnPlayPause').addEventListener('click', togglePlayback);
  $('scrubBar').addEventListener('input', (e) => {
    state.playback.currentTime = Number(e.target.value) || 0;
    if (state.playback.playing && audioEngine.buffer) {
      audioEngine.playSegment(state.audio.startSec, state.audio.durationSec, state.playback.currentTime);
    }
  });
  $('btnMute').addEventListener('click', () => {
    audioEngine.setMuted(!audioEngine.muted);
    $('btnMute').textContent = audioEngine.muted ? '🔇' : '🔊';
  });

  // Variations actions
  $('btnAddVariation').addEventListener('click', () => {
    const nextNum = state.variations.length + 1;
    const copy = cloneVariation(getActiveVariation(), nextNum);
    state.variations.push(copy);
    state.activeVariationIndex = state.variations.length - 1;
    syncUiFromVariation();
    renderClipsGrid();
    renderVariationsStrip();
    showToast(`Variación ${copy.label} creada`);
  });

  $('btnGenerate3').addEventListener('click', () => {
    const batch = generateSmartVariations(getActiveVariation(), state.variations.length + 1, 3);
    state.variations.push(...batch);
    state.activeVariationIndex = state.variations.length - 3;
    syncUiFromVariation();
    renderClipsGrid();
    renderVariationsStrip();
    showToast('3 variaciones nuevas generadas');
  });

  // Text Mode & Hook
  document.querySelectorAll('#textModeGroup button').forEach((btn) => {
    btn.addEventListener('click', () => {
      getActiveVariation().textMode = btn.dataset.textmode;
      syncUiFromVariation();
    });
  });

  $('inputHookText').addEventListener('input', (e) => {
    getActiveVariation().hookText = e.target.value;
    renderVariationsStrip();
  });

  $('inputHookDuration').addEventListener('input', (e) => {
    const val = Number(e.target.value) || 3.5;
    getActiveVariation().hookDuration = val;
    $('hookDurVal').textContent = `${val.toFixed(1)}s`;
  });

  document.querySelectorAll('#hookPosGroup button').forEach((btn) => {
    btn.addEventListener('click', () => {
      getActiveVariation().hookPos = btn.dataset.hookpos;
      syncUiFromVariation();
    });
  });

  document.querySelectorAll('#hookStyleGroup button').forEach((btn) => {
    btn.addEventListener('click', () => {
      getActiveVariation().hookStyle = btn.dataset.hookstyle;
      syncUiFromVariation();
    });
  });

  $('btnAddLyricLine').addEventListener('click', () => {
    const lastT = state.lyrics.length ? state.lyrics[state.lyrics.length - 1].time + 2.0 : 0.5;
    state.lyrics.push({ time: Number(Math.min(state.audio.durationSec - 0.3, lastT).toFixed(2)), text: 'nueva frase' });
    renderLyricsEditor();
  });

  $('btnSplitLongLyrics')?.addEventListener('click', () => {
    if (!state.lyrics.length) return;
    state.lyrics = splitLongLyricLines(state.lyrics, 3, state.audio.durationSec);
    renderLyricsEditor();
    showToast(`✂ Frases divididas en ${state.lyrics.length} bloques cortos`);
  });

  document.querySelectorAll('#lyricDisplayModeGroup button').forEach((btn) => {
    btn.addEventListener('click', () => {
      getActiveVariation().lyricDisplayMode = btn.dataset.ldmode;
      syncUiFromVariation();
      scheduleAutoSave();
    });
  });

  $('selectLyricEntrance')?.addEventListener('change', (e) => {
    pushUndoSnapshot();
    getActiveVariation().lyricEntrance = e.target.value;
    scheduleAutoSave();
  });
  $('selectClipTransition')?.addEventListener('change', (e) => {
    pushUndoSnapshot();
    getActiveVariation().clipTransition = e.target.value;
    scheduleAutoSave();
  });
  $('inputHighlightColor')?.addEventListener('input', (e) => {
    getActiveVariation().lyricHighlightColor = e.target.value;
    scheduleAutoSave();
  });
  $('btnClearHighlightColor')?.addEventListener('click', () => {
    pushUndoSnapshot();
    getActiveVariation().lyricHighlightColor = '';
    scheduleAutoSave();
    showToast('Color de palabra activa desactivado');
  });
  $('inputAudioFadeIn')?.addEventListener('input', (e) => {
    const val = Math.max(0, Number(e.target.value) || 0);
    getActiveVariation().audioFadeIn = val;
    if ($('audioFadeInVal')) $('audioFadeInVal').textContent = `${val.toFixed(1)}s`;
    scheduleAutoSave();
  });
  $('inputAudioFadeOut')?.addEventListener('input', (e) => {
    const val = Math.max(0, Number(e.target.value) || 0);
    getActiveVariation().audioFadeOut = val;
    if ($('audioFadeOutVal')) $('audioFadeOutVal').textContent = `${val.toFixed(1)}s`;
    scheduleAutoSave();
  });
  $('btnExportSrt')?.addEventListener('click', () => {
    if (!state.lyrics.length) {
      showToast('No hay letras para exportar.');
      return;
    }
    const content = serializeLyricsToSrt(state.lyrics, state.audio.durationSec);
    downloadTextFile(`${(state.audio.name || 'viryl_letras').replace(/\.[^.]+$/, '')}.srt`, content, 'text/plain;charset=utf-8');
    showToast('Subtítulos .SRT descargados');
  });
  $('btnExportLrc')?.addEventListener('click', () => {
    if (!state.lyrics.length) {
      showToast('No hay letras para exportar.');
      return;
    }
    const content = serializeLyricsToLrc(state.lyrics);
    downloadTextFile(`${(state.audio.name || 'viryl_letras').replace(/\.[^.]+$/, '')}.lrc`, content, 'text/plain;charset=utf-8');
    showToast('Letra .LRC descargada');
  });

  $('btnClearPreset')?.addEventListener('click', () => {
    getActiveVariation().activePreset = null;
    syncUiFromVariation();
    showToast('Sin preset activo (edición libre)');
  });

  $('btnApplyRawLyrics').addEventListener('click', () => {
    state.lyrics = parseLyricsText($('inputLyricsRaw').value, state.audio.durationSec);
    renderLyricsEditor();
    showToast(`Letras actualizadas (${state.lyrics.length} líneas)`);
  });

  // Lyrics editing, .lrc / WhisperX .json / .srt import, auto-distribute, tap-to-sync
  $('inputLyricsRaw').addEventListener('change', (e) => {
    state.lyrics = parseLyricsText(e.target.value, state.audio.durationSec);
    const badge = $('wordLevelBadge');
    if (badge) {
      badge.textContent = hasWordLevelTimings(state.lyrics) ? 'Palabra a palabra ✓' : 'Líneas (auto-palabras)';
    }
    renderTimedLinesList();
  });

  $('inputLrc').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    state.lyrics = parseImportedLyricsFile(text, file.name, state.audio.durationSec, state.audio.startSec);
    renderLyricsEditor();
    const wordSynced = hasWordLevelTimings(state.lyrics);
    showToast(
      wordSynced
        ? `Letras palabra a palabra importadas (${state.lyrics.length} líneas)`
        : `Letras importadas (${state.lyrics.length} líneas)`
    );
    e.target.value = '';
  });

  $('btnAutoDistribute').addEventListener('click', () => {
    const v = getActiveVariation();
    const outroReserve = v.outro?.enabled ? v.outro.duration || 2.5 : 0;
    const raw = $('inputLyricsRaw').value;
    const lines = parseLyricsText(raw, state.audio.durationSec);
    state.lyrics = distributeLyricTimes(lines, state.audio.durationSec, outroReserve);
    renderLyricsEditor();
    showToast('Tiempos repartidos automáticamente');
  });

  $('btnToggleTapSync').addEventListener('click', () => {
    if (state.tapSync.active) stopTapSync();
    else startTapSync();
  });
  $('btnTapStamp').addEventListener('click', stampTapSyncLine);
  $('btnStopTapSync').addEventListener('click', stopTapSync);

  // Color swatches & style controls
  document.querySelectorAll('#colorSwatches .swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      getActiveVariation().textColor = sw.dataset.hex;
      syncUiFromVariation();
    });
  });
  $('inputCustomColor').addEventListener('input', (e) => {
    getActiveVariation().textColor = e.target.value;
    syncUiFromVariation();
  });
  $('toggleInvert').addEventListener('change', (e) => {
    getActiveVariation().invert = e.target.checked;
  });
  $('inputTextScale').addEventListener('input', (e) => {
    const val = Number(e.target.value) || 100;
    getActiveVariation().textScale = val;
    $('textScaleVal').textContent = `${val}%`;
  });
  $('inputHookScale').addEventListener('input', (e) => {
    const val = Number(e.target.value) || 100;
    getActiveVariation().hookScale = val;
    $('hookScaleVal').textContent = `${val}%`;
  });
  $('selectBeatFx').addEventListener('change', (e) => {
    getActiveVariation().beatFx = e.target.value;
  });
  $('selectColorLook').addEventListener('change', (e) => {
    getActiveVariation().colorLook = e.target.value;
  });
  $('toggleCinematic').addEventListener('change', (e) => {
    getActiveVariation().cinematicBars = e.target.checked;
  });
  $('toggleFilmGrain').addEventListener('change', (e) => {
    getActiveVariation().filmGrain = e.target.checked;
  });

  // Beat-Reactive FX & Visual Overlays
  $('selectReactiveFx')?.addEventListener('change', (e) => {
    getActiveVariation().reactiveFx = e.target.value;
    syncBassPumpUi();
  });
  $('inputReactiveIntensity')?.addEventListener('input', (e) => {
    const val = Number(e.target.value) || 0;
    getActiveVariation().reactiveIntensity = val;
    $('reactiveIntensityVal').textContent = `${val}%`;
    scheduleAutoSave();
  });
  $('inputBassPumpStrength')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    const safeVal = Number.isFinite(val) ? val : 100;
    getActiveVariation().bassPumpStrength = safeVal;
    $('bassPumpStrengthVal').textContent = `${safeVal}%`;
    scheduleAutoSave();
  });
  $('inputBassPumpDecay')?.addEventListener('input', (e) => {
    const val = Number(e.target.value) || 0.42;
    getActiveVariation().bassPumpDecay = val;
    $('bassPumpDecayVal').textContent = `${val.toFixed(2)}s`;
    scheduleAutoSave();
  });
  document.querySelectorAll('#bassPumpModeGroup button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = getActiveVariation();
      v.bassPumpMode = btn.dataset.bpmode || 'auto';
      if (!Array.isArray(v.bassPumpMarks)) v.bassPumpMarks = [];
      syncBassPumpUi();
    });
  });
  $('btnMarkBassPump')?.addEventListener('click', addBassPumpMarkAtPlayhead);
  $('btnUndoBassPump')?.addEventListener('click', () => {
    const v = getActiveVariation();
    if (Array.isArray(v.bassPumpMarks) && v.bassPumpMarks.length) v.bassPumpMarks.pop();
    syncBassPumpUi();
  });
  $('btnClearBassPump')?.addEventListener('click', () => {
    getActiveVariation().bassPumpMarks = [];
    syncBassPumpUi();
  });
  document.querySelectorAll('#beatOverlayGroup button').forEach((btn) => {
    btn.addEventListener('click', () => {
      getActiveVariation().beatOverlay = btn.dataset.overlay;
      syncUiFromVariation();
    });
  });
  document.querySelectorAll('#beatOverlayPosGroup button').forEach((btn) => {
    btn.addEventListener('click', () => {
      getActiveVariation().beatOverlayPos = btn.dataset.opos;
      syncUiFromVariation();
    });
  });
  $('inputBeatOverlayScale')?.addEventListener('input', (e) => {
    const val = Number(e.target.value) || 100;
    getActiveVariation().beatOverlayScale = val;
    $('beatOverlayScaleVal').textContent = `${val}%`;
  });
  $('inputBeatOverlayImg')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (state.overlayObjectUrl) {
        URL.revokeObjectURL(state.overlayObjectUrl);
        state.overlayObjectUrl = null;
      }
      const url = URL.createObjectURL(file);
      state.overlayObjectUrl = url;
      const img = await loadImageElement(url);
      state.beatOverlayImage = img;
      state.beatOverlayImageName = file.name;
      if ($('beatOverlayImgLabel')) $('beatOverlayImgLabel').textContent = file.name;
      const v = getActiveVariation();
      if (v.beatOverlay === 'none' || v.beatOverlay === 'bars' || v.beatOverlay === 'halo') {
        v.beatOverlay = 'sticker';
        syncUiFromVariation();
      }
      showToast(`Imagen reactiva cargada: ${file.name}`);
    } catch {
      showToast('No se pudo cargar la imagen.');
    } finally {
      e.target.value = '';
    }
  });

  // Cover Art Outro
  $('toggleOutro').addEventListener('change', (e) => {
    getActiveVariation().outro.enabled = e.target.checked;
    syncUiFromVariation();
  });
  $('inputSongTitle').addEventListener('input', (e) => {
    getActiveVariation().outro.songTitle = e.target.value;
  });
  $('inputArtistName').addEventListener('input', (e) => {
    getActiveVariation().outro.artistName = e.target.value;
  });
  $('inputOutroDuration').addEventListener('input', (e) => {
    const val = Number(e.target.value) || 2.5;
    getActiveVariation().outro.duration = val;
    $('outroDurVal').textContent = `${val.toFixed(1)}s`;
  });
  $('inputCover').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const items = await uploadFilesToServer([file]);
      if (items[0]) {
        const img = await loadImageElement(items[0].url);
        state.coverImagesByUrl.set(items[0].url, img);
        const v = getActiveVariation();
        v.outro.coverUrl = items[0].url;
        v.outro.coverName = items[0].originalName;
        v.outro.enabled = true;
        syncUiFromVariation();
        showToast('Portada cargada');
      }
    } catch (err) {
      showToast(err.message);
    } finally {
      e.target.value = '';
    }
  });

  // Save / Load Project JSON
  $('btnSaveProject').addEventListener('click', () => {
    const payload = {
      version: 1,
      audio: state.audio,
      lyrics: state.lyrics,
      variations: state.variations,
      activeVariationIndex: state.activeVariationIndex,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = `viryl_project_${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    showToast('Proyecto guardado');
  });

  $('btnLoadProject').addEventListener('click', () => $('inputLoadProject').click());
  $('inputLoadProject').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.lyrics) state.lyrics = parsed.lyrics;
      if (parsed.variations?.length) {
        state.variations = parsed.variations;
        state.activeVariationIndex = parsed.activeVariationIndex || 0;
      }
      if (parsed.audio) {
        Object.assign(state.audio, parsed.audio);
        if (parsed.audio.url) {
          await loadTrackFromServerItem({
            filename: parsed.audio.filename,
            url: parsed.audio.url,
            originalName: parsed.audio.name,
          });
        }
      }
      syncUiFromVariation();
      renderLyricsEditor();
      renderClipsGrid();
      renderVariationsStrip();
      updateAudioRangeUi();
      showToast('Proyecto cargado');
    } catch {
      showToast('No se pudo leer el archivo de proyecto.');
    } finally {
      e.target.value = '';
    }
  });

  // Exports & Cleanup & Updates
  $('btnExportCurrent').addEventListener('click', () => runExport([getActiveVariation()]));
  $('btnExportCurrentMain')?.addEventListener('click', () => runExport([getActiveVariation()]));
  $('btnExportBatch').addEventListener('click', () => runExport(state.variations));
  $('btnCancelExport')?.addEventListener('click', () => {
    if (activeExportAbort) activeExportAbort.abort();
  });
  $('btnCloseExportModal').addEventListener('click', closeExportModal);
  $('exportModal')?.addEventListener('click', (e) => {
    if (e.target === $('exportModal') && !activeExportAbort) {
      closeExportModal();
    }
  });
  $('btnCheckUpdate')?.addEventListener('click', () => checkForAppUpdates(true));
  $('btnCleanupTemp')?.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/media/cleanup', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error limpiando temporales.');
      const mb = ((data.freedBytes || 0) / (1024 * 1024)).toFixed(2);
      showToast(
        data.removed > 0
          ? `🧹 ${data.removed} temporal(es) borrado(s) (${mb} MB liberados)`
          : '🧹 Todo limpio: no había archivos temporales'
      );
    } catch (err) {
      showToast(err.message);
    }
  });

  // Clip Trimmer Modal events
  $('btnCloseTrimModal').addEventListener('click', closeClipTrimmer);
  $('inputClipFocalX').addEventListener('input', (e) => {
    $('clipFocalXVal').textContent = `${e.target.value}%`;
  });
  $('inputClipZoom').addEventListener('input', (e) => {
    $('clipZoomVal').textContent = `${Number(e.target.value).toFixed(2)}×`;
  });
  $('inputClipTrimStart').addEventListener('change', (e) => {
    if (editingClip?.kind === 'video' && editingClip.element) {
      try { editingClip.element.currentTime = Math.max(0, Number(e.target.value) || 0); } catch {}
    }
  });
  $('btnSaveClipTrim').addEventListener('click', () => {
    if (!editingClip) return;
    if (editingClip.kind === 'video') {
      const dur = editingClip.duration || 5;
      const s = Math.max(0, Math.min(dur - 0.2, Number($('inputClipTrimStart').value) || 0));
      const end = Math.max(s + 0.2, Math.min(dur, Number($('inputClipTrimEnd').value) || dur));
      editingClip.trimStart = Number(s.toFixed(2));
      editingClip.trimEnd = Number(end.toFixed(2));
    }
    editingClip.focalX = Number($('inputClipFocalX').value) || 50;
    editingClip.zoom = Number($('inputClipZoom').value) || 1;
    closeClipTrimmer();
    showToast('Recorte y encuadre 9:16 guardados');
  });
  $('btnApplyFfmpegTrim').addEventListener('click', async () => {
    if (!editingClip || !editingClip.filename) return;
    const startSec = Number($('inputClipTrimStart').value) || 0;
    const endSec = Number($('inputClipTrimEnd').value) || editingClip.duration || 5;
    const oldId = editingClip.id;
    const focalX = Number($('inputClipFocalX').value) || 50;
    const zoom = Number($('inputClipZoom').value) || 1;
    try {
      showToast('Recortando archivo con ffmpeg…');
      const item = await trimClipOnServer({ filename: editingClip.filename, startSec, endSec });
      const newClip = await buildClipFromServerItem(item);
      newClip.focalX = focalX;
      newClip.zoom = zoom;
      const idx = state.clips.findIndex((c) => c.id === oldId);
      if (idx !== -1) state.clips[idx] = newClip;
      else state.clips.unshift(newClip);
      state.variations.forEach((vr) => {
        vr.clipIds = vr.clipIds.map((id) => (id === oldId ? newClip.id : id));
      });
      rebuildClipsMap();
      renderClipsGrid();
      closeClipTrimmer();
      showToast(`Clip recortado físicamente (${newClip.duration}s)`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (state.tapSync.active) {
        stampTapSyncLine();
      } else {
        togglePlayback();
      }
    } else if (e.code === 'KeyC') {
      e.preventDefault();
      addManualCutAtPlayhead();
    } else if (e.code === 'KeyB') {
      e.preventDefault();
      addBassPumpMarkAtPlayhead();
    }
  });
}

// Helper: download text file (.srt / .lrc)
function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Undo / Redo History (lyrics + cuts + active variation settings)
const _undoStack = [];
const _redoStack = [];
const MAX_UNDO = 30;

function captureUndoSnapshot() {
  return JSON.stringify({
    lyrics: state.lyrics,
    manualCuts: state.audio.manualCuts,
    variation: getActiveVariation(),
  });
}

function updateUndoButtons() {
  if ($('btnUndo')) $('btnUndo').disabled = _undoStack.length === 0;
  if ($('btnRedo')) $('btnRedo').disabled = _redoStack.length === 0;
}

function pushUndoSnapshot() {
  const snap = captureUndoSnapshot();
  if (_undoStack.length > 0 && _undoStack[_undoStack.length - 1] === snap) return;
  _undoStack.push(snap);
  if (_undoStack.length > MAX_UNDO) _undoStack.shift();
  _redoStack.length = 0;
  updateUndoButtons();
}

function applyUndoSnapshot(raw) {
  try {
    const snap = JSON.parse(raw);
    if (Array.isArray(snap.lyrics)) state.lyrics = snap.lyrics;
    if (Array.isArray(snap.manualCuts)) state.audio.manualCuts = snap.manualCuts;
    if (snap.variation && state.variations[state.activeVariationIndex]) {
      state.variations[state.activeVariationIndex] = { ...snap.variation };
    }
    invalidateBeatCache();
    syncUiFromVariation();
    renderLyricsEditor();
    renderManualCutChips();
    renderBeatTicks();
    scheduleAutoSave();
  } catch {}
}

function undoLastChange() {
  if (!_undoStack.length) return;
  _redoStack.push(captureUndoSnapshot());
  applyUndoSnapshot(_undoStack.pop());
  updateUndoButtons();
  showToast('↩ Cambio deshecho');
}

function redoLastChange() {
  if (!_redoStack.length) return;
  _undoStack.push(captureUndoSnapshot());
  applyUndoSnapshot(_redoStack.pop());
  updateUndoButtons();
  showToast('↪ Cambio rehecho');
}

// Drop Finder: suggest 3 high-energy candidate segments from loaded waveform
function runDropFinder() {
  const listEl = $('dropCandidatesList');
  if (!listEl) return;
  listEl.innerHTML = '';
  const peaks = audioEngine.peaks;
  const total = audioEngine.duration || 0;
  const winDur = Math.max(5, Number(state.audio.durationSec) || 15);
  if (!peaks || !peaks.length || total <= winDur + 1) {
    showToast('Carga una canción más larga que la duración elegida para buscar trozos.');
    return;
  }

  const samplesPerSec = peaks.length / total;
  const winSamples = Math.max(1, Math.round(winDur * samplesPerSec));
  const stepSamples = Math.max(1, Math.round(1.5 * samplesPerSec));
  const scored = [];
  for (let i = 0; i <= peaks.length - winSamples; i += stepSamples) {
    let sum = 0;
    let peakMax = 0;
    for (let j = i; j < i + winSamples; j++) {
      sum += peaks[j];
      if (peaks[j] > peakMax) peakMax = peaks[j];
    }
    const avg = sum / winSamples;
    const score = avg * 0.72 + peakMax * 0.28;
    scored.push({ startSec: Math.round((i / samplesPerSec) * 2) / 2, score });
  }
  scored.sort((a, b) => b.score - a.score);

  const chosen = [];
  for (const cand of scored) {
    if (chosen.every((c) => Math.abs(c.startSec - cand.startSec) >= Math.max(8, winDur * 0.6))) {
      chosen.push(cand);
    }
    if (chosen.length >= 3) break;
  }

  const labels = ['🔥 Drop pico', '⚡ Estribillo', '🎬 Alternativa'];
  chosen.forEach((c, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-ghost btn-sm';
    btn.textContent = `${labels[idx] || 'Trozo'} (${formatShortTime(c.startSec)})`;
    btn.addEventListener('click', () => {
      state.audio.startSec = Math.max(0, Math.min(total - winDur, c.startSec));
      if ($('inputStartSec')) $('inputStartSec').value = String(state.audio.startSec);
      updateAudioRangeUi();
      showToast(`Segmento movido a ${formatShortTime(state.audio.startSec)}`);
    });
    listEl.appendChild(btn);
  });
}

// Recent Uploads Library (reuse or delete files in data/uploads/)
async function loadRecentLibrary() {
  const listEl = $('recentLibraryList');
  if (!listEl) return;
  listEl.textContent = 'Cargando…';
  try {
    const res = await fetch('/api/media/list');
    const data = await res.json();
    const items = Array.isArray(data.items) ? data.items : [];
    listEl.innerHTML = '';
    if (!items.length) {
      const empty = document.createElement('span');
      empty.className = 'hint-text';
      empty.textContent = 'No hay archivos guardados aún.';
      listEl.appendChild(empty);
      return;
    }
    for (const item of items.slice(0, 30)) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;font-size:12px;';
      const mb = ((item.size || 0) / (1024 * 1024)).toFixed(1);
      const nameSpan = document.createElement('span');
      nameSpan.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;';
      const icon = item.kind === 'audio' ? '🎵' : item.kind === 'video' ? '🎬' : '🖼';
      nameSpan.textContent = `${icon} ${item.originalName} (${mb} MB)`;
      nameSpan.title = item.originalName;

      const actions = document.createElement('span');
      actions.style.cssText = 'display:flex;gap:4px;flex-shrink:0;';

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'btn btn-secondary btn-sm';
      useBtn.textContent = 'Usar';
      useBtn.addEventListener('click', async () => {
        try {
          if (item.kind === 'audio') {
            await loadTrackFromServerItem(item);
            showToast(`Canción cargada: ${item.originalName}`);
          } else {
            const clip = await buildClipFromServerItem(item);
            if (!state.clips.some((c) => c.id === clip.id)) state.clips.unshift(clip);
            rebuildClipsMap();
            const v = getActiveVariation();
            if (!v.clipIds.includes(clip.id)) v.clipIds.push(clip.id);
            renderClipsGrid();
            renderVariationsStrip();
            showToast(`Clip añadido: ${item.originalName}`);
          }
        } catch (err) {
          showToast(err.message || 'No se pudo cargar el archivo.');
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-ghost btn-sm';
      delBtn.textContent = '×';
      delBtn.title = 'Borrar de data/uploads/';
      delBtn.addEventListener('click', async () => {
        if (!confirm(`¿Borrar "${item.originalName}" del disco?`)) return;
        await fetch(`/api/media/${encodeURIComponent(item.filename)}`, { method: 'DELETE' });
        loadRecentLibrary();
        showToast('Archivo eliminado');
      });

      actions.appendChild(useBtn);
      actions.appendChild(delBtn);
      row.appendChild(nameSpan);
      row.appendChild(actions);
      listEl.appendChild(row);
    }
  } catch {
    listEl.textContent = 'Error cargando biblioteca.';
  }
}

// Saved User Presets / Templates (reusable across songs)
const USER_PRESETS_KEY = 'viryl_user_presets_v1';
function loadUserPresets() {
  try {
    const raw = localStorage.getItem(USER_PRESETS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveUserPresets(list) {
  try {
    localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(list));
  } catch {}
}

function renderUserPresets() {
  const listEl = $('userPresetsList');
  if (!listEl) return;
  const presets = loadUserPresets();
  listEl.innerHTML = '';
  if (!presets.length) {
    const empty = document.createElement('span');
    empty.className = 'hint-text';
    empty.style.margin = '0';
    empty.textContent = 'Guarda tu estilo, FX, latido, animaciones y fade para reutilizarlos en cualquier canción.';
    listEl.appendChild(empty);
    return;
  }
  presets.forEach((p, idx) => {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:inline-flex;align-items:center;border:1px solid var(--border);border-radius:8px;overflow:hidden;';

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-ghost btn-sm';
    applyBtn.textContent = p.name;
    applyBtn.addEventListener('click', () => {
      pushUndoSnapshot();
      const v = getActiveVariation();
      Object.assign(v, p.config);
      syncUiFromVariation();
      scheduleAutoSave();
      showToast(`Plantilla aplicada: ${p.name}`);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost btn-sm';
    delBtn.textContent = '×';
    delBtn.title = 'Eliminar plantilla';
    delBtn.addEventListener('click', () => {
      const next = loadUserPresets().filter((_, i) => i !== idx);
      saveUserPresets(next);
      renderUserPresets();
    });

    wrap.appendChild(applyBtn);
    wrap.appendChild(delBtn);
    listEl.appendChild(wrap);
  });
}

// Auto-focus action center for anime fights / horizontal clips
async function runSmartFocusForActiveTrim() {
  if (!editingClip || editingClip.kind !== 'video' || !editingClip.filename) {
    showToast('El auto-encuadre funciona con videos subidos/importados.');
    return;
  }
  const btn = $('btnSmartFocusClip');
  const prev = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Analizando…';
  }
  try {
    const res = await fetch('/api/media/smart-focus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: editingClip.filename,
        startSec: Number($('inputClipTrimStart')?.value) || 0,
        endSec: Number($('inputClipTrimEnd')?.value) || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo detectar el encuadre.');
    const fx = Number(data.focalX) || 50;
    if ($('inputClipFocalX')) $('inputClipFocalX').value = String(fx);
    if ($('clipFocalXVal')) $('clipFocalXVal').textContent = `${fx}%`;
    editingClip.focalX = fx;
    showToast(`🎯 ${data.message}`);
  } catch (err) {
    showToast(err.message || 'Error en auto-encuadre.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prev || '🎯 Auto-encuadre';
    }
  }
}

// Init
restoreAutoSave();
initGenreGrid();
initStylesGrid();
syncCutPatternUi();
syncUiFromVariation();
renderLyricsEditor();
renderClipsGrid();
renderMoodboards();
renderVariationsStrip();
renderUserPresets();
updateAudioRangeUi();
bindEvents();
$('btnUndo')?.addEventListener('click', undoLastChange);
$('btnRedo')?.addEventListener('click', redoLastChange);
$('btnDropFinder')?.addEventListener('click', runDropFinder);
$('btnRefreshLibrary')?.addEventListener('click', loadRecentLibrary);
$('recentLibraryDrawer')?.addEventListener('toggle', (e) => {
  if (e.target.open) loadRecentLibrary();
});
$('btnSmartFocusClip')?.addEventListener('click', runSmartFocusForActiveTrim);
$('btnSaveUserPreset')?.addEventListener('click', () => {
  const name = prompt('Nombre para guardar esta configuración:', 'Mi estilo viral');
  if (!name || !name.trim()) return;
  const v = getActiveVariation();
  const config = {
    textStyle: v.textStyle,
    textColor: v.textColor,
    invert: v.invert,
    textScale: v.textScale,
    lyricDisplayMode: v.lyricDisplayMode,
    lyricEntrance: v.lyricEntrance,
    lyricHighlightColor: v.lyricHighlightColor,
    beatFx: v.beatFx,
    clipTransition: v.clipTransition,
    reactiveFx: v.reactiveFx,
    reactiveIntensity: v.reactiveIntensity,
    bassPumpMode: v.bassPumpMode,
    bassPumpStrength: v.bassPumpStrength,
    bassPumpDecay: v.bassPumpDecay,
    beatOverlay: v.beatOverlay,
    beatOverlayPos: v.beatOverlayPos,
    beatOverlayScale: v.beatOverlayScale,
    colorLook: v.colorLook,
    cinematicBars: v.cinematicBars,
    filmGrain: v.filmGrain,
    hookStyle: v.hookStyle,
    hookPos: v.hookPos,
    hookScale: v.hookScale,
    audioFadeIn: v.audioFadeIn,
    audioFadeOut: v.audioFadeOut,
  };
  const list = loadUserPresets();
  list.push({ name: name.trim(), config });
  saveUserPresets(list);
  renderUserPresets();
  showToast(`💾 Plantilla "${name.trim()}" guardada`);
});

// Quick filter pills inside Step 3 (#sub-vibe) for instant Apple-clean navigation
document.querySelectorAll('#vibeFilterPills .quick-filter-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    const target = pill.dataset.vfilter || 'all';
    document.querySelectorAll('#vibeFilterPills .quick-filter-pill').forEach((p) => {
      p.classList.toggle('active', p === pill);
    });
    document.querySelectorAll('#sub-vibe > section.card[data-vgroup]').forEach((card) => {
      card.classList.toggle('hidden', target !== 'all' && card.dataset.vgroup !== target);
    });
  });
});

window.addEventListener('keydown', (e) => {
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redoLastChange();
    else undoLastChange();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redoLastChange();
  }
});
initYoutubeCookies();
checkServerHealth();
checkForAppUpdates(false);
// Periodic light autosave on changes
window.addEventListener('beforeunload', () => {
  try {
    localStorage.setItem(
      AUTOSAVE_KEY,
      JSON.stringify({
        savedAt: Date.now(),
        audioSettings: {
          durationSec: state.audio.durationSec,
          bpm: state.audio.bpm,
          beatStep: state.audio.beatStep,
          beatOffset: state.audio.beatOffset,
          cutPattern: state.audio.cutPattern,
          manualCuts: state.audio.manualCuts,
        },
        lyrics: state.lyrics,
        variations: state.variations.map((v) => ({ ...v })),
        activeVariationIndex: state.activeVariationIndex,
      })
    );
  } catch {}
});
requestAnimationFrame(animationLoop);
