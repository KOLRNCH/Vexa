const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const ffmpeg = require('fluent-ffmpeg');

function getFfmpegPath() {
  const platform = process.platform;
  const arch = process.arch;

  let binName;
  if (platform === 'win32') binName = 'ffmpeg.exe';
  else binName = 'ffmpeg';

  let folder;
  if (platform === 'win32') folder = 'win-x64';
  else if (platform === 'darwin') folder = arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  else folder = 'linux-x64';

  let candidatePath;
  if (app.isPackaged) {
    candidatePath = path.join(process.resourcesPath, 'bin', folder, binName);
  } else {
    candidatePath = path.join(__dirname, '..', '..', 'bin', folder, binName);
  }

  if (fs.existsSync(candidatePath)) {
    return candidatePath;
  }

  console.log(`[Vexa] ffmpeg not found at ${candidatePath}, falling back to system PATH`);
  return binName;
}

const ffmpegPath = getFfmpegPath();
ffmpeg.setFfmpegPath(ffmpegPath);

const resolutionMap = {
  '2160p': 2160, '1440p': 1440, '1080p': 1080,
  '720p': 720, '480p': 480, '360p': 360,
};

function getResolutionFilter(resolution) {
  if (!resolution || resolution === 'original') return '';
  const h = resolutionMap[resolution];
  if (!h) return '';
  return `scale=-2:${h}:flags=lanczos`;
}

function getFormatCodecArgs(outputPath, crf) {
  const ext = path.extname(outputPath).toLowerCase();
  if (ext === '.webm') {
    return ['-c:v', 'libvpx-vp9', '-crf', String(crf || 30), '-b:v', '0', '-cpu-used', '2', '-deadline', 'realtime', '-c:a', 'libopus'];
  }
  return ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf || 23), '-c:a', 'aac', '-b:a', '128k'];
}

function probeVideoInfo(inputPath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath.replace(/\\/g, '/'), (err, metadata) => {
      if (err) { reject(err); return; }
      const vs = metadata.streams.find(s => s.codec_type === 'video');
      const audioStream = metadata.streams.find(s => s.codec_type === 'audio');
      let fps = 30;
      if (vs && vs.r_frame_rate) {
        const parts = vs.r_frame_rate.split('/');
        fps = parts.length === 2 ? parseFloat(parts[0]) / parseFloat(parts[1]) : parseFloat(parts[0]) || 30;
      }
      resolve({
        width: vs?.width || 0,
        height: vs?.height || 0,
        fps,
        hasAudio: !!audioStream,
        duration: metadata.format.duration || 0,
      });
    });
  });
}

let mainWindow;
const runningProcesses = new Set();
let cancelRequested = false;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 750,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    title: 'Vexa',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    backgroundColor: '#0a0a0a',
    show: false,
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.removeMenu();

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

ipcMain.handle('cancel-task', () => {
  cancelRequested = true;
  for (const proc of runningProcesses) {
    try { proc.kill(); } catch (_) {}
  }
  runningProcesses.clear();
  return true;
});

ipcMain.handle('select-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'Video/Audio', extensions: ['mp4', 'avi', 'mkv', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mp3', 'wav', 'aac', 'flac', 'ogg', 'wma'] },
      { name: 'Video', extensions: ['mp4', 'avi', 'mkv', 'mov', 'wmv', 'flv', 'webm', 'm4v'] },
      { name: 'Audio', extensions: ['mp3', 'wav', 'aac', 'flac', 'ogg', 'wma'] },
    ],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('select-image-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'tiff', 'tif', 'webp'] },
    ],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('select-overlay-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'Overlay (Image/Video/GIF)', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'tiff', 'tif', 'webp', 'mp4', 'avi', 'mkv', 'mov', 'webm', 'gif'] },
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'tiff', 'tif', 'webp'] },
      { name: 'Video', extensions: ['mp4', 'avi', 'mkv', 'mov', 'webm'] },
      { name: 'GIF', extensions: ['gif'] },
    ],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('select-output-dir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('select-video-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'Video', extensions: ['mp4', 'avi', 'mkv', 'mov', 'wmv', 'flv', 'webm', 'm4v'] },
    ],
  });
  return result.canceled ? null : result.filePaths[0];
});

function runSpawn(event, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args);
    runningProcesses.add(proc);
    let stderr = '';
    let duration = 0;
    const cleanup = () => runningProcesses.delete(proc);
    proc.stderr.on('data', (d) => {
      const text = d.toString();
      stderr += text;
      const dm = text.match(/Duration: (\d+):(\d+):(\d+)\.(\d+)/);
      if (dm) duration = parseInt(dm[1]) * 3600 + parseInt(dm[2]) * 60 + parseInt(dm[3]) + parseInt(dm[4]) / 100;
      const tm = text.match(/time=(\d+):(\d+):(\d+)\.(\d+)/);
      if (tm && duration > 0) {
        const cur = parseInt(tm[1]) * 3600 + parseInt(tm[2]) * 60 + parseInt(tm[3]) + parseInt(tm[4]) / 100;
        event.sender.send('progress', Math.min((cur / duration) * 100, 100));
      }
    });
    proc.on('close', (code) => {
      cleanup();
      if (cancelRequested) { resolve({ cancelled: true }); return; }
      if (code === 0) resolve({});
      else reject(new Error(stderr.split('\n').filter(l => l).slice(-5).join('\n')));
    });
    proc.on('error', (err) => { cleanup(); reject(err); });
  });
}

