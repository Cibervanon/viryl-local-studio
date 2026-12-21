# Guía Completa de Viryl Local Studio

Bienvenido a la guía paso a paso para crear vídeos musicales verticales **9:16 (1080×1920 MP4)** en local, gratis y sin marcas de agua.

---

## 1. Instalación rápida (Windows)

1. Descarga o clona este repositorio.
2. Haz doble clic en **`instalar.bat`**:
   - Comprueba si tienes **Node.js**.
   - Ejecuta `npm install`.
   - Verifica `ffmpeg`, `yt-dlp` y `Python` (te muestra el comando `winget` si falta alguno).
   - Te pregunta si quieres instalar **`faster-whisper`** (para generar letras con IA local gratis).
3. Para abrir la app en cualquier momento, haz doble clic en **`iniciar.bat`** (abre `http://localhost:3456`).

### Instalación manual (Windows / Mac / Linux)
```bash
npm install
pip install faster-whisper   # opcional, para letras con IA local
npm start
```

---

## 2. Paso 1 · Canción

- **Subir archivo** (MP3, WAV, M4A, FLAC) o **importar de YouTube** pegando el enlace.
- Pulsa **`🎯 Sugerir 3 mejores trozos`** para que la app analice la energía y te proponga el drop, el estribillo o una alternativa con un clic.
- Abre **«Biblioteca de archivos recientes»** para reutilizar canciones o vídeos que ya subiste en `data/uploads/` o borrar los antiguos.

### 🍪 Si YouTube pide verificación anti-bot
1. Instala una extensión como *Get cookies.txt LOCALLY*.
2. Exporta tus cookies estando conectado en `youtube.com`.
3. Súbelas en el panel **«🍪 Cookies de YouTube»**. Se guardan solo en `data/cookies/` en tu equipo.

---

## 3. Paso 2 · Clips y Cortes

- Sube uno o varios clips de vídeo/imagen o impórtalos de YouTube.
- Elige un patrón de cortes:
  - **IA Musical / Build → Drop / Sincopado / Cinematográfico**: siguen el BPM y los picos reales de tu canción.
  - **Tap-to-Cut**: dale a Play y pulsa la tecla **`C`** en el ritmo exacto.
- **Para peleas de anime o vídeos horizontales:**
  1. Abre el botón de recorte/encuadre del clip.
  2. Pulsa **`🎯 Auto-encuadre`**. La app analiza con `ffmpeg` dónde ocurre el movimiento principal y centra ahí el formato 9:16 para que los personajes no queden cortados a un lado.
- Usa **`✨ Auto-momentos`** en un vídeo largo para que cada corte salte a una escena distinta automáticamente.

---

## 4. Paso 3 · Estilo, FX y Letras

Usa la barra de filtros superior (**`Todo`** · **`Presets`** · **`Tipografía`** · **`FX & Color`** · **`Latido`**) para encontrar cada ajuste sin hacer scroll infinito.

### Apariencia y FX
- **Presets Virales** o **modo libre** (`↺ Ninguno`).
- **Transición entre clips**: `Corte directo`, `Whip Pan`, `Zoom Through` o `Fade rápido`.
- **Latido (Bass Pump)**: ajusta **Fuerza del latido** (0–200%), **Caída** (0.18–0.85s) y elige cuándo golpea (`Auto`, `Cada beat`, `En cada corte` o marca tú los golpes con **`B`**).
- **Efectos reactivos extra**: `Zoom + Tilt`, `Flash al golpe`, `RGB Split`, `Glow`, `Impact Shake`, `Vignette Pulse`.

### Letras (IA Local)
- **Pega tu letra exacta** si la tienes: Whisper alineará cada palabra al segundo real sin erratas.
- **Ocultado en silencios**: la app oculta automáticamente la letra en pausas y silencios largos.
- **6 animaciones de entrada**: `Pop`, `Subir suave`, `Fundido`, `Zoom + Blur`, `Impacto (Slam)` y `Giro dinámico`.
- **Color de palabra activa**: resalta la palabra que suena en modo Karaoke (estilo Submagic).
- **Arreglar un solo bloque sin romper el resto:**
  - `▶ Ir`: escucha desde 0.35s antes de ese bloque.
  - `⏱ Re-marcar bloque`: pulsa `Espacio` solo para las palabras de ese bloque.
  - `−0.1s` / `+0.1s`: adelanta o retrasa todo el bloque.
  - `✨ IA`: re-sincroniza únicamente ese bloque con Whisper.
- Puedes exportar los tiempos en **`⬇ .SRT`** o **`⬇ .LRC`**.

---

## 5. Paso 4 · Plantillas y Exportación MP4

- **Mis plantillas guardadas**: pulsa **`💾 Guardar config actual`** para reusar tu estilo, FX, latido, animaciones y fade en futuras canciones.
- **Audio Fade In / Fade Out**: suaviza el inicio y el final directamente en `ffmpeg`.
- **Exportación exacta frame a frame (0 lag)**: pulsa **Exportar variación actual (MP4)** o **Exportar todas en lote**.
  - Al terminar verás la **previsualización MP4** en el mismo modal antes de descargar.
  - Al cerrar el modal se detiene el audio automáticamente.
  - Puedes pulsar **Cancelar** en cualquier momento para abortar y limpiar temporales.

---

## 6. Atajos de teclado útiles

| Atajo | Acción |
| --- | --- |
| `Espacio` | Reproducir / Pausar (o marcar palabra en modo Tap-Sync) |
| `C` | Añadir corte manual en la posición actual |
| `B` | Añadir golpe de Bass Pump manual |
| `Ctrl+Z` / `Ctrl+Y` | Deshacer / Rehacer cambios |

---

## 7. Problemas frecuentes

- **No se ven los cambios tras actualizar con `↻ Actualizar`:** reinicia `iniciar.bat` / `npm start` y recarga el navegador con **`Ctrl+Shift+R`**.
- **Hay temporales ocupando disco:** pulsa **`🧹 Limpiar temporales`** en el Paso 4 o borra clips viejos desde la **Biblioteca de recientes** en el Paso 1.
- **`ffmpeg` o `yt-dlp` no detectados:** ejecuta `instalar.bat` para ver exactamente qué falta y cómo instalarlo con `winget`.
