const { contextBridge, ipcRenderer } = require('electron')

// 前端据此判断自己运行在桌面客户端中（见 frontend/src/services/api.js isClientApp）
contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  isClient: true,
  // 主题：light | dark | system，同步到原生窗口（标题栏/底色）
  setTheme: (mode) => ipcRenderer.send('theme:set', mode),
})
