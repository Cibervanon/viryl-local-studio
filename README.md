<div align="center">

<img src="screenshots/brand/logo-viryl-mark-512.png" width="76" alt="Viryl Local Studio" />

# Viryl Local Studio

**Estudio local para crear vídeos musicales verticales 9:16 (1080×1920 MP4) con cortes al beat, letras IA palabra a palabra, auto-encuadre para anime/acción y exportación exacta frame a frame.**

![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![FFmpeg](https://img.shields.io/badge/FFmpeg-7%2B-007808?style=flat-square&logo=ffmpeg&logoColor=white)
![Whisper](https://img.shields.io/badge/faster--whisper-Local%20AI-8b5cf6?style=flat-square)
![License](https://img.shields.io/badge/Coste-%240%20%C2%B7%20100%25%20Local-0a84ff?style=flat-square)

[📘 Guía completa](docs/GUIA.md) · [🚀 Instalación fácil](#-instalación-fácil-en-windows-1-clic) · [🔄 Cómo actualizar](#-cómo-actualizar) · [✨ Características](#-características) · [📁 Estructura](#-estructura-del-proyecto)

<br />

![Viryl Local Studio](screenshots/web/desktop/01-hero-1920x1080.webp)

</div>

---

## 🧭 Cómo funciona en 4 pasos

![Flujo en 4 pasos de Viryl Local Studio](screenshots/web/desktop/06-portada-documentacion-1920x1080.webp)

![Vista general de Viryl Local Studio](screenshots/web/desktop/02-vista-en-navegador-1920x1080.webp)

| Paso 1 · Canción y Drop Finder | Paso 2 · Clips y Cortes |
| :---: | :---: |
| ![Paso 1 - Canción](docs/screenshots/01-cancion.png) | ![Paso 2 - Clips y Cortes](docs/screenshots/02-clips-cortes.png) |

| Paso 3 · Estilo, FX y Letras IA | Paso 4 · Plantillas y Exportación MP4 |
| :---: | :---: |
| ![Paso 3 - Estilo y Letras](docs/screenshots/03-estilo-letras.png) | ![Paso 4 - Exportar MP4](docs/screenshots/04-exportar.png) |

> Todas las imágenes y copias optimizadas para web están en [`screenshots/INVENTARIO.md`](screenshots/INVENTARIO.md) y [`docs/screenshots/README.md`](docs/screenshots/README.md).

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

## 🚀 Instalación fácil en Windows (1 clic)

### 1. Descarga el proyecto
Para que el botón de **auto-actualización (`↻ Actualizar`)** funcione, lo mejor es clonar el repositorio con Git:
```bash
git clone https://github.com/Cibervanon/viryl-local-studio.git
cd viryl-local-studio
```
*(Si solo quieres probarlo sin Git, también puedes pulsar **Code → Download ZIP** en GitHub y descomprimirlo.)*

### 2. Instala y comprueba todo
Haz doble clic en **`instalar.bat`**. El script comprueba `Node.js`, instala las dependencias `npm`, revisa `ffmpeg`, `yt-dlp` y Python, y te ofrece instalar **`faster-whisper`** (opcional, para letras con IA local).

### 3. Abre Viryl Local Studio
Haz doble clic en **`iniciar.bat`**. Se inicia el servidor local y se abre automáticamente **`http://localhost:3456`** en tu navegador.

### Instalación manual (Windows / macOS / Linux)
```bash
git clone https://github.com/Cibervanon/viryl-local-studio.git
cd viryl-local-studio
npm install
pip install faster-whisper   # opcional: letras con IA local
npm start
```

---

## 🔄 Cómo actualizar

Si instalaste el proyecto con `git clone`, tienes actualización en **1 clic**:

1. Pulsa el botón **`↻ Actualizar`** en la barra superior de la app.
2. Si hay cambios nuevos en GitHub, el botón mostrará el número de actualizaciones disponibles (ej. `↻ Actualizar (2)`) y te enseñará el resumen de cambios.
3. Confirma y la app ejecutará `git pull --ff-only` automáticamente (y `npm install` si cambió `package.json`), **sin tocar tus archivos de `data/`**.
4. Si hubo cambios de servidor, cierra y vuelve a abrir **`iniciar.bat`**.

*(También puedes actualizar manualmente ejecutando `git pull` en la carpeta del proyecto.)*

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
