# Viryl Local Studio · Auditoría, identidad y paquete de imágenes

Fecha: 21 de diciembre de 2026 · Segunda pasada: pendientes aplicados (correcciones de app, docs, logo vectorial y WebP) · Proyecto: `C:\Users\W10\Music\REA` · Salida: `screenshots/`

---

## 1. Auditoría del producto (fase `codebase-brand-auditor`)

### Qué resuelve
**Viryl Local Studio** (`viryl · local studio`, repo `viryl-local-studio`, v1.0.0) es una app web local (Express 4 + JavaScript vanilla con módulos ES, sin build) que corre en `http://localhost:3456`. Sirve para crear **vídeos musicales verticales 9:16 (1080×1920 MP4)** con cortes al beat, letras sincronizadas palabra a palabra con IA local, auto-encuadre para anime/acción, importación desde YouTube y exportación exacta frame a frame. Todo el procesamiento es local; `data/` no se sube a git.

### Flujos principales (barra superior de 4 pasos + escenario 9:16 siempre visible)
1. **Canción** (`step-audio`): subir MP3/WAV/M4A/FLAC o importar audio de YouTube; forma de onda interactiva; detección de BPM (73 BPM con la pista real cargada) y drop (`Drop ~3.3s`); duración 15/30 s o personalizada; Tap BPM; Drop Finder; biblioteca de archivos recientes; panel de cookies de YouTube.
2. **Clips y Cortes** (`step-clips`): 6 patrones de corte (IA Musical, Build → Drop, Sincopado, Cinematográfico, Tap-to-Cut, Al beat fijo); subida de clips/fotos; Auto-momentos; mezclar; filtros por color; moodboards; importación de clips de YouTube; modal de recorte/encuadre 9:16 con Auto-encuadre; guía de zona segura Reels/TikTok.
3. **Estilo y Letras** (`step-style`): subtabs **Vibe y Tipografía** y **Letras (IA Local) y Hook**. 16 presets virales, 14 estilos tipográficos cinéticos, color/invert, escalas; FX al beat (Zoom Punch, Flash, Shake, Glitch Cut, limpio), color grading, transiciones, barras cinemáticas, film grain; FX reactivos (Bass Pump con fuerza/caída/modo, Zoom + Tilt, Flash, RGB Split, Glow, Impact Shake, Vignette Pulse); overlays (barras, vinilo, imagen, halo); IA local faster-whisper para transcribir o alinear letra pegada; 6 animaciones de entrada; karaoke; 4 modos de visualización; edición por bloques (Ir, Re-marcar, ±0.1 s, IA); Tap palabras; importar LRC/JSON/SRT/VTT/TXT; exportar .SRT/.LRC; Hook (Glass, Pill, Raw, Nota).
4. **Exportar** (`step-export`): hasta 50 variaciones, duplicar, generar 3; cierre con portada (título, artista, duración); plantillas guardadas; fade in/out de audio; exportación MP4 1080×1920 actual o en lote; limpiar temporales; modal con progreso y previsualización MP4.

### Pantallas con más valor comercial
- **Paso 3 · Vibe y Tipografía** con un preset activo (16 presets, preview 9:16, filtros rápidos).
- **Paso 3 · Letras IA palabra a palabra** (transcripción/alineación local, karaoke, bloques editables).
- **Paso 2 · Clips y Cortes** (patrones de corte, 14 cortes detectados con audio real, rejilla de clips, guía Reels/TikTok).
- **Paso 4 · Variaciones y Exportación MP4** (hasta 50 variaciones, fade, H.264 + AAC).
- **Paso 1 · Canción** (onda, BPM y drop reales, biblioteca local).

