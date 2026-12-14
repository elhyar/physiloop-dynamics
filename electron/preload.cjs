const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('physiloopDesktop', {
  isDesktop: true,
  getProjectFolderPath: () => ipcRenderer.invoke('physiloop:get-project-folder'),
  openProjectFolder: () => ipcRenderer.invoke('physiloop:open-project-folder'),
  saveExportedArtifacts: (payload) =>
    ipcRenderer.invoke('physiloop:save-exported-artifacts', payload),
});
