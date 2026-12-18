# Viryl Local Studio

Estudio local para crear **videos musicales verticales 9:16 (1080×1920 MP4)** con cortes al beat, letras sincronizadas palabra a palabra, reacción visual al ritmo y exportación directa desde el navegador. Todo corre en tu equipo: sin cuentas, sin nube y sin coste por exportación.

> Hecho para editar promos musicales a partir de una canción (local o de YouTube) y un clip de video (local o de YouTube).

## ✨ Funcionalidades

- **Flujo en 4 pasos**: Canción → Clips y Cortes → Estilo y Letras → Exportar, con vista previa 9:16 siempre visible.
- **Importación de YouTube** con `yt-dlp` (recorte por inicio/fin, audio o video) y **detección automática de cookies** del navegador (Chrome, Edge, Brave, Firefox, Opera…) con alternativa de `cookies.txt` manual desde la propia interfaz.
- **Cortes inteligentes al beat**: patrones `Automático`, `Build & Drop`, `Sincopado`, `Cinematográfico`, `Al beat fijo` y `Tap-to-Cut` manual (tecla `C`).
- **Video único sin repeticiones**: detecta cambios de escena (`ffmpeg`) y salta a momentos distintos del mismo video en cada corte, sin frames negros.
- **Letras con IA local (0 €)**: transcripción con `faster-whisper` o alineación forzada de la letra pegada, con tiempos a nivel de palabra. Modos de visualización: Auto, 1 Palabra, Karaoke (3-4 palabras) y Frase entera; palabras clicables para ajustar tiempos y Tap-Sync palabra a palabra.
- **16 presets virales opcionales** (o modo libre sin preset), 14 estilos de texto, gancho (hook) editable y outro con portada.
- **Efectos reactivos al beat**: Bass Pump (auto, cada beat, en cada corte o marcado por ti con la tecla `B`), RGB Split, Glow, Impact Shake, Vignette Pulse, barras de audio, vinilo, halo e imagen/logo que late al ritmo.
- **Exportación MP4 1080×1920** renderizada en tiempo real en el navegador y convertida con `ffmpeg`.

## 🧰 Requisitos

| Herramienta | Versión probada | Para qué |
| --- | --- | --- |
| Node.js | 24+ (usa `node:sqlite`) | Servidor Express y app web |
| yt-dlp | 2026.12+ | Importar audio/video de YouTube |
| ffmpeg / ffprobe | 7+ (probado 9.0) | Recortes, escenas y exportación MP4 |
| Python | 3.11+ (probado 3.14) | Letras con IA local |
| faster-whisper | 1.2+ | Transcripción/alineación de letras |

```bash
pip install faster-whisper
```

## 🚀 Instalación y uso

```bash
npm install
npm start
```

Abre **http://localhost:3456** en el navegador.

1. **Canción**: sube un MP3/WAV/M4A/FLAC o pega una URL de YouTube. Se analizan BPM, energía y drop.
2. **Clips y Cortes**: sube videos/fotos o importa un clip de YouTube, elige el patrón de cortes (o marca los tuyos con `C`) y usa `✨ Auto-momentos` para detectar escenas.
3. **Estilo y Letras**: elige preset (o ninguno), estilo de texto, modo de letras, y sincroniza la letra con IA local (o pega la tuya exacta).
4. **Exportar**: descarga el MP4 vertical 1080×1920 listo para Reels, TikTok o Shorts.

### 🍪 Cookies de YouTube

La app intenta leer automáticamente las cookies de tu navegador para saltar la verificación anti-bot de YouTube. Si tu navegador usa cifrado no compatible (Chrome/Edge recientes con App-Bound `v20`), exporta un `cookies.txt` desde `youtube.com` con tu sesión iniciada (extensión tipo *Get cookies.txt LOCALLY*) y súbelo en el panel **«🍪 Cookies de YouTube»** del paso 1.

Las cookies se guardan solo en `data/cookies/` de tu equipo y nunca se suben a ningún sitio.

## 📁 Estructura

```
server/
  index.js                 Servidor Express + /api/health
  routes/
    media.js               Subida de archivos, escenas (highlights) y recortes
    youtube.js             Importación de YouTube con estrategias de cookies
    lyrics.js              Transcripción / alineación con faster-whisper
    export.js              Conversión WebM → MP4 con ffmpeg
  utils/
    tools.js               Utilidades de procesos y validación
    cookies.js             Detección de navegadores/perfiles y cookies.txt
  scripts/
    transcribe_lyrics.py   IA local (faster-whisper)
public/
  index.html               Interfaz en 4 pasos
  styles/                  Tema oscuro y estilos de texto
  js/
    main.js                Controlador principal
    renderer.js            Render de frames en canvas (video, FX, letras)
    audio.js               Análisis de audio y cortes inteligentes
    lyrics.js              Edición y tiempos de letras
    presets.js             Presets virales y estilos de texto
    variations.js          Variaciones y valores por defecto
    exporter.js            Captura WebM y exportación MP4
    media.js               Carga de clips y API
    ytCookies.js           Panel de cookies de YouTube
data/                      Subidas, exportaciones y cookies locales (ignorado por git)
```

## 🔒 Privacidad

- Todo el procesamiento (análisis de audio, IA de letras, exportación) ocurre en tu máquina.
- `data/` (canciones, videos, exportaciones y cookies) está en `.gitignore` y no se publica.
- No hay telemetría ni servicios externos obligatorios: solo se contacta con YouTube cuando tú importas una URL.

## ⚠️ Notas

- La IA local descarga el modelo `base` de `faster-whisper` la primera vez (se cachea en tu equipo).
- El primer render de exportación es en tiempo real: un video de 30 s tarda aproximadamente 30 s + conversión.
- Usa solo contenido con derechos que te permitan publicarlo.