### Identidad visual exacta (tokens reales)
- **Nombre y logotipo**: `viryl / studio`; marca CSS `.brand-mark` de 28×28 px, radio 9 px, degradado `145deg #ffffff → #d7d7dc`, letra `v` en Syne 800 de 15 px color `#09090c`, sombra `0 2px 10px rgba(255,255,255,.14)`. No existen archivos de logo ni SVG: todo el logo es CSS.
- **Paleta**: fondo `#050507`; `--dot-grid`: halos radiales `rgba(120,119,255,.075)` (15% 0%) y `rgba(168,255,83,.045)` (85% 100%) sobre `#050507`; superficies `rgba(24,24,28,.68)` y `rgba(34,34,40,.72)`; bordes `rgba(255,255,255,.09)` / `.2`; texto `#f5f5f7`; texto apagado `rgba(235,235,245,.56)`; acento neón `#a8ff53`; acento rosa `#ff5fa2`; peligro `#ff6961`; botón primario `#ffffff` con texto `#09090b`; verde `brat` `#8ace00`; swatches de letra `#ffffff #ff5fa2 #5fd0ff #b9ff5f #ffd15f #c08bff`; highlight karaoke `#ffd15f`.
- **Degradados**: tarjeta IA `linear-gradient(165deg, rgba(168,255,83,.065), rgba(24,24,28,.78))`; tarjeta export `linear-gradient(165deg, rgba(255,255,255,.065), rgba(24,24,28,.78))`; escena generativa `c0 → c1 (58%) → c0` con paletas por escena.
- **Tipografías**: UI `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', system-ui` (13 px, 1.48; H1 24 px/600/-0.03em); marca Syne 800; etiquetas y timecodes JetBrains Mono 500–700; canvas: Inter, Archivo Black, Arial Narrow, Libre Baskerville, Indie Flower, Playfair Display, Pirata One, League Gothic, Bebas Neue.
- **Radios**: 20 px tarjetas, 12 px inputs, 999 px píldoras/botones/insignias, 28 px marco del móvil, 16 px modales, 11 px tarjetas de patrón, 10 px miniaturas de clips, 8 px estilos/subtabs.
- **Sombras y cristal**: tarjeta `inset 0 1px 0 rgba(255,255,255,.065), 0 12px 32px rgba(0,0,0,.24)`; móvil `0 32px 90px rgba(0,0,0,.88), 0 0 0 1px rgba(255,255,255,.05)`; barra superior `blur(28px) saturate(160%) rgba(12,12,16,.72)`; tarjetas `blur(26px) saturate(145%)`; easing `cubic-bezier(.22,1,.36,1)`.
- **Tono de marca**: español de España, informal («tú»), directo y energético, estética «estilo Apple» oscura con cristal; vocabulario musical (beat, drop, hook, karaoke, anime/AMV, trap, reggaetón, Reels/TikTok) y mensaje `0 € · 100 % local · sin marcas de agua`.
- **Nombres reales**: 16 presets (Rage / Opium, Phonk Drift, Urbano / Perreo, Sad Indie, Lo-Fi Tape, Boiler Room, Luxury R&B, Hyperpop, UK Drill, Anime / AMV, Bedroom Pop, Acústico Raw, Dark Trap, Y2K Chrome, Editorial, Pop Viral); 14 estilos (BLUR, brat, Simple, tiktok, INKED, BOLD, HOLLOW, Subtitle, Elegant, GLITCH, Handwritten, Cursive, EDGY, LEAGUE); 8 escenas generativas (Neon Pulse, Acid Grid, VHS Sunset, Liquid Blue, Noir Film, Ember Red, Hyper Tunnel, Velvet Gold); 6 animaciones de entrada (Pop, Subir suave, Fundido, Zoom + Blur, Impacto (Slam), Giro dinámico); pasos `Canción`, `Clips y Cortes`, `Estilo y Letras`, `Exportar`.
- **Tema claro**: no existe en el código (solo tema oscuro). No se generan capturas claras.
- **Datos demo reales del código**: letra «cuando sube el ritmo / nadie mira el reloj / las luces en la ciudad / todo suena mejor»; hook «espera a que entre el beat…». Se usaron tal cual en la app y en los fotogramas 9:16.

