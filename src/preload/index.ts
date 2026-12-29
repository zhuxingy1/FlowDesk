import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'

interface ClipboardEntry {
  id: string
  kind: 'text' | 'image' | 'files'
  text: string
  files: string[]
  imageDataUrl: string
  createdAt: number
  pinned: boolean
}

interface WindowState {
  mode: 'fullscreen' | 'window'
  bounds: { x: number; y: number; width: number; height: number } | null
  maximized: boolean
}

contextBridge.exposeInMainWorld('desktopShell', {
  listDesktop: () => ipcRenderer.invoke('desktop:list'),
  openDesktop: (name: string) => ipcRenderer.invoke('desktop:open', name),
  revealDesktop: (name: string) => ipcRenderer.invoke('desktop:reveal', name),
  openPath: (path: string) => ipcRenderer.invoke('desktop:open-path', path),
  revealPath: (path: string) => ipcRenderer.invoke('desktop:reveal-path', path),
  pickDesktopItems: (kind: 'file' | 'folder') => ipcRenderer.invoke('desktop:pick-items', kind),
  statCustomItems: (paths: string[]) => ipcRenderer.invoke('desktop:stat-custom', paths),
  getFileIcons: (paths: string[]) => ipcRenderer.invoke('desktop:get-icons', paths),
  addDroppedPaths: (paths: string[]) => ipcRenderer.invoke('desktop:add-paths', paths),
  getDroppedFilePath: (file: File) => webUtils.getPathForFile(file),
  getWindowState: () => ipcRenderer.invoke('window:get-state'),
  setWindowMode: (mode: 'fullscreen' | 'window') => ipcRenderer.invoke('window:set-mode', mode),
  toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  hideWindow: () => ipcRenderer.send('window:hide'),
  launchApp: (id: string) => ipcRenderer.invoke('desktop:launch', id),
  getAppearance: () => ipcRenderer.invoke('appearance:get'),
  setAppearance: (patch: { mode?: 'wallpaper' | 'color'; color?: string }) => ipcRenderer.invoke('appearance:set', patch),
  chooseWallpaper: () => ipcRenderer.invoke('appearance:choose-wallpaper'),
  resetWallpaper: () => ipcRenderer.invoke('appearance:reset-wallpaper'),
  getBottomInset: () => ipcRenderer.invoke('desktop:bottom-inset'),
  getHardwareMetrics: () => ipcRenderer.invoke('hardware:get-metrics'),
  getClipboardHistory: () => ipcRenderer.invoke('clipboard:get-history'),
  deleteClipboardEntry: (id: string) => ipcRenderer.invoke('clipboard:delete', id),
  toggleClipboardPin: (id: string) => ipcRenderer.invoke('clipboard:toggle-pin', id),
  clearClipboardHistory: () => ipcRenderer.invoke('clipboard:clear'),
  restoreClipboardEntries: (entries: ClipboardEntry[]) => ipcRenderer.invoke('clipboard:restore', entries),
  copyClipboardEntry: (id: string) => ipcRenderer.invoke('clipboard:copy', id),
  saveClipboardImage: (id: string) => ipcRenderer.invoke('clipboard:save-image', id),
  pasteClipboardEntry: (id: string) => ipcRenderer.invoke('clipboard:paste', id),
  onClipboardHistory: (callback: (entries: ClipboardEntry[]) => void) => {
    const listener = (_event: IpcRendererEvent, entries: ClipboardEntry[]) => callback(entries)
    ipcRenderer.on('clipboard:history', listener)
    return () => ipcRenderer.removeListener('clipboard:history', listener)
  },
  onClipboardStatus: (callback: (listening: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, listening: boolean) => callback(listening)
    ipcRenderer.on('clipboard:status', listener)
    return () => ipcRenderer.removeListener('clipboard:status', listener)
  },
  onClipboardToggle: (callback: (forceOpen: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, forceOpen: boolean) => callback(forceOpen)
    ipcRenderer.on('clipboard:toggle', listener)
    return () => ipcRenderer.removeListener('clipboard:toggle', listener)
  },
  onSwitchDesktop: (callback: (desktop: number) => void) => {
    const listener = (_event: IpcRendererEvent, desktop: number) => callback(desktop)
    ipcRenderer.on('desktop:switch', listener)
    return () => ipcRenderer.removeListener('desktop:switch', listener)
  },
  onWindowState: (callback: (state: WindowState) => void) => {
    const listener = (_event: IpcRendererEvent, state: WindowState) => callback(state)
    ipcRenderer.on('window:state', listener)
    return () => ipcRenderer.removeListener('window:state', listener)
  },
  minimize: () => ipcRenderer.send('desktop:minimize'),
  quit: () => ipcRenderer.send('desktop:quit')
})
