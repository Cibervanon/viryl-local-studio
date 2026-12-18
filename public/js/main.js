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
  },
};

function rebuildClipsMap() {
  state.clipsById = new Map(state.clips.map((c) => [c.id, c]));
}
rebuildClipsMap();

function getActiveVariation() {
  return state.variations[state.activeVariationIndex] || state.variations[0];
}

function getBeatInfo() {
  const info = computeSmartCuts({
    duration: state.audio.durationSec,
    bpm: state.audio.bpm,
    beatStep: state.audio.beatStep,
    offset: state.audio.beatOffset,
    cutPattern: state.audio.cutPattern,
    manualCuts: state.audio.manualCuts,
    analysis: audioEngine.segmentAnalysis,
  });
  return {
    ...info,
    getEnergyAt: (t) => audioEngine.getEnergyAt(t),
  };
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
    pill.innerHTML = `<span>${mb.name} (${mb.clipIds.length})</span>`;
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
    top.innerHTML = `<span>Aa ${v.label}</span>`;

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
  container.innerHTML = '';
  if (state.lyrics.length === 0) {
    container.innerHTML = '<p class="hint-text">Sin letras aún. Pulsa <b>✨ Generar letras</b> arriba o añade una línea manual.</p>';
    return;
  }
  state.lyrics.forEach((line, idx) => {
    const row = document.createElement('div');
    row.className = 'lyric-card-row';

    const top = document.createElement('div');
    top.className = 'lyric-card-top';

    const timeInput = document.createElement('input');
    timeInput.type = 'number';
    timeInput.step = '0.1';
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
      state.lyrics[idx].text = textInput.value.trim();
      delete state.lyrics[idx].words;
      ensureLineWordTimings(state.lyrics, state.audio.durationSec);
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
    delBtn.title = 'Eliminar línea';
    delBtn.addEventListener('click', () => {
      state.lyrics.splice(idx, 1);
      renderLyricsEditor();
    });

    top.appendChild(timeInput);
    top.appendChild(textInput);
    top.appendChild(tag);
    top.appendChild(delBtn);
    row.appendChild(top);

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
        pill.innerHTML = `<span>${Number(wObj.time).toFixed(2)}s</span> ${wObj.word}`;
        pill.title = 'Haz clic para marcar esta palabra en el segundo actual del reproductor';
        pill.addEventListener('click', () => {
          ensureLineWordTimings(state.lyrics, state.audio.durationSec);
          const nowT = Number(state.playback.currentTime.toFixed(2));
          state.lyrics[idx].words[wIdx].time = nowT;
          if (wIdx === 0) {
            state.lyrics[idx].time = nowT;
          }
          // Smoothly push subsequent words in the same line if they are earlier than nowT
          for (let k = wIdx + 1; k < state.lyrics[idx].words.length; k++) {
            if (state.lyrics[idx].words[k].time <= state.lyrics[idx].words[k - 1].time) {
              state.lyrics[idx].words[k].time = Number((state.lyrics[idx].words[k - 1].time + 0.25).toFixed(2));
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

  // Sync Lyric Display Mode
  document.querySelectorAll('#lyricDisplayModeGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.ldmode === (v.lyricDisplayMode || 'auto'));
  });

  // Sync Beat-Reactive FX & Visual Overlays
  if ($('selectReactiveFx')) $('selectReactiveFx').value = v.reactiveFx || 'bass-pump';
  const rInt = v.reactiveIntensity ?? 55;
  if ($('inputReactiveIntensity')) $('inputReactiveIntensity').value = String(rInt);
  if ($('reactiveIntensityVal')) $('reactiveIntensityVal').textContent = `${rInt}%`;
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
  $('bassPumpTimingField')?.classList.toggle('hidden', fx !== 'bass-pump');
  document.querySelectorAll('#bassPumpModeGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.bpmode === mode);
  });
  $('bassPumpManualBox')?.classList.toggle('hidden', !(fx === 'bass-pump' && mode === 'manual'));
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

  $('scrubBar').value = String(state.playback.currentTime);
  $('timecode').textContent = `${formatTime(state.playback.currentTime)} / ${formatTime(state.audio.durationSec)}`;

  if (audioEngine.peaks.length > 0) {
    drawWaveform(
      waveformCanvas,
      audioEngine.peaks,
      state.audio.totalDuration,
      state.audio.startSec,
      state.audio.durationSec,
      state.playback.currentTime,
      beatInfo.cuts,
      beatInfo.dropTime
    );
  }

  requestAnimationFrame(animationLoop);
}

// Tap-to-Sync
// Tap-Sync (Word-by-Word interactive stamping!)
function updateTapSyncPreviewLabel() {
  const line = state.lyrics[state.tapSync.lineIndex];
  const word = line?.words?.[state.tapSync.wordIndex];
  if (!line || !word) return;
  $('tapNextLinePreview').textContent = `Línea ${state.tapSync.lineIndex + 1} · Palabra ${state.tapSync.wordIndex + 1}/${line.words.length}: "${word.word}"`;
}

function startTapSync() {
  if (state.lyrics.length === 0) {
    showToast('Escribe o genera letras primero.');
    return;
  }
  ensureLineWordTimings(state.lyrics, state.audio.durationSec);
  state.tapSync.active = true;
  state.tapSync.lineIndex = 0;
  state.tapSync.wordIndex = 0;
  $('tapSyncPanel').classList.remove('hidden');
  updateTapSyncPreviewLabel();
  state.playback.currentTime = 0;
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
  $('tapSyncPanel').classList.add('hidden');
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

// Export Modal Flow
async function runExport(variationsToExport) {
  stopPlayback();
  const modal = $('exportModal');
  const bar = $('exportProgressBar');
  const resultsEl = $('exportResults');
  const closeBtn = $('btnCloseExportModal');

  modal.classList.remove('hidden');
  closeBtn.classList.add('hidden');
  resultsEl.innerHTML = '';
  bar.style.width = '2%';

  const beatInfo = getBeatInfo();
  const total = variationsToExport.length;

  try {
    for (let i = 0; i < total; i++) {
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
        onProgress: (pct, text) => {
          const globalPct = Math.round(((i + pct / 100) / total) * 100);
          bar.style.width = `${globalPct}%`;
          $('exportModalDesc').textContent = text;
        },
      });

      const row = document.createElement('div');
      row.className = 'export-result-row';
      const mb = (result.size / (1024 * 1024)).toFixed(2);
      row.innerHTML = `<span>Aa ${v.label} · ${mb} MB</span><a class="btn btn-primary btn-sm" href="${result.downloadUrl}" download>Descargar MP4</a>`;
      resultsEl.appendChild(row);
    }

    $('exportModalTitle').textContent = total > 1 ? `¡${total} videos MP4 listos!` : '¡Video MP4 listo!';
    $('exportModalDesc').textContent = 'Guardados en data/exports/ y listos para descargar.';
    bar.style.width = '100%';
  } catch (err) {
    $('exportModalTitle').textContent = 'Error al exportar';
    $('exportModalDesc').textContent = err.message || 'Ocurrió un fallo durante la exportación.';
  } finally {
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
    });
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
      const url = URL.createObjectURL(file);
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
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `viryl_project_${Date.now()}.json`;
    a.click();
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

  // Exports
  $('btnExportCurrent').addEventListener('click', () => runExport([getActiveVariation()]));
  $('btnExportCurrentMain')?.addEventListener('click', () => runExport([getActiveVariation()]));
  $('btnExportBatch').addEventListener('click', () => runExport(state.variations));
  $('btnCloseExportModal').addEventListener('click', () => $('exportModal').classList.add('hidden'));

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

// Init
initGenreGrid();
initStylesGrid();
syncCutPatternUi();
syncUiFromVariation();
renderLyricsEditor();
renderClipsGrid();
renderMoodboards();
renderVariationsStrip();
updateAudioRangeUi();
bindEvents();
initYoutubeCookies();
checkServerHealth();
requestAnimationFrame(animationLoop);
