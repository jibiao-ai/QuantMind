const { contextBridge } = require('electron')

// 前端据此判断自己运行在桌面客户端中（见 frontend/src/services/api.js isClientApp）
contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  isClient: true,
})