### Hallazgos técnicos y estado (tras la segunda pasada)
- **Corregido** — `runDropFinder()` usaba `audioEngine.totalDuration`, propiedad inexistente (`AudioEngine` expone `duration`). Ahora usa `audioEngine.duration`: verificado en vivo con la pista real; devuelve `🔥 Drop pico (2:48)`, `⚡ Estribillo (2:57)` y `🎬 Alternativa (0:47)`, y al pulsar un candidato mueve el tramo a `2:48 → 3:03`.
- **Corregido** — la biblioteca de recientes («Usar» en un vídeo) añadía el clip a `clipsById` y `clipIds`, pero no a `state.clips`. Ahora se añade a `state.clips`, se reconstruye el mapa y se actualizan rejilla y variaciones: verificado con `Saitama-vs-Genos` (9 fichas, `VID` seleccionada, `4 activos`).
- **Corregido** — `favicon.ico` daba 404. Se añadió `public/favicon.svg` (marca `v` vectorial) y `<link rel="icon">` en `public/index.html`. Carga limpia verificada: 0 errores de consola y 0 de red.
- **Corregido** — el estado vacío de letras mencionaba «✨ Generar letras»; ahora dice «✨ Transcribir con IA».
- **Corregido** — `docs/screenshots/` ya contiene las 4 capturas que enlaza el README; se actualizaron `docs/screenshots/README.md` y la nota de vista previa de `README.md`.
- **Pendiente (dato del usuario)** — un MP4 de `data/uploads/` está truncado (`moov atom not found`); no se usó ni se borró.
- Las piezas promocionales se generaron antes de estas correcciones; ninguna mostraba las funciones afectadas, así que siguen siendo fieles a la app.

---

## 2. Skills y herramientas: carga y trazabilidad

### Qué había en el entorno
- **Catálogo de skills del sistema**: solo `find-skills` (descubrimiento de skills; no aplica a diseño/captura). **No hay skills locales ni de proyecto**: no existen `.agents/`, `.claude/`, `.cursor/` ni `skills/`; `.freebuff/` está vacío. Se leyeron como instrucciones de proyecto `README.md`, `docs/GUIA.md` y `docs/screenshots/README.md`.
- **Herramientas cargadas con `load_tools`**: `preview` (navegador local de Freebuff: `preview`, `preview_page`, `preview_debug`) y `computer` (control del escritorio). Se usó captura directa con Chrome para control exacto de viewport/DPR; no se usó `computer` para no interferir con el escritorio del usuario.
- **Navegador**: Chrome 159 (`C:/Program Files/Google/Chrome/Application/chrome.exe`) y Edge 149 instalados. **No hay Playwright ni Puppeteer** instalados (`npx --no-install playwright` falló; no están en `node_modules`).
- **Runtime**: Node 24.21.0, npm 12.1.0, FFmpeg 9.0.2, yt-dlp 2026.12.12, Python 3.10 con faster-whisper 1.2.1, Pillow 12.3.0 y NumPy 2.5.3.
- **Servidor**: ya había un servidor activo en `http://localhost:3456` (PID 3864, `node server/index.js`, arrancado después de los últimos cambios de backend); `/api/health` confirmó YT ✓, FF ✓, IA ✓. Se usó sin reiniciarlo ni tocar `data/`.

