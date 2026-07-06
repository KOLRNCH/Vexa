# Vexa

![Cover](screenshots/cover.png)

A powerful desktop video processing tool. Compress files without losing quality, enhance resolution up to 2x/4x, generate multiple versions from one video, convert formats, merge, trim, and overlay audio tracks. All in a clean interface with dark/light themes and EN/RU language support.

> Currently available only for Windows

## Features

- **Compress & Enhance** — Compress video without losing quality, enhance resolution 2x/4x
- **Uniquify Video** — Generate multiple unique versions from a single video with invisible frame modifications
- **Audio Overlay** — Overlay audio tracks with timing control
- **Video Conversion** — Convert between formats
- **Merge & Trim** — Combine clips or cut to desired length
- **Dark/Light Themes** — Clean interface with theme support
- **EN/RU Languages** — Bilingual interface

## Screenshots

| Main Interface | Processing |
|----------------|------------|
| ![Screenshot 1](screenshots/screenshot1.png) | ![Screenshot 2](screenshots/screenshot2.png) |

## Installation

### Download Installer

Download the latest release from [Releases](https://github.com/KOLRNCH/Vexa/releases) and run the installer.

### Build from Source

```bash
git clone https://github.com/KOLRNCH/Vexa.git
cd Vexa
npm install
npm start
```

## Build Installer

```bash
npm run build:win     # Windows
npm run build:linux   # Linux
npm run build:all     # Both
```

## Requirements

- Windows 10/11
- Node.js 18+ (for building from source)
- ffmpeg (bundled in installer)

## Tech Stack

- Electron 28
- ffmpeg (via fluent-ffmpeg)
- HTML/CSS/JS

## Support

Email: kolsupportit@gmail.com

## License

MIT
