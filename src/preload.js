const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  selectFile: () => ipcRenderer.invoke('select-file'),
  selectVideoFile: () => ipcRenderer.invoke('select-video-file'),
  selectImageFile: () => ipcRenderer.invoke('select-image-file'),
  selectOverlayFile: () => ipcRenderer.invoke('select-overlay-file'),
  selectAudioFile: () => ipcRenderer.invoke('select-audio-file'),
  selectOutputDir: () => ipcRenderer.invoke('select-output-dir'),
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  selectFiles: () => ipcRenderer.invoke('select-files'),
  compressVideo: (data) => ipcRenderer.invoke('compress-video', data),
  uniquifyVideo: (data) => ipcRenderer.invoke('uniquify-video', data),
  splitVideo: (data) => ipcRenderer.invoke('split-video', data),
  trimMedia: (data) => ipcRenderer.invoke('trim-media', data),
  convertMedia: (data) => ipcRenderer.invoke('convert-media', data),
  mergeVideos: (data) => ipcRenderer.invoke('merge-videos', data),
  batchProcess: (data) => ipcRenderer.invoke('batch-process', data),
  audioOverlay: (data) => ipcRenderer.invoke('audio-overlay', data),
  getMediaInfo: (path) => ipcRenderer.invoke('get-media-info', path),
  cancelTask: () => ipcRenderer.invoke('cancel-task'),
  onProgress: (callback) => ipcRenderer.on('progress', (event, value) => callback(value)),
  onBatchFile: (callback) => ipcRenderer.on('batch-file', (event, value) => callback(value)),
});