ipcMain.handle('compress-video', async (event, { inputPath, outputDir, mode, resolution }) => {
  const ext = path.extname(inputPath);
  const baseName = path.basename(inputPath, ext);
  const inputFixed = inputPath.replace(/\\/g, '/');
  const outputDirFixed = outputDir.replace(/\\/g, '/');
  const resFilter = getResolutionFilter(resolution);
  fs.mkdirSync(outputDir, { recursive: true });

  let outputPath, args;

  const isWebm = ext.toLowerCase() === '.webm';

  if (mode === 'compress-max' || mode === 'compress-strong') {
    const crf = { 'compress-max': 20, 'compress-strong': 30 }[mode] || 23;
    outputPath = `${outputDirFixed}/${baseName}_compressed${ext}`;
    args = ['-i', inputFixed];
    if (resFilter) args.push('-vf', resFilter);
    if (isWebm) {
      args.push('-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-cpu-used', '2', '-deadline', 'realtime', '-c:a', 'libopus', '-y', outputPath);
    } else {
      args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-c:a', 'aac', '-b:a', '128k', '-y', outputPath);
    }
  } else if (mode === 'enhance-2x' || mode === 'enhance-4x') {
    const scaleFactor = mode === 'enhance-2x' ? 2 : 4;
    const suffix = mode === 'enhance-2x' ? '_enhanced_2x' : '_enhanced_4x';
    outputPath = `${outputDirFixed}/${baseName}${suffix}${ext}`;
    let vf = `scale=iw*${scaleFactor}:ih*${scaleFactor}:flags=lanczos`;
    if (resFilter) vf = `${vf},${resFilter}`;
    args = ['-i', inputFixed, '-vf', vf];
    if (isWebm) {
      args.push('-c:v', 'libvpx-vp9', '-crf', '25', '-b:v', '0', '-cpu-used', '2', '-deadline', 'realtime', '-c:a', 'libopus', '-y', outputPath);
    } else {
      args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-c:a', 'aac', '-b:a', '128k', '-y', outputPath);
    }
  }

  const result = await runSpawn(event, args);
  if (result && result.cancelled) return { success: true, cancelled: true };
  return { success: true, path: outputPath.replace(/\//g, '\\') };
});

ipcMain.handle('uniquify-video', async (event, { inputPath, outputDir, count, mode, resolution, aggressiveOpts }) => {
  cancelRequested = false;
  const results = [];
  const errors = [];
  const ext = path.extname(inputPath);
  const baseName = path.basename(inputPath, ext);
  const inputFixed = inputPath.replace(/\\/g, '/');
  const outputDirFixed = outputDir.replace(/\\/g, '/');

  if (!fs.existsSync(outputDir)) {
    return { success: false, paths: [], errors: [{ index: -1, error: 'Output directory does not exist' }], totalRequested: count, totalGenerated: 0 };
  }

  const isAggressive = mode === 'aggressive';

  let videoWidth = 0;
  let videoHeight = 0;
  if (isAggressive) {
    try {
      const metadata = await new Promise((resolve, reject) => {
        ffmpeg.ffprobe(inputFixed, (err, data) => {
          if (err) reject(err);
          else resolve(data);
  });
});
      const vs = metadata.streams.find(s => s.codec_type === 'video');
      if (vs) { videoWidth = vs.width || 0; videoHeight = vs.height || 0; }
    } catch (_) {}
  }

  for (let i = 0; i < count; i++) {
    if (cancelRequested) break;
    try {
      let outputPath;
      for (let attempt = 0; attempt < 5; attempt++) {
        const suffix = isAggressive
          ? `_aggr_${i + 1}${attempt > 0 ? '_' + Date.now() + attempt : ''}`
          : `_unique_${i + 1}${attempt > 0 ? '_' + Date.now() + attempt : ''}`;
        outputPath = `${outputDirFixed}/${baseName}${suffix}${ext}`;
        if (!fs.existsSync(outputPath)) break;
      }

      const runFFmpeg = (args) => {
        return new Promise((resolve, reject) => {
          const proc = spawn(ffmpegPath, args);
          runningProcesses.add(proc);
          let stderr = '';
          let duration = 0;

          proc.stderr.on('data', (data) => {
            const text = data.toString();
            stderr += text;

            const durMatch = text.match(/Duration: (\d+):(\d+):(\d+)\.(\d+)/);
            if (durMatch) {
              duration = parseInt(durMatch[1]) * 3600 + parseInt(durMatch[2]) * 60 + parseInt(durMatch[3]) + parseInt(durMatch[4]) / 100;
            }

            const timeMatch = text.match(/time=(\d+):(\d+):(\d+)\.(\d+)/);
            if (timeMatch && duration > 0) {
              const current = parseInt(timeMatch[1]) * 3600 + parseInt(timeMatch[2]) * 60 + parseInt(timeMatch[3]) + parseInt(timeMatch[4]) / 100;
              const pct = Math.min((current / duration) * 100, 100);
              event.sender.send('progress', ((i + pct / 100) / count) * 100);
            }
          });

          const cleanup = () => { runningProcesses.delete(proc); };
          proc.on('close', (code) => {
            cleanup();
            if (cancelRequested) { resolve({ cancelled: true }); return; }
            if (code === 0) resolve();
            else reject(new Error(stderr.split('\n').filter(l => l).slice(-5).join('\n')));
          });

          proc.on('error', (err) => { cleanup(); reject(err); });
        });
      };

      if (isAggressive) {
        console.log(`[Vexa] Iteration ${i + 1}/${count} - Aggressive mode`);
        // ---- Aggressive mode (direct spawn) ----
        const args = ['-i', inputFixed];

        // Color mode: subtle or harmonious
        const colorMode = aggressiveOpts.colorMode || 'subtle';
        let hueShift, brightness, contrast, saturationVal, gammaVal;

        if (colorMode === 'subtle') {
          hueShift = Math.floor(Math.random() * 11) - 5;
          brightness = (Math.random() * 0.04 - 0.02).toFixed(3);
          contrast = (1 + Math.random() * 0.04 - 0.02).toFixed(3);
          saturationVal = (0.95 + Math.random() * 0.1).toFixed(3);
          gammaVal = (0.95 + Math.random() * 0.1).toFixed(3);
        } else {
          const harmoniousShifts = [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
          hueShift = harmoniousShifts[Math.floor(Math.random() * harmoniousShifts.length)] + Math.floor(Math.random() * 11) - 5;
          brightness = (Math.random() * 0.16 - 0.08).toFixed(3);
          contrast = (1 + Math.random() * 0.2 - 0.1).toFixed(3);
          saturationVal = (0.8 + Math.random() * 0.8).toFixed(3);
          gammaVal = (0.85 + Math.random() * 0.3).toFixed(3);
        }

        const hasOverlay = !!(aggressiveOpts.overlayImage && fs.existsSync(aggressiveOpts.overlayImage));
        const hasSpeed = aggressiveOpts.speed;
        const hasChromaKey = !!(aggressiveOpts.chromaKeyEnabled && aggressiveOpts.overlayImage);

        let vfParts = [];
        let afParts = [];

        if (aggressiveOpts.hflipEnabled) {
          vfParts.push('hflip');
        }

        if (aggressiveOpts.crop) {
          const cropPct = (0.92 + Math.random() * 0.06).toFixed(3);
          const rx = (Math.random() * (1 - parseFloat(cropPct))).toFixed(3);
          const ry = (Math.random() * (1 - parseFloat(cropPct))).toFixed(3);
          vfParts.push(`crop=iw*${cropPct}:ih*${cropPct}:iw*${rx}:ih*${ry}`);
          vfParts.push(`scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos`);
        }

        if (aggressiveOpts.resample) {
          const s = (0.85 + Math.random() * 0.3).toFixed(3);
          vfParts.push(`scale=trunc(iw*${s}/2)*2:trunc(ih*${s}/2)*2:flags=lanczos`);
        }

        if (aggressiveOpts.rotateEnabled) {
          const angle = ((Math.random() * 0.8 + 0.1) * (Math.random() > 0.5 ? 1 : -1) * Math.PI / 180).toFixed(6);
          vfParts.push(`rotate=${angle}:fillcolor=black`);
        }

        if (aggressiveOpts.tmixEnabled) {
          vfParts.push('tmix=frames=2');
        }

        if (aggressiveOpts.blurEnabled) {
          const amount = (Math.random() * 0.8 - 0.4).toFixed(1);
          vfParts.push(`unsharp=luma_msize_x=3:luma_msize_y=3:luma_amount=${amount}`);
        }

        if (aggressiveOpts.letterboxEnabled) {
          const border = Math.floor(Math.random() * 4 + 2);
          vfParts.push(`pad=iw+${border*2}:ih+${border*2}:${border}:${border}:color=black`);
          vfParts.push(`scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos`);
        }

        if (aggressiveOpts.noise) {
          const noiseAmt = Math.floor(Math.random() * 15 + 3);
          vfParts.push(`noise=alls=${noiseAmt}:allf=t+u`);
        }

        if (aggressiveOpts.shakeEnabled) {
          const shakeAmt = parseInt(aggressiveOpts.shakeAmount) || 3;
          const rx = Math.floor(Math.random() * (shakeAmt + 1));
          const ry = Math.floor(Math.random() * (shakeAmt + 1));
          vfParts.push(`crop=iw-${shakeAmt}:ih-${shakeAmt}:${rx}:${ry}`);
          vfParts.push(`scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos`);
        }

        vfParts.push(`hue=h=${hueShift}:s=${saturationVal}`);
        vfParts.push(`eq=brightness=${brightness}:contrast=${contrast}:gamma=${gammaVal}:saturation=${saturationVal}`);

        if (aggressiveOpts.pitchEnabled) {
          const pitch = (0.94 + Math.random() * 0.12).toFixed(3);
          afParts.push(`rubberband=pitch=${pitch}`);
        }

        if (aggressiveOpts.equalizerEnabled) {
          const freq = [60, 150, 400, 1000, 2500, 6000, 12000][Math.floor(Math.random() * 7)];
          const gain = (Math.random() * 4 - 2).toFixed(1);
          afParts.push(`equalizer=f=${freq}:width_type=h:width=${freq*0.3}:g=${gain}`);
        }

        let targetSampleRate = null;
        if (aggressiveOpts.samplerateEnabled) {
          const rates = [22050, 24000, 44100, 48000];
          targetSampleRate = rates[Math.floor(Math.random() * rates.length)];
        }

        const resFilter = getResolutionFilter(resolution);
        if (resFilter) vfParts.push(resFilter);
        const vfStr = vfParts.join(',');

        const fmtArgs = getFormatCodecArgs(outputPath, 23);

        if (hasOverlay) {
          args.push('-i', aggressiveOpts.overlayImage.replace(/\\/g, '/'));

          const overlaySize = parseInt(aggressiveOpts.overlaySize) || 15;
          const overlayTransparency = parseInt(aggressiveOpts.overlayTransparency) || 100;
          const overlayPosition = aggressiveOpts.overlayPosition || 'center';
          const overlayPeriodicity = aggressiveOpts.overlayPeriodicity || 'always';
          const overlayInterval = parseFloat(aggressiveOpts.overlayInterval) || 10;
          const overlayDuration = parseFloat(aggressiveOpts.overlayDuration) || 5;

          const alpha = Math.max(0, Math.min(1, overlayTransparency / 100)).toFixed(2);
          const overlayWidthPx = Math.floor((videoWidth > 0 ? videoWidth : 1920) * overlaySize / 100);

          const posMap = {
            'top-left': { x: '10', y: '10' },
            'top-center': { x: '(W-w)/2', y: '10' },
            'top-right': { x: 'W-w-10', y: '10' },
            'center-left': { x: '10', y: '(H-h)/2' },
            'center': { x: '(W-w)/2', y: '(H-h)/2' },
            'center-right': { x: 'W-w-10', y: '(H-h)/2' },
            'bottom-left': { x: '10', y: 'H-h-10' },
            'bottom-center': { x: '(W-w)/2', y: 'H-h-10' },
            'bottom-right': { x: 'W-w-10', y: 'H-h-10' },
          };
          const pos = posMap[overlayPosition] || posMap['center'];
          const posStr = `${pos.x}:${pos.y}`;

          let enableExpr = '';
          if (overlayPeriodicity === 'periodic') {
            enableExpr = `:enable='lt(mod(t,${overlayInterval}),${overlayDuration})'`;
          }

          // Chroma key filter chain
          let chromaKeyFilter = '';
          if (hasChromaKey) {
            const ckColor = aggressiveOpts.chromaKeyColor || '#00FF00';
            const ckSimilarity = parseFloat(aggressiveOpts.chromaKeySimilarity) || 0.1;
            const ckBlend = parseFloat(aggressiveOpts.chromaKeyBlend) || 0.0;
            const ckColorHex = ckColor.startsWith('#') ? '0x' + ckColor.slice(1) : '0x' + ckColor;
            chromaKeyFilter = `colorkey=color=${ckColorHex}:similarity=${ckSimilarity.toFixed(2)}:blend=${ckBlend.toFixed(2)},`;
          }

          const overlayFilter = `[1:v]scale=${overlayWidthPx}:-1,format=rgba,${chromaKeyFilter}colorchannelmixer=aa=${alpha}[ov];[vt][ov]overlay=${posStr}${enableExpr}[v]`;

          if (hasSpeed) {
            const speed = (0.92 + Math.random() * 0.16).toFixed(3);
            args.push('-filter_complex', `[0:v]${vfStr},setpts=${(1 / parseFloat(speed)).toFixed(3)}*PTS[vt];${overlayFilter}`);
            args.push(...fmtArgs, '-map', '[v]', '-map', '0:a?');
          } else {
            args.push('-filter_complex', `[0:v]${vfStr}[vt];${overlayFilter}`);
            args.push(...fmtArgs, '-map', '[v]', '-map', '0:a?');
          }
        } else {
          if (hasSpeed) {
            const speed = (0.92 + Math.random() * 0.16).toFixed(3);
            args.push('-vf', `${vfStr},setpts=${(1 / parseFloat(speed)).toFixed(3)}*PTS`);
          } else {
            args.push('-vf', vfStr);
          }
          args.push(...fmtArgs, '-map', '0:v?', '-map', '0:a?');
        }

        if (aggressiveOpts.fps) {
          const targetFps = [24, 25, 29.97, 30, 48, 50, 60][Math.floor(Math.random() * 7)];
          args.push('-r', String(targetFps));
        }

        if (aggressiveOpts.metadata) {
          args.push('-map_metadata', '-1', '-fflags', '+bitexact');
        }

        const audioVol = (0.97 + Math.random() * 0.06).toFixed(3);
        afParts.push(`volume=${audioVol}`);
        if (afParts.length > 0) args.push('-af', afParts.join(','));
        if (targetSampleRate) args.push('-ar', String(targetSampleRate));
        const audioBitrate = [96, 112, 128, 160, 192][Math.floor(Math.random() * 5)];
        const isWebm = path.extname(outputPath).toLowerCase() === '.webm';
        if (isWebm) {
          args.push('-c:a', 'libopus', '-b:a', `${audioBitrate}k`, '-y', outputPath);
        } else {
          args.push('-c:a', 'aac', '-b:a', `${audioBitrate}k`, '-y', outputPath);
        }

        const r = await runFFmpeg(args);
        if (r && r.cancelled) { cancelRequested = true; break; }

      } else {
        // ---- Standard mode (direct spawn) ----
        const seed = i + 1;
        const hueShift = Math.floor(Math.random() * 30 * seed / count);
        const brightness = (Math.random() * 0.04 - 0.02).toFixed(3);
        const contrast = (1 + Math.random() * 0.06 - 0.03).toFixed(3);
        const saturation = (0.95 + Math.random() * 0.1).toFixed(3);
        const vol = (0.95 + Math.random() * 0.1).toFixed(3);

        const resFilter = getResolutionFilter(resolution);
        let vf = `hue=h=${hueShift}:s=${saturation},eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}`;
        if (resFilter) vf = `${vf},${resFilter}`;

        const fmtArgs = getFormatCodecArgs(outputPath, 23);
        const args = [
          '-i', inputFixed,
          '-vf', vf,
          '-af', `volume=${vol}`,
          ...fmtArgs,
          '-y', outputPath,
        ];

        const r = await runFFmpeg(args);
        if (r && r.cancelled) { cancelRequested = true; break; }
      }

      results.push(outputPath.replace(/\//g, '\\'));
    } catch (err) {
      const errorMsg = `[${mode}] Iter ${i + 1}/${count}: ${err.message}`;
      console.error(errorMsg);
      errors.push({ index: i, error: err.message });
      event.sender.send('progress', ((i + 1) / count) * 100);
    }
  }

  return {
    success: errors.length === 0,
    paths: results,
    errors: errors,
    totalRequested: count,
    totalGenerated: results.length,
  };
});

ipcMain.handle('split-video', async (event, { inputPath, outputDir, resolution }) => {
  const ext = path.extname(inputPath);
  const baseName = path.basename(inputPath, ext);
  const inputFixed = inputPath.replace(/\\/g, '/');
  const outputDirFixed = outputDir.replace(/\\/g, '/');
  const resFilter = getResolutionFilter(resolution);
  fs.mkdirSync(outputDir, { recursive: true });

  const videoOutput = `${outputDirFixed}/${baseName}_video${ext}`;
  const audioOutput = `${outputDirFixed}/${baseName}_audio.wav`;

  const videoArgs = resFilter
    ? ['-i', inputFixed, '-an', '-vf', resFilter, '-preset', 'medium', '-crf', '23', '-y', videoOutput]
    : ['-i', inputFixed, '-an', '-c:v', 'copy', '-y', videoOutput];
  const result = await Promise.all([
    runSpawn(event, videoArgs),
    runSpawn(event, ['-i', inputFixed, '-vn', '-c:a', 'pcm_s16le', '-y', audioOutput]),
  ]);

  if (result.some(r => r && r.cancelled)) return { success: true, cancelled: true };
  return { success: true, videoPath: videoOutput.replace(/\//g, '\\'), audioPath: audioOutput.replace(/\//g, '\\') };
});

ipcMain.handle('audio-overlay', async (event, { inputPath, audioPath, outputDir, mode, startOffset, audioSegmentStart, audioSegmentDuration, resolution }) => {
  const ext = path.extname(inputPath);
  const baseName = path.basename(inputPath, ext);
  const inputFixed = inputPath.replace(/\\/g, '/');
  const audioFixed = audioPath.replace(/\\/g, '/');
  const outputDirFixed = outputDir.replace(/\\/g, '/');
  const outputPath = `${outputDirFixed}/${baseName}_with_audio${ext}`;
  const resFilter = getResolutionFilter(resolution);
  fs.mkdirSync(outputDir, { recursive: true });

  let effectiveMode = mode;
  if (mode === 'overlay') {
    try {
      const probeResult = await probeVideoInfo(inputPath);
      if (!probeResult.hasAudio) {
        console.log('[Vexa] No audio in video, switching overlay mode to replace');
        effectiveMode = 'replace';
      }
    } catch (_) {}
  }

  const hasSegment = audioSegmentStart > 0 || audioSegmentDuration > 0;
  const atrimParts = [];
  if (audioSegmentStart > 0) atrimParts.push(`start=${audioSegmentStart}`);
  if (audioSegmentDuration > 0) atrimParts.push(`duration=${audioSegmentDuration}`);
  const atrimFilter = hasSegment ? `atrim=${atrimParts.join(':')}` : '';
  const atrimSuffix = atrimFilter || '';
  const atrimPrefix = atrimFilter ? atrimFilter + ',' : '';

  const fmtCodecArgs = getFormatCodecArgs(outputPath, 23);
  const vc = resFilter ? fmtCodecArgs : ['-c:v', 'copy'];
  let args = ['-i', inputFixed, '-i', audioFixed];

  const buildFC = (fcStr) => {
    const extra = path.extname(outputPath).toLowerCase() === '.webm'
      ? [...vc, '-c:a', 'libopus']
      : [...vc, '-c:a', 'aac', '-b:a', '128k'];
    return [...args, '-filter_complex', fcStr, '-map', resFilter ? '[v]' : '0:v:0', '-map', '[a1]', '-shortest', ...extra, '-y', outputPath];
  };

  const audioSuffix = () => path.extname(outputPath).toLowerCase() === '.webm'
    ? ['-c:a', 'libopus']
    : ['-c:a', 'aac', '-b:a', '128k'];

  if (effectiveMode === 'replace') {
    if (startOffset > 0) {
      const delayMs = Math.round(startOffset * 1000);
      const fc = resFilter
        ? `[0:v]${resFilter}[v];[1:a]${atrimPrefix}adelay=${delayMs}|${delayMs}[a1]`
        : `[1:a]${atrimPrefix}adelay=${delayMs}|${delayMs}[a1]`;
      args = buildFC(fc);
    } else if (hasSegment) {
      const fc = resFilter
        ? `[0:v]${resFilter}[v];[1:a]${atrimSuffix}[a1]`
        : `[1:a]${atrimSuffix}[a1]`;
      args = buildFC(fc);
    } else {
      if (resFilter) args.push('-vf', resFilter);
      args.push('-map', '0:v:0', '-map', '1:a:0', '-shortest', ...vc, ...audioSuffix(), '-y', outputPath);
    }
  } else {
    const outa = '[outa]';
    if (startOffset > 0) {
      const delayMs = Math.round(startOffset * 1000);
      const fc = resFilter
        ? `[0:v]${resFilter}[v];[1:a]${atrimPrefix}adelay=${delayMs}|${delayMs}[a1];[0:a][a1]amix=inputs=2:duration=first${outa}`
        : `[1:a]${atrimPrefix}adelay=${delayMs}|${delayMs}[a1];[0:a][a1]amix=inputs=2:duration=first${outa}`;
      args = ['-i', inputFixed, '-i', audioFixed, '-filter_complex', fc, '-map', resFilter ? '[v]' : '0:v:0', '-map', outa, ...vc, ...audioSuffix(), '-y', outputPath];
    } else {
      const fc = resFilter
        ? `[0:v]${resFilter}[v];[1:a]${atrimSuffix}[aseg];[0:a][aseg]amix=inputs=2:duration=first${outa}`
        : `[1:a]${atrimSuffix}[aseg];[0:a][aseg]amix=inputs=2:duration=first${outa}`;
      args = ['-i', inputFixed, '-i', audioFixed, '-filter_complex', fc, '-map', resFilter ? '[v]' : '0:v:0', '-map', outa, ...vc, ...audioSuffix(), '-y', outputPath];
    }
  }

  const result = await runSpawn(event, args);
  if (result && result.cancelled) return { success: true, cancelled: true };
  return { success: true, path: outputPath.replace(/\//g, '\\') };
});

ipcMain.handle('trim-media', async (event, { inputPath, outputDir, startTime, endTime, type, resolution }) => {
  const ext = type === 'audio' ? '.wav' : path.extname(inputPath);
  const baseName = path.basename(inputPath, path.extname(inputPath));
  const inputFixed = inputPath.replace(/\\/g, '/');
  const outputDirFixed = outputDir.replace(/\\/g, '/');
  const outputPath = `${outputDirFixed}/${baseName}_trimmed${ext}`;
  const duration = endTime - startTime;
  const resFilter = getResolutionFilter(resolution);
  fs.mkdirSync(outputDir, { recursive: true });

  let args = ['-i', inputFixed, '-ss', String(startTime), '-t', String(duration)];
  if (type === 'audio') {
    args.push('-c:a', 'pcm_s16le', '-y', outputPath);
  } else {
    if (resFilter) args.push('-vf', resFilter);
    args.push(...getFormatCodecArgs(outputPath, 23), '-y', outputPath);
  }

  const result = await runSpawn(event, args);
  if (result && result.cancelled) return { success: true, cancelled: true };
  return { success: true, path: outputPath.replace(/\//g, '\\') };
});

ipcMain.handle('select-audio-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'Audio', extensions: ['mp3', 'wav', 'aac', 'flac', 'ogg', 'wma', 'm4a'] },
    ],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('select-files', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Video Files', extensions: ['mp4', 'avi', 'mkv', 'mov', 'wmv', 'flv', 'webm', 'm4v'] }],
  });
  return result.canceled ? null : result.filePaths;
});

ipcMain.handle('convert-media', async (event, { inputPath, outputDir, format, codec, quality, resolution }) => {
  const ext = path.extname(inputPath);
  const baseName = path.basename(inputPath, ext);
  const inputFixed = inputPath.replace(/\\/g, '/');
  const outputDirFixed = outputDir.replace(/\\/g, '/');
  const outputPath = `${outputDirFixed}/${baseName}.${format}`;
  const resFilter = getResolutionFilter(resolution);
  fs.mkdirSync(outputDir, { recursive: true });

  const crf = { high: '18', medium: '23', low: '28' }[quality] || '23';
  const hevcCrf = { high: '22', medium: '28', low: '34' }[quality] || '28';

  let args = ['-i', inputFixed];
  if (resFilter) args.push('-vf', resFilter);
  if (format === 'webm') {
    args.push('-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-cpu-used', '2', '-deadline', 'realtime', '-c:a', 'libopus', '-y', outputPath);
  } else if (codec === 'copy') {
    args.push('-c:v', 'copy', '-c:a', 'copy', '-y', outputPath);
  } else if (codec === 'h265') {
    args.push('-c:v', 'libx265', '-crf', hevcCrf, '-preset', 'medium', '-c:a', 'aac', '-b:a', '128k', '-y', outputPath);
  } else {
    args.push('-c:v', 'libx264', '-crf', crf, '-preset', 'medium', '-c:a', 'aac', '-b:a', '128k', '-y', outputPath);
  }

  const result = await runSpawn(event, args);
  if (result && result.cancelled) return { success: true, cancelled: true };
  return { success: true, path: outputPath.replace(/\//g, '\\') };
});

ipcMain.handle('merge-videos', async (event, { filePaths, outputPath, resolution, targetFormat }) => {
  const n = filePaths.length;
  if (n < 2) throw new Error('Need at least 2 files');

  const outputFixed = outputPath.replace(/\\/g, '/');

  // Probe first video for reference dimensions / fps
  let refInfo;
  try {
    refInfo = await probeVideoInfo(filePaths[0]);
  } catch (e) {
    refInfo = { width: 1920, height: 1080, fps: 30, hasAudio: false };
  }
  let refW = refInfo.width || 1920, refH = refInfo.height || 1080;
  const refFps = refInfo.fps || 30;

  // Apply resolution target
  if (resolution && resolution !== 'original') {
    const targetH = resolutionMap[resolution];
    if (targetH) {
      const aspect = refW / refH;
      refW = Math.round(targetH * aspect / 2) * 2;
      refH = targetH;
    }
  }

  // Determine output container
  let container = 'mp4';
  if (targetFormat && targetFormat !== 'auto') {
    container = targetFormat;
  }

  // Temp dir for processed files
  const tempDir = path.join(os.tmpdir(), `vexa_merge_${Date.now()}`);
  fs.mkdirSync(tempDir, { recursive: true });

  let cancelled = false;
  const tempFiles = [];

  try {
    // Step 1: Convert each input to a common intermediate format
    for (let i = 0; i < n; i++) {
      if (cancelRequested) { cancelled = true; break; }

      const inputFixed = filePaths[i].replace(/\\/g, '/');
      const tempPath = path.join(tempDir, `input_${i}.mp4`);
      tempFiles.push(tempPath);

      event.sender.send('progress', (i / n) * 100);

      // Probe current file
      let curInfo;
      try {
        curInfo = await probeVideoInfo(inputFixed);
      } catch (e) {
        curInfo = { width: refW, height: refH, fps: refFps, hasAudio: false };
      }

      // Scale to reference size with aspect ratio preservation + padding
      const scaleFilter = `scale=${refW}:${refH}:force_original_aspect_ratio=decrease,pad=${refW}:${refH}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${refFps}`;

      const convertArgs = ['-i', inputFixed];
      if (curInfo.hasAudio) {
        convertArgs.push('-vf', scaleFilter);
        convertArgs.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '18');
        convertArgs.push('-c:a', 'aac', '-b:a', '128k', '-ar', '44100');
      } else {
        convertArgs.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
        convertArgs.push('-filter_complex', `[0:v]${scaleFilter}[v]`);
        convertArgs.push('-map', '[v]', '-map', '1:a:0');
        convertArgs.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '18');
        convertArgs.push('-c:a', 'aac', '-b:a', '128k');
        convertArgs.push('-shortest');
      }
      convertArgs.push('-y', tempPath);

      const convResult = await runSpawn(event, convertArgs);
      if (convResult && convResult.cancelled) { cancelled = true; break; }
    }

    if (cancelled) return { success: true, cancelled: true };

    // Step 2: Concat the temp files (now all same codec)
    const tempList = path.join(tempDir, 'concat.txt');
    const listContent = tempFiles.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
    fs.writeFileSync(tempList, listContent, 'utf-8');

    event.sender.send('progress', 95);

    const concatArgs = ['-f', 'concat', '-safe', '0', '-i', tempList, '-c', 'copy', '-y', outputFixed];
    const concatResult = await runSpawn(event, concatArgs);
    if (concatResult && concatResult.cancelled) return { success: true, cancelled: true };

    return { success: true, path: outputPath };
  } finally {
    // Cleanup temp dir
    try {
      const entries = fs.readdirSync(tempDir);
      for (const e of entries) {
        try { fs.unlinkSync(path.join(tempDir, e)); } catch (_) {}
      }
      try { fs.rmdirSync(tempDir); } catch (_) {}
    } catch (_) {}
  }
});

ipcMain.handle('batch-process', async (event, { inputDir, outputDir, operation, params }) => {
  cancelRequested = false;
  const videoExts = ['.mp4', '.avi', '.mkv', '.mov', '.wmv', '.flv', '.webm', '.m4v'];
  const files = fs.readdirSync(inputDir).filter(f => videoExts.includes(path.extname(f).toLowerCase()));
  const results = { total: files.length, success: 0, failed: 0, errors: [] };
  fs.mkdirSync(outputDir, { recursive: true });

  for (let i = 0; i < files.length; i++) {
    if (cancelRequested) break;
    const file = files[i];
    const inputPath = path.join(inputDir, file).replace(/\\/g, '/');
    event.sender.send('batch-file', { current: i + 1, total: files.length, file });
    event.sender.send('progress', ((i) / Math.max(files.length, 1)) * 100);

    try {
      const baseName = path.basename(file, path.extname(file));
      const ext = path.extname(file);
      const resFilter = getResolutionFilter(params.resolution);

      if (operation === 'compress') {
        const mode = params.mode || 'compress-max';
        const isWebm = ext.toLowerCase() === '.webm';
        let outPath, args;
        if (mode === 'compress-max' || mode === 'compress-strong') {
          const crf = { 'compress-max': 20, 'compress-strong': 30 }[mode] || 23;
          outPath = `${outputDir.replace(/\\/g, '/')}/${baseName}_compressed${ext}`;
          args = ['-i', inputPath];
          if (resFilter) args.push('-vf', resFilter);
          if (isWebm) {
            args.push('-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-cpu-used', '2', '-deadline', 'realtime', '-c:a', 'libopus', '-y', outPath);
          } else {
            args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-c:a', 'aac', '-b:a', '128k', '-y', outPath);
          }
        } else if (mode === 'enhance-2x' || mode === 'enhance-4x') {
          const scaleFactor = mode === 'enhance-2x' ? 2 : 4;
          const suffix = mode === 'enhance-2x' ? '_enhanced_2x' : '_enhanced_4x';
          outPath = `${outputDir.replace(/\\/g, '/')}/${baseName}${suffix}${ext}`;
          let vf = `scale=iw*${scaleFactor}:ih*${scaleFactor}:flags=lanczos`;
          if (resFilter) vf = `${vf},${resFilter}`;
          args = ['-i', inputPath, '-vf', vf];
          if (isWebm) {
            args.push('-c:v', 'libvpx-vp9', '-crf', '25', '-b:v', '0', '-cpu-used', '2', '-deadline', 'realtime', '-c:a', 'libopus', '-y', outPath);
          } else {
            args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-c:a', 'aac', '-b:a', '128k', '-y', outPath);
          }
        }
        const r = await runSpawn(event, args);
        if (r && r.cancelled) break;
      } else if (operation === 'convert') {
        const fmt = params.format || 'mp4';
        const crf = { high: '18', medium: '23', low: '28' }[params.quality] || '23';
        const outPath = `${outputDir.replace(/\\/g, '/')}/${baseName}.${fmt}`;
        let args = ['-i', inputPath];
        if (resFilter) args.push('-vf', resFilter);
        if (fmt === 'webm') {
          args.push('-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-cpu-used', '2', '-deadline', 'realtime', '-c:a', 'libopus', '-y', outPath);
        } else if (params.codec === 'copy') {
          args.push('-c:v', 'copy', '-c:a', 'copy', '-y', outPath);
        } else if (params.codec === 'h265') {
          args.push('-c:v', 'libx265', '-crf', crf, '-preset', 'medium', '-c:a', 'aac', '-b:a', '128k', '-y', outPath);
        } else {
          args.push('-c:v', 'libx264', '-crf', crf, '-preset', 'medium', '-c:a', 'aac', '-b:a', '128k', '-y', outPath);
        }
        const r = await runSpawn(event, args);
        if (r && r.cancelled) break;
      }

      results.success++;
    } catch (err) {
      results.failed++;
      results.errors.push({ file, error: err.message });
    }
  }

  event.sender.send('progress', 100);
  return results;
});

ipcMain.handle('get-media-info', async (event, inputPath) => {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, metadata) => {
      if (err) reject(err);
      else {
        const videoStream = metadata.streams.find(s => s.codec_type === 'video');
        const audioStream = metadata.streams.find(s => s.codec_type === 'audio');
        resolve({
          duration: metadata.format.duration,
          width: videoStream?.width,
          height: videoStream?.height,
          videoCodec: videoStream?.codec_name,
          audioCodec: audioStream?.codec_name,
          fileSize: metadata.format.size,
          format: metadata.format.format_name,
        });
      }
  });
});
});