### Playbooks aplicados por fase
| Fase | Skill / playbook | Cómo se ejecutó | Limitación / alternativa |
| --- | --- | --- | --- |
| Auditoría | `codebase-brand-auditor` | Lectura de los 21 archivos de código, estilos, docs y datos reales con `glob`, `code_search`, `read_files`; inspección de medios con `ffprobe`/`ffmpeg`; render inicial en vivo. | Sin skills locales; catálogo solo con `find-skills`. |
| Captura | `runtime-capture-playwright` | **Fallback sin Playwright**: se escribió un driver CDP propio (`cdp.mjs`) sobre el WebSocket nativo de Node 24 y Chrome headless 159, con viewport/DPR exactos, evaluación JS, captura de consola/red y PNG. | Playwright/Puppeteer no disponibles; se sustituyeron por Chrome DevTools Protocol. Se recapturaron las vistas 2560×1440 para quitar un toast y un preset alternado por doble clic. |
| Captura 9:16 | (soporte de captura + renderizado local) | Los 10 fotogramas 1080×1920 se generaron ejecutando `renderFrame()` real de `public/js/renderer.js` sobre un `<canvas>` 1080×1920, con `VIRAL_PRESETS`, `GENERATIVE_SCENES`, `createDefaultVariation()`, `computeSmartCuts()` y la letra demo del código. | No se usó el canvas de 540×960 escalado (se renderizó a resolución nativa 1080×1920 con el mismo código). |
| Copy | `aso-copy-director` | Redacción manual de 5 titulares de beneficio y subtítulos en español, con orden narrativo: ritmo → letras → presets → exportación → privacidad. Cada afirmación se contrastó con código/README. | Se omitieron funciones con bug verificado (Drop Finder, Auto-momentos en biblioteca) y no se inventaron funciones. |
| Composición | `store-compositor` | Plantillas HTML/CSS renderizadas en Chrome headless vía CDP a tamaño exacto: 1290×2796 (App Store), 1080×1920 y 1024×500 (Google Play), 1920×1080 y 2560×1440 (escritorio), 1200×630 / 1080×1080 / 1600×900 (social). Marcos de móvil y de navegador en CSS; tipografías Inter, Syne y JetBrains Mono de Google Fonts; tokens exactos de `theme.css`. | Los mockups de móvil/escritorio son recursos de composición CSS; el contenido de pantalla es salida real de la app. |
| Verificación | `qa-visual-verifier` | Auditoría automática en página (fuentes cargadas, imágenes completas, cajas dentro del viewport, recorte de texto, huecos entre bloques), comprobación de dimensiones con Pillow, hojas de contacto y revisión visual individual. | Se corrigieron: toast en capturas 2560×1440, preset desactivado por doble clic y texto de formato que asomaba detrás del móvil en Open Graph. No se ejecutó exportación MP4 real para no escribir en `data/exports`. |
| Segunda pasada (pendientes) | `codebase-brand-auditor` + `runtime-capture-playwright` (CDP) + `store-compositor`/SVG | Correcciones en `public/js/main.js` (Drop Finder, biblioteca de vídeos, texto de estado vacío), `public/index.html` + `public/favicon.svg` (icono), `README.md` y `docs/screenshots/README.md`; 4 capturas copiadas a `docs/screenshots/`; logo vectorial con contornos reales de Syne 800 e Inter (fontTools); PNG de marca vía Chrome; 28 WebP con Pillow. | Verificación en vivo: carga limpia con 0 errores de consola/red, Drop Finder con 3 candidatos, vídeo de biblioteca visible en la rejilla (9 fichas, 4 activos). Logo revisado sin el artefacto del filtro SVG. |

---

## 3. Inventario de archivos en `screenshots/`

Todas las piezas son PNG RGB (los fotogramas 9:16 son RGBA opaco). Todas las rutas son relativas a `screenshots/`.

### `raw/` — capturas limpias de la app (1920×1080, tema oscuro; no hay tema claro)
| Archivo | Resolución | Vista / mensaje | Skills y herramientas |
| --- | --- | --- | --- |
| `raw/01-paso1-cancion-1920x1080.png` | 1920×1080 | Paso 1 · Canción con `Kendrick_Lamar_-_Alright.mp3` cargado desde la biblioteca: onda, `73 BPM`, `Drop ~3.3s`, `14 cortes`, preview 9:16 con hook y palabra activa. | `codebase-brand-auditor` + `runtime-capture-playwright` (CDP/Chrome) + `qa-visual-verifier` |
| `raw/02-paso1-biblioteca-1920x1080.png` | 1920×1080 | Paso 1 con «Biblioteca de archivos recientes» abierta mostrando archivos reales de `data/uploads/`. | ídem |
| `raw/03-paso2-clips-cortes-1920x1080.png` | 1920×1080 | Paso 2 · 6 patrones de corte (IA Musical activo), 14 cortes, 8 clips generativos, 3 activos. | ídem |
| `raw/04-paso2-guia-reels-tiktok-1920x1080.png` | 1920×1080 | Paso 2 con la «Guía Reels / TikTok» activa sobre el preview. | ídem |
| `raw/05-paso3-vibe-urbano-1920x1080.png` | 1920×1080 | Paso 3 · Vibe y Tipografía con preset `Urbano / Perreo` activo; parrilla de 16 presets, tipografía y preview karaoke. | ídem |
| `raw/06-paso3-fx-latido-1920x1080.png` | 1920×1080 | Paso 3 desplazado a «FX al beat y acabado» y «Reacción al Beat» (Bass Pump, fuerza, caída, overlays). | ídem |
| `raw/07-paso3-letras-ia-1920x1080.png` | 1920×1080 | Paso 3 · subtab «Letras (IA Local) y Hook»: tarjeta de transcripción/alineación y línea de tiempo con bloques y palabras marcadas. | ídem |
| `raw/08-paso3-letras-hook-1920x1080.png` | 1920×1080 | Paso 3 · Letras desplazado a «Hook inicial y visibilidad» (Letras + Hook, estilos Glass/Pill/Raw/Nota, posición). | ídem |
| `raw/09-paso4-variaciones-exportar-1920x1080.png` | 1920×1080 | Paso 4 · 4 variaciones (Generar 3), cierre con portada, plantillas guardadas, fade in/out y exportación MP4. | ídem |

