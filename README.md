# Vexa

Desktop video processing tool built with Electron. Compress, enhance, uniquify, trim, and extract audio from videos — all in one app.

![Vexa](assets/logo.png)

## Features

- **Compress & Enhance** — Compress video or enhance quality 2x/4x
- **Uniquify Video** — Generate multiple unique versions from a single video
- **Audio Extraction** — Extract audio track from any video
- **Trim** — Cut video to desired length
- **Batch Processing** — Process entire folders at once
- **Cross-Platform** — Windows, macOS, Linux

## Screenshots

Coming soon.

## Installation

### Download

Download the latest release from [Releases](https://github.com/KOLRNCH/Vexa/releases).

### Build from Source

```bash
git clone https://github.com/KOLRNCH/Vexa.git
cd Vexa
npm install
npm start
```

### Build Installer

```bash
npm run build:win     # Windows
npm run build:linux   # Linux
npm run build:all     # Both
```

## Requirements

- Node.js 18+
- ffmpeg (bundled in installer, or install separately)

## Tech Stack

- Electron 28
- ffmpeg (via fluent-ffmpeg)
- HTML/CSS/JS

## License

MIT
