<div align="center">

<img src="screenshots/brand/logo-viryl-mark-512.png" width="76" alt="Viryl Local Studio" />

# Viryl Local Studio

**Estudio local para crear vídeos musicales verticales 9:16 (1080×1920 MP4) con cortes al beat, letras IA palabra a palabra, auto-encuadre para anime/acción y exportación exacta frame a frame.**

![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![FFmpeg](https://img.shields.io/badge/FFmpeg-7%2B-007808?style=flat-square&logo=ffmpeg&logoColor=white)
![Whisper](https://img.shields.io/badge/faster--whisper-Local%20AI-8b5cf6?style=flat-square)
![License](https://img.shields.io/badge/Coste-%240%20%C2%B7%20100%25%20Local-0a84ff?style=flat-square)

[📘 Guía completa](docs/GUIA.md) · [🚀 Instalación rápida](#-instalación-en-1-clic-windows) · [✨ Características](#-características) · [📁 Estructura](#-estructura-del-proyecto)

<br />

![Viryl Local Studio](screenshots/web/desktop/01-hero-1920x1080.webp)

</div>

---

## 📸 Vista previa

> Capturas reales incluidas en `docs/screenshots/` (cómo actualizarlas en [`docs/screenshots/README.md`](docs/screenshots/README.md)). El paquete completo de imágenes de producto está en [`screenshots/`](screenshots/INVENTARIO.md).

| Paso 1 · Canción y Drop Finder | Paso 2 · Clips y Cortes |
| :---: | :---: |
| ![Paso 1 - Canción](docs/screenshots/01-cancion.png) | ![Paso 2 - Clips y Cortes](docs/screenshots/02-clips-cortes.png) |

| Paso 3 · Estilo, FX y Letras IA | Paso 4 · Plantillas y Exportación MP4 |
| :---: | :---: |
| ![Paso 3 - Estilo y Letras](docs/screenshots/03-estilo-letras.png) | ![Paso 4 - Exportar MP4](docs/screenshots/04-exportar.png) |

---

## ✨ Características

- **Interfaz limpia estilo Apple** en 4 pasos (`Canción` → `Clips y Cortes` → `Estilo y Letras` → `Exportar`), vista previa 9:16 siempre visible, guía de zona segura Reels/TikTok y **filtros rápidos** en el paso 3 (`Todo`, `Presets`, `Tipografía`, `FX & Color`, `Latido`).
- **Exportación MP4 1080×1920 exacta frame a frame**: render determinista sin lag ni cortes congelados con `ffmpeg` (CFR, duración exacta, **Audio Fade In/Out**), **previsualización MP4** dentro del modal y botón **Cancelar**.
- **Letras con IA local (`faster-whisper`)**:
  - Transcripción desde cero o alineación exacta de tu letra pegada palabra a palabra.
  - **Ocultado automático en silencios** y pausas largas.
  - **Edición por bloque** sin romper el resto (`▶ Ir`, `⏱ Re-marcar bloque`, `−0.1s` / `+0.1s`, `✨ IA` solo para ese bloque).
  - **6 animaciones de entrada** (`Pop`, `Subir suave`, `Fundido`, `Zoom + Blur`, `Slam`, `Giro`), **color de palabra activa** (Karaoke) y exportación **`.SRT` / `.LRC`**.
- **Auto-encuadre para peleas de anime y acción (`🎯 Auto-encuadre`)**: analiza con `ffmpeg` el centro del movimiento horizontal para encuadrar personajes en 9:16.
- **Cortes y FX reactivos al ritmo**: patrones musicales, Tap-to-Cut (`C`), **Bass Pump** con sliders de **Fuerza** y **Caída**, `Zoom + Tilt`, `Flash al golpe`, RGB Split, Glow, Shake, Vignette Pulse y transiciones (`Whip Pan`, `Zoom Through`, `Fade`).
- **Productividad local**:
  - **Drop Finder** (`🎯 Sugerir 3 mejores trozos`).
  - **Mis plantillas guardadas** para reutilizar configuraciones entre canciones.
  - **Biblioteca de archivos recientes** (`data/uploads/`).
  - **Deshacer / Rehacer** (`Ctrl+Z` / `Ctrl+Y`), **Auto-guardado** en navegador, **Limpieza de temporales** y botón **`↻ Actualizar`** por Git.
- **Importación de YouTube** con `yt-dlp` y soporte de cookies de navegador / `cookies.txt`.

---

## 🚀 Instalación en 1 clic (Windows)

1. Descarga o clona el repositorio.
2. Ejecuta **`instalar.bat`** (verifica Node.js, instala dependencias `npm`, comprueba `ffmpeg`, `yt-dlp`, Python y ofrece instalar `faster-whisper`).
3. Ejecuta **`iniciar.bat`** para arrancar el servidor y abrir **http://localhost:3456** automáticamente.

### Instalación manual (Windows / Mac / Linux)
```bash
npm install
pip install faster-whisper   # opcional: letras con IA local
npm start
```

---

## 🧰 Requisitos

| Herramienta | Recomendado | Uso |
| --- | --- | --- |
| **Node.js** | 24+ | Servidor Express y app web |
| **ffmpeg / ffprobe** | 7+ (probado 9.0) | Exportación MP4, escenas y auto-encuadre |
| **yt-dlp** | 2026.12+ | Importación desde YouTube |
| **Python + faster-whisper** | Python 3.11+ / FW 1.2+ | Letras con IA local (opcional) |

---

## 📁 Estructura del proyecto

```text
viryl-local-studio/
├── instalar.bat                 # Instalador fácil en 1 clic (Windows)
├── iniciar.bat                  # Lanzador rápido (Windows)
├── package.json
├── docs/
│   ├── GUIA.md                  # Guía paso a paso en español
│   └── screenshots/             # Capturas reales para GitHub
├── server/
│   ├── index.js                 # Express + limpieza automática de temporales
│   ├── routes/
│   │   ├── media.js             # Uploads, biblioteca, recortes, escenas y auto-encuadre
│   │   ├── youtube.js           # Importación YouTube con cookies
│   │   ├── lyrics.js            # IA local (faster-whisper)
│   │   ├── export.js            # Exportación frame-a-frame + Fade In/Out con ffmpeg
│   │   └── update.js            # Comprobar/aplicar actualizaciones con git
│   ├── utils/                   # Utilidades de procesos y cookies
│   └── scripts/transcribe_lyrics.py
├── public/
│   ├── index.html               # UI en 4 pasos
│   ├── styles/                  # Estética dark glass estilo Apple
│   └── js/                      # Renderer, exporter, audio, lyrics, presets, main
└── data/                        # Uploads, exports y cookies locales (ignorado por git)
```

---

## 🔒 Privacidad

Todo el procesamiento corre **100% en tu ordenador**. La carpeta `data/` (canciones, vídeos, exportaciones y cookies) está en `.gitignore` y nunca se sube a GitHub.

> Consulta la **[Guía completa (`docs/GUIA.md`)](docs/GUIA.md)** para trucos de encuadre anime, cookies de YouTube, atajos de teclado y solución de problemas.