### `preview-9x16/` — fotogramas limpios 9:16 (1080×1920, render nativo)
Generados con `renderFrame()` real, escenas generativas, preset y letra demo del código en `t = 1.25 s` o `2.95 s`.

| Archivo | Resolución | Preset / mensaje | Skills y herramientas |
| --- | --- | --- | --- |
| `preview-9x16/01-urbano-perreo-1080x1920.png` | 1080×1920 | Urbano / Perreo · karaoke «cuando sube el ritmo», hook «esta parte en la disco >>>». | `codebase-brand-auditor` + renderer real (`renderFrame`) + `qa-visual-verifier` |
| `preview-9x16/02-phonk-drift-1080x1920.png` | 1080×1920 | Phonk Drift · «RITMO» en BOLD rosa, hook «no saltes este drop». | ídem |
| `preview-9x16/03-rage-opium-1080x1920.png` | 1080×1920 | Rage / Opium · «SUBE» en INKED, barras cinemáticas, hook «cuando entra el 808…». | ídem |
| `preview-9x16/04-pop-viral-1080x1920.png` | 1080×1920 | Pop Viral · estilo tiktok, hook «dime si no se te pega esto». | ídem |
| `preview-9x16/05-sad-indie-1080x1920.png` | 1080×1920 | Sad Indie · Elegant serif, hook «canción para conducir de noche». | ídem |
| `preview-9x16/06-hyperpop-1080x1920.png` | 1080×1920 | Hyperpop · bloque brat verde, hook «el estribillo más adictivo». | ídem |
| `preview-9x16/07-anime-amv-1080x1920.png` | 1080×1920 | Anime / AMV · LEAGUE en azul, hook «cuando sube la intensidad». | ídem |
| `preview-9x16/08-lofi-tape-1080x1920.png` | 1080×1920 | Lo-Fi Tape · Handwritten, hook tipo nota «3:00 AM pensando en ti». | ídem |
| `preview-9x16/09-boiler-room-1080x1920.png` | 1080×1920 | Boiler Room · GLITCH, hook «espera a que rompa el kick…». | ídem |
| `preview-9x16/10-y2k-chrome-1080x1920.png` | 1080×1920 | Y2K Chrome · HOLLOW, hook «hecho para auriculares». | ídem |

### `app-store/` — ficha App Store (1290×2796, serie de 5)
| Archivo | Resolución | Vista / mensaje | Skills y herramientas |
| --- | --- | --- | --- |
| `app-store/01-cortes-al-beat-1290x2796.png` | 1290×2796 | «Cortes al beat.» · Detecta el BPM, los picos de energía y el drop. Seis patrones de corte o tus propios cortes con Tap-to-Cut. · marco con Phonk Drift. | `aso-copy-director` + `store-compositor` (HTML/CSS en Chrome) + renderer real + `qa-visual-verifier` |
| `app-store/02-letras-palabra-a-palabra-1290x2796.png` | 1290×2796 | «Letras palabra a palabra.» · Transcribe o alinea tu letra con IA local. Karaoke palabra a palabra y seis animaciones de entrada. · marco con Urbano / Perreo. | ídem |
| `app-store/03-16-presets-virales-1290x2796.png` | 1290×2796 | «16 presets virales.» · Rage / Opium, Phonk Drift, Urbano / Perreo, Hyperpop, Anime / AMV y once más. · marco con Hyperpop. | ídem |
| `app-store/04-listo-para-reels-y-tiktok-1290x2796.png` | 1290×2796 | «Listo para Reels y TikTok.» · MP4 1080×1920 a 30 fps con audio AAC, fade in/out y variaciones A/B. · marco con Sad Indie. | ídem |
| `app-store/05-100-local-cero-nube-1290x2796.png` | 1290×2796 | «100 % local. Cero nube.» · Tu música y tus clips se procesan en tu ordenador. Sin cuentas, sin subidas y sin marca de agua. · marco con Y2K Chrome. | ídem |

