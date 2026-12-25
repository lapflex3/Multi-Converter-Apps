const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('repoToExeDesktop', {
  isElectron: true,
  selectFolder: () => ipcRenderer.invoke('dialog:selectFolder'),
  selectIcon: () => ipcRenderer.invoke('dialog:selectIcon'),
  selectZip: () => ipcRenderer.invoke('dialog:selectZip'),
  openOutputFolder: (targetPath) => ipcRenderer.invoke('shell:openOutputFolder', targetPath),
  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  runLocalBuild: (payload) => ipcRenderer.invoke('build:runLocalCommand', payload),
  cancelLocalBuild: (buildId) => ipcRenderer.invoke('build:cancelLocal', buildId),
  onBuildLog: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('build:log', listener);
    return () => ipcRenderer.removeListener('build:log', listener);
  },
});
