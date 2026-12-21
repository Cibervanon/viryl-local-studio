import { TEXT_STYLES } from './presets.js';

const ALT_HOOKS = [
  'espera a que rompa el beat...',
  'escucha esto con auriculares',
  'la parte que no te sacas de la cabeza',
  'cuando el drop cambia todo',
  '3:00 AM escuchando esto...',
  'dime si no se te pega este tema',
];

const ALT_COLORS = ['#ffffff', '#ff5fa2', '#5fd0ff', '#b9ff5f', '#ffd15f', '#c08bff'];
const ALT_FX = ['zoom-punch', 'flash', 'shake', 'glitch-cut', 'clean'];
const ALT_LOOKS = ['none', 'cinema', 'vintage', 'neon', 'noir', 'contrast'];
const ALT_HOOK_STYLES = ['glass', 'pill', 'raw', 'note'];

export function createDefaultVariation(index = 1) {
  return {
    id: `var_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    label: String(index).padStart(2, '0'),
    videoMode: 'beat-cuts',
    textMode: 'both',
    hookText: 'espera a que entre el beat...',
    hookDuration: 3.5,
    hookPos: 'top',
    hookScale: 100,
    hookStyle: 'glass',
    textStyle: 'blur',
    textColor: '#ffffff',
    invert: true,
    textScale: 100,
    lyricDisplayMode: 'auto',
    lyricEntrance: 'pop', // 'pop' | 'slide-up' | 'fade' | 'zoom-blur' | 'slam' | 'tilt'
    lyricHighlightColor: '', // '' (sin color extra) o hex ej. '#ffd15f' estilo Submagic
    beatFx: 'zoom-punch',
    clipTransition: 'none', // 'none' | 'whip-pan' | 'zoom-through' | 'fade'
    audioFadeIn: 0,
    audioFadeOut: 0.6,
    reactiveFx: 'bass-pump',
    reactiveIntensity: 55,
    bassPumpMode: 'auto', // 'auto' (golpes fuertes) | 'beat' | 'cut' | 'manual'
    bassPumpStrength: 100, // 0..200% cuánto se nota el latido
    bassPumpDecay: 0.42, // 0.18..0.85s duración/suavidad de la caída
    bassPumpMarks: [], // marcas manuales en segundos (si está vacío en 'manual', va en automático)
    beatOverlay: 'none',
    beatOverlayPos: 'bottom',
    beatOverlayScale: 100,
    activePreset: null,
    colorLook: 'cinema',
    cinematicBars: false,
    filmGrain: true,
    clipIds: ['gen_neon_pulse', 'gen_vhs_sunset', 'gen_liquid_chrome'],
    outro: {
      enabled: false,
      duration: 2.5,
      songTitle: 'Mi Nuevo Single',
      artistName: '@tuartista',
      coverUrl: null,
      coverName: 'Sin portada',
    },
  };
}

export function cloneVariation(source, nextNumber) {
  const copy = JSON.parse(JSON.stringify(source));
  copy.id = `var_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  copy.label = String(nextNumber).padStart(2, '0');
  return copy;
}

export function shuffleArray(arr) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function generateSmartVariations(baseVariation, startNumber, count = 3) {
  const created = [];
  for (let i = 0; i < count; i++) {
    const v = cloneVariation(baseVariation, startNumber + i);
    const randomStyle = TEXT_STYLES[Math.floor(Math.random() * TEXT_STYLES.length)];
    v.textStyle = randomStyle.id;
    v.textColor =
      randomStyle.defaultColor ||
      ALT_COLORS[(i + 1 + Math.floor(Math.random() * ALT_COLORS.length)) % ALT_COLORS.length];
    v.invert = randomStyle.defaultInvert ?? (i % 2 === 0);
    v.beatFx = ALT_FX[(i + Math.floor(Math.random() * ALT_FX.length)) % ALT_FX.length];
    v.colorLook = ALT_LOOKS[(i + Math.floor(Math.random() * ALT_LOOKS.length)) % ALT_LOOKS.length];
    v.hookStyle = ALT_HOOK_STYLES[(i + Math.floor(Math.random() * ALT_HOOK_STYLES.length)) % ALT_HOOK_STYLES.length];
    v.hookText = ALT_HOOKS[(i + Math.floor(Math.random() * ALT_HOOKS.length)) % ALT_HOOKS.length];
    v.cinematicBars = i % 2 === 0 ? !baseVariation.cinematicBars : baseVariation.cinematicBars;
    if (v.clipIds && v.clipIds.length > 1) {
      v.clipIds = shuffleArray(v.clipIds);
    }
    created.push(v);
  }
  return created;
}