### `google-play/` — ficha Google Play (1080×1920, serie de 5) + gráfico destacado
| Archivo | Resolución | Vista / mensaje | Skills y herramientas |
| --- | --- | --- | --- |
| `google-play/00-feature-graphic-1024x500.png` | 1024×500 | Gráfico destacado: «Tu estudio de vídeos verticales.» + chips «100 % local», «Sin marca de agua», «0 €» + móvil con Urbano / Perreo. | `aso-copy-director` + `store-compositor` + `qa-visual-verifier` |
| `google-play/01-cortes-al-beat-1080x1920.png` | 1080×1920 | «Cortes al beat.» (versión Play) con Phonk Drift. | ídem |
| `google-play/02-letras-palabra-a-palabra-1080x1920.png` | 1080×1920 | «Letras palabra a palabra.» (versión Play) con Urbano / Perreo. | ídem |
| `google-play/03-16-presets-virales-1080x1920.png` | 1080×1920 | «16 presets virales.» (versión Play) con Hyperpop. | ídem |
| `google-play/04-listo-para-reels-y-tiktok-1080x1920.png` | 1080×1920 | «Listo para Reels y TikTok.» (versión Play) con Sad Indie. | ídem |
| `google-play/05-100-local-cero-nube-1080x1920.png` | 1080×1920 | «100 % local. Cero nube.» (versión Play) con Y2K Chrome. | ídem |

### `desktop/` — escritorio, web y documentación
| Archivo | Resolución | Vista / mensaje | Skills y herramientas |
| --- | --- | --- | --- |
| `desktop/01-hero-1920x1080.png` | 1920×1080 | Hero de producto: «Tu estudio local de vídeos verticales.» + 5 chips + ventana de navegador con captura real del Paso 3 + chip «1080×1920 · 30 fps · H.264 + AAC». | `aso-copy-director` + `store-compositor` + captura real + `qa-visual-verifier` |
| `desktop/02-vista-en-navegador-1920x1080.png` | 1920×1080 | Presentación: ventana de navegador (`localhost:3456`) con la captura real del Paso 3 y pie «Vista real de Viryl Local Studio · Paso 3 · Estilo y Letras». | ídem |
| `desktop/03-escritorio-clips-cortes-2560x1440.png` | 2560×1440 | Captura limpia 16:9 del Paso 2 · Clips y Cortes (14 cortes, 3 activos, 8 clips generativos). | `runtime-capture-playwright` (CDP) + `qa-visual-verifier` |
| `desktop/04-escritorio-estilo-letras-2560x1440.png` | 2560×1440 | Captura limpia 16:9 del Paso 3 con preset Urbano / Perreo. | ídem |
| `desktop/05-escritorio-exportar-2560x1440.png` | 2560×1440 | Captura limpia 16:9 del Paso 4 con 4 variaciones y bloque de exportación. | ídem |
| `desktop/06-portada-documentacion-1920x1080.png` | 1920×1080 | Portada para guía/docs: «Tu estudio local de vídeos verticales.», los 4 pasos reales con sus ajustes clave y 3 móviles (Hyperpop, Urbano, Sad Indie). | `aso-copy-director` + `store-compositor` + `qa-visual-verifier` |

