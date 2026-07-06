const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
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

  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'bin', folder, binName);
  }
  return path.join(__dirname, '..', '..', 'bin', folder, binName);
}

const ffmpegPath = getFfmpegPath();
ffmpeg.setFfmpegPath(ffmpegPath);

let mainWindow;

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

ipcMain.handle('select-output-dir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('compress-video', async (event, { inputPath, outputDir, quality }) => {
  const ext = path.extname(inputPath);
  const baseName = path.basename(inputPath, ext);
  const inputFixed = inputPath.replace(/\\/g, '/');
  const outputPath = `${outputDir.replace(/\\/g, '/')}/${baseName}_compressed${ext}`;

  return new Promise((resolve, reject) => {
    const crfMap = { low: 28, medium: 23, high: 18, ultra: 12 };
    const crf = crfMap[quality] || 23;

    ffmpeg(inputFixed)
      .outputOptions([
        `-crf ${crf}`,
        '-preset medium',
        '-c:a aac',
        '-b:a 128k',
        '-y',
      ])
      .on('progress', (progress) => {
        event.sender.send('progress', progress.percent || 0);
      })
      .on('end', () => resolve({ success: true, path: outputPath.replace(/\//g, '\\') }))
      .on('error', (err) => reject(err))
      .save(outputPath);
  });
});

ipcMain.handle('uniquify-video', async (event, { inputPath, outputDir, count, mode, aggressiveOpts }) => {
  const results = [];
  const errors = [];
  const ext = path.extname(inputPath);
  const baseName = path.basename(inputPath, ext);
  const inputFixed = inputPath.replace(/\\/g, '/');
  const outputDirFixed = outputDir.replace(/\\/g, '/');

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

          proc.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(stderr.split('\n').filter(l => l).slice(-5).join('\n')));
          });

          proc.on('error', (err) => reject(err));
        });
      };

      if (isAggressive) {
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

        let vfParts = [];

        if (aggressiveOpts.crop) {
          const cropPct = (0.92 + Math.random() * 0.06).toFixed(3);
          const rx = (Math.random() * (1 - parseFloat(cropPct))).toFixed(3);
          const ry = (Math.random() * (1 - parseFloat(cropPct))).toFixed(3);
          vfParts.push(`crop=iw*${cropPct}:ih*${cropPct}:iw*${rx}:ih*${ry}`);
          vfParts.push(`scale=iw:ih`);
        }

        if (aggressiveOpts.resample) {
          const s = (0.85 + Math.random() * 0.3).toFixed(3);
          vfParts.push(`scale=iw*${s}:ih*${s}:flags=lanczos`);
          vfParts.push(`scale=iw:ih`);
        }

        if (aggressiveOpts.noise) {
          const noiseAmt = Math.floor(Math.random() * 15 + 3);
          vfParts.push(`noise=alls=${noiseAmt}:allf=t+u`);
        }

        vfParts.push(`hue=h=${hueShift}:s=${saturationVal}`);
        vfParts.push(`eq=brightness=${brightness}:contrast=${contrast}:gamma=${gammaVal}:saturation=${saturationVal}`);

        const vfStr = vfParts.join(',');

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

          const overlayFilter = `[1:v]scale=${overlayWidthPx}:-1,format=rgba,colorchannelmixer=aa=${alpha}[ov];[vt][ov]overlay=${posStr}${enableExpr}[v]`;

          if (hasSpeed) {
            const speed = (0.92 + Math.random() * 0.16).toFixed(3);
            args.push('-filter_complex', `[0:v]${vfStr},setpts=${(1 / parseFloat(speed)).toFixed(3)}*PTS[vt];${overlayFilter};[0:a]atempo=${speed}[a]`);
            args.push('-map', '[v]', '-map', '[a]');
          } else {
            args.push('-filter_complex', `[0:v]${vfStr}[vt];${overlayFilter}`);
            args.push('-map', '[v]', '-map', '0:a');
          }
        } else if (hasSpeed) {
          const speed = (0.92 + Math.random() * 0.16).toFixed(3);
          args.push('-vf', `${vfStr},setpts=${(1 / parseFloat(speed)).toFixed(3)}*PTS`);
          args.push('-af', `volume=${(0.85 + Math.random() * 0.3).toFixed(3)},atempo=${speed}`);
        } else {
          args.push('-vf', vfStr);
          args.push('-af', `volume=${(0.85 + Math.random() * 0.3).toFixed(3)}`);
        }

        if (aggressiveOpts.fps) {
          const targetFps = [24, 25, 29.97, 30, 48, 50, 60][Math.floor(Math.random() * 7)];
          args.push('-r', String(targetFps));
        }

        if (aggressiveOpts.metadata) {
          args.push('-map_metadata', '-1', '-fflags', '+bitexact');
        }

        const audioBitrate = [96, 112, 128, 160, 192][Math.floor(Math.random() * 5)];
        args.push('-c:a', 'aac', '-b:a', `${audioBitrate}k`, '-y', outputPath);

        await runFFmpeg(args);

      } else {
        // ---- Standard mode (fluent-ffmpeg) ----
        await new Promise((resolve, reject) => {
          const seed = i + 1;
          const hueShift = Math.floor(Math.random() * 30 * seed / count);
          const brightness = (Math.random() * 0.04 - 0.02).toFixed(3);
          const contrast = (1 + Math.random() * 0.06 - 0.03).toFixed(3);
          const saturation = (0.95 + Math.random() * 0.1).toFixed(3);
          const vol = (0.95 + Math.random() * 0.1).toFixed(3);

          const vf = `hue=h=${hueShift}:s=${saturation},eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}`;

          ffmpeg(inputFixed)
            .outputOptions(['-vf', vf, '-af', `volume=${vol}`, '-c:a', 'aac', '-b:a', '128k', '-y'])
            .on('progress', (progress) => {
              event.sender.send('progress', ((i + (progress.percent || 0) / 100) / count) * 100);
            })
            .on('end', () => resolve())
            .on('error', (err) => reject(err))
            .save(outputPath);
        });
      }

      results.push(outputPath.replace(/\//g, '\\'));
    } catch (err) {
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

ipcMain.handle('split-video', async (event, { inputPath, outputDir }) => {
  const ext = path.extname(inputPath);
  const baseName = path.basename(inputPath, ext);
  const inputFixed = inputPath.replace(/\\/g, '/');
  const outputDirFixed = outputDir.replace(/\\/g, '/');

  const videoOutput = `${outputDirFixed}/${baseName}_video${ext}`;
  const audioOutput = `${outputDirFixed}/${baseName}_audio.wav`;

  await Promise.all([
    new Promise((resolve, reject) => {
      ffmpeg(inputFixed)
        .outputOptions(['-an', '-c:v copy', '-y'])
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .save(videoOutput);
    }),
    new Promise((resolve, reject) => {
      ffmpeg(inputFixed)
        .outputOptions(['-vn', '-acodec pcm_s16le', '-y'])
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .save(audioOutput);
    }),
  ]);

  return {
    success: true,
    videoPath: videoOutput.replace(/\//g, '\\'),
    audioPath: audioOutput.replace(/\//g, '\\'),
  };
});

ipcMain.handle('trim-media', async (event, { inputPath, outputDir, startTime, endTime, type }) => {
  const ext = type === 'audio' ? '.wav' : path.extname(inputPath);
  const baseName = path.basename(inputPath, path.extname(inputPath));
  const inputFixed = inputPath.replace(/\\/g, '/');
  const outputPath = `${outputDir.replace(/\\/g, '/')}/${baseName}_trimmed${ext}`;

  const duration = endTime - startTime;

  return new Promise((resolve, reject) => {
    ffmpeg(inputFixed)
      .setStartTime(startTime)
      .setDuration(duration)
      .outputOptions(type === 'audio' ? ['-acodec pcm_s16le', '-y'] : ['-c:v libx264', '-c:a aac', '-b:a 128k', '-y'])
      .on('progress', (progress) => {
        event.sender.send('progress', progress.percent || 0);
      })
      .on('end', () => resolve({ success: true, path: outputPath.replace(/\//g, '\\') }))
      .on('error', (err) => reject(err))
      .save(outputPath);
  });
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