### `social/` — Social / Open Graph / Hero
| Archivo | Resolución | Vista / mensaje | Skills y herramientas |
| --- | --- | --- | --- |
| `social/01-open-graph-1200x630.png` | 1200×630 | Tarjeta para enlaces: «Corta al beat. Letras palabra a palabra. Exporta en 9:16.» + chips «MP4 1080×1920», «IA local», «100 % local» + móvil Urbano / Perreo. | `aso-copy-director` + `store-compositor` + `qa-visual-verifier` |
| `social/02-tarjeta-cuadrada-1080x1080.png` | 1080×1080 | Cuadrada: «Vídeos verticales al beat.» + sub + 3 chips + móviles Hyperpop y Phonk Drift. | ídem |
| `social/03-hero-ancho-1600x900.png` | 1600×900 | Hero ancho: «Vídeos verticales al beat.» + sub + 3 chips + móviles Urbano / Perreo y Lo-Fi Tape. | ídem |

### `brand/` — logotipo vectorial y PNG de marca
Generado con los contornos reales de Syne 800 (`v`) e Inter 600/500/400 (`viryl / studio`), con los tokens exactos de `.brand-mark`: cuadrado 56×56, radio 18, degradado `145deg #ffffff → #d7d7dc` y `v` en `#09090c`.

| Archivo | Formato / resolución | Contenido | Skills y herramientas |
| --- | --- | --- | --- |
| `brand/logo-viryl-mark.svg` | SVG vectorial · viewBox 56×56 | Marca `v` sobre cuadrado redondeado; sin fuentes externas ni filtros | `codebase-brand-auditor` + generación SVG con fontTools + `qa-visual-verifier` |
| `brand/logo-viryl-mark-512.png` | PNG RGBA · 512×512 | Marca `v` con fondo transparente y sombra suave | ídem + Chrome/CDP |
| `brand/logo-viryl-studio.svg` | SVG vectorial · 244×88 | Lockup horizontal `viryl / studio` para fondos oscuros | ídem |
| `brand/logo-viryl-studio-dark-1200.png` | PNG RGB · 1200×440 | Lockup sobre fondo de marca `#050507` con halos | ídem + Chrome/CDP |

### `web/` — copias WebP optimizadas para web (28 archivos)
Misma estructura y nombres que los PNG de origen, con extensión `.webp`. **28,2 MB en PNG → 1,4 MB en WebP (-95 %)**.

| Carpeta | Archivos | Resolución | Calidad | Mapa a |
| --- | --- | --- | --- | --- |
| `web/raw/` | 9 | 1920×1080 | q82 | Mismos nombres que `raw/*.png` (`.webp`) |
| `web/preview-9x16/` | 10 | 1080×1920 | q86 | Mismos nombres que `preview-9x16/*.png` (`.webp`) |
| `web/desktop/` | 6 | 1920×1080 y 2560×1440 | q84 | Mismos nombres que `desktop/*.png` (`.webp`) |
| `web/social/` | 3 | 1200×630, 1080×1080 y 1600×900 | q88 | Mismos nombres que `social/*.png` (`.webp`) |

Las series `app-store/` y `google-play/` se dejan en PNG (formato que piden las tiendas).

### Capturas para el README (`docs/screenshots/`)
| Archivo | Resolución | Contenido | Origen |
| --- | --- | --- | --- |
| `docs/screenshots/01-cancion.png` | 1920×1080 | Paso 1 · Canción con onda, 73 BPM, Drop ~3.3s y 14 cortes | Copia de `raw/01-paso1-cancion-1920x1080.png` |
| `docs/screenshots/02-clips-cortes.png` | 1920×1080 | Paso 2 · Clips y Cortes (6 patrones, 14 cortes, 8 clips) | Copia de `raw/03-paso2-clips-cortes-1920x1080.png` |
| `docs/screenshots/03-estilo-letras.png` | 1920×1080 | Paso 3 · Estilo y Letras con preset Urbano / Perreo | Copia de `raw/05-paso3-vibe-urbano-1920x1080.png` |
| `docs/screenshots/04-exportar.png` | 1920×1080 | Paso 4 · Variaciones, portada, plantillas, fade y MP4 | Copia de `raw/09-paso4-variaciones-exportar-1920x1080.png` |

**Totales**: 39 PNG de producto (9 raw + 10 preview 9:16 + 5 App Store + 6 Google Play + 6 escritorio + 3 social) + 4 archivos de marca (2 SVG + 2 PNG) + 28 WebP optimizados + 4 PNG copiados a `docs/screenshots/` (fuera de `screenshots/`).

---

## 4. Verificación visual realizada
- **Auditoría automática por pieza compuesta**: 19/19 con fuentes cargadas (`Inter`, `Syne`, `JetBrains Mono`), imágenes completas, 0 desbordes de viewport, 0 textos recortados y huecos positivos entre bloques (texto ↔ móvil ↔ pie).
- **Consola/red**: solo `favicon.ico` 404 (preexistente en la app). Sin errores de lógica ni de carga en las capturas.
- **Revisión visual**: hojas de contacto de las 4 familias y ampliaciones individuales de App Store 01/04, Play 03, gráfico destacado, hero, navegador, portada docs, Open Graph, cuadrada, ancho y capturas 2560×1440. Todo sin recortes, solapamientos ni marcos deformados tras las correcciones.
- **Correcciones aplicadas durante QA**: (1) recaptura 2560×1440 sin toast y sin desactivar el preset; (2) eliminado el texto de formato que asomaba tras el móvil en Open Graph y sustituido por copy de marca; (3) etiqueta de formato de la cuadrada cambiada por «Reels · TikTok · Shorts».
- **Segunda pasada (verificación)**: carga limpia inicial con 0 errores de consola/red; `favicon.svg` servido con 200; Drop Finder devuelve 3 candidatos y mueve el tramo; biblioteca añade el vídeo a la rejilla (9 fichas, `VID` seleccionada, `4 activos`); `node --check public/js/main.js` OK; logotipo SVG/PNG revisado sin el artefacto rectangular del filtro y con esquinas transparentes confirmadas (alfa 0); 28 WebP abiertos con Pillow y dos muestras revisadas visualmente (sin bandas apreciables).

## 5. Limitaciones y retoques manuales pendientes
1. **No es una app móvil nativa**: Viryl es una app web local de escritorio (`localhost:3456`). Las series `app-store/` y `google-play/` son adaptaciones de formato; antes de publicar en tiendas revisa las guías vigentes de Apple/Google (y el recorte seguro del gráfico destacado de Play).
2. **Sin tema claro** en el código: no hay capturas en modo claro.
3. **No se capturó el modal de exportación MP4 real** (habría escrito en `data/exports/` y supuesto cientos de frames); sí se capturó el bloque de exportación en su estado real.
4. **Variaciones aleatorias**: «Generar 3» usa `Math.random`; en `raw/09` y `desktop/05` las tarjetas Aa 02–04 pueden variar si se vuelven a capturar. Aa 01 (Urbano / Perreo) es determinista.
5. **Letra demo**: los fotogramas 9:16 usan la letra y hooks demo del código («cuando sube el ritmo…»); sustitúyelos por tu propia letra/portada si lo necesitas (requiere tu contenido).
6. **MP4 truncado en `data/uploads/`** (`YTDown.com_YouTube_Media_3z2pPYQPUU4_001_720p.mp4`, `moov atom not found`): es un dato tuyo; no se borró. Bórralo desde la biblioteca («×») o vuelve a descargarlo si lo necesitas.
7. **Capturas opcionales tras los arreglos**: las piezas actuales siguen siendo válidas porque ninguna mostraba el Drop Finder ni el flujo de biblioteca con vídeo. Si quieres lucir el Drop Finder ya corregido, recaptura el Paso 1 con los 3 candidatos visibles.
8. **Logotipo**: los SVG son para fondos oscuros (wordmark claro). No hay variante para fondos claros porque la marca de la app es solo oscura.
9. **Regenerar piezas**: los scripts auxiliares (CDP, compositor HTML/CSS, generador SVG y Conversor WebP) estaban en la carpeta temporal y se eliminaron; para rehacer piezas hay que recrearlos o usar Playwright.
10. **Tamaño de archivo**: los PNG de App Store/Play pesan 0,5–1,9 MB (correcto para tiendas); para web usa `screenshots/web/` (1,4 MB en total).
