/// <reference types="vite/client" />

interface DesktopItem {
  id: string
  name: string
  kind: 'folder' | 'image' | 'link' | 'file'
  extension: string
  path: string
  modifiedAt: number
}

interface AppearanceInfo {
  mode: 'wallpaper' | 'color'
  color: string
  customWallpaperPath: string | null
  wallpaperPath: string | null
  wallpaperSource: 'system' | 'custom'
}

interface ClipboardEntry {
  id: string
  kind: 'text' | 'image' | 'files'
  text: string
  files: string[]
  imageDataUrl: string
  createdAt: number
  pinned: boolean
}

interface HardwareMetrics {
  cpu: {
    name: string
    usage: number | null
    temperature: number | null
    power: number | null
  }
  gpu: {
    name: string
    usage: number | null
    temperature: number | null
    power: number | null
  }
  updatedAt: number
}

interface WindowState {
  mode: 'fullscreen' | 'window'
  bounds: { x: number; y: number; width: number; height: number } | null
  maximized: boolean
}

interface Window {
  desktopShell?: {
    listDesktop: () => Promise<DesktopItem[]>
    openDesktop: (name: string) => Promise<boolean>
    revealDesktop: (name: string) => Promise<boolean>
    openPath: (path: string) => Promise<boolean>
    revealPath: (path: string) => Promise<boolean>
    pickDesktopItems: (kind: 'file' | 'folder') => Promise<DesktopItem[]>
    statCustomItems: (paths: string[]) => Promise<DesktopItem[]>
    getFileIcons: (paths: string[]) => Promise<Record<string, string>>
    addDroppedPaths: (paths: string[]) => Promise<DesktopItem[]>
    getDroppedFilePath: (file: File) => string
    getWindowState: () => Promise<WindowState>
    setWindowMode: (mode: 'fullscreen' | 'window') => Promise<WindowState>
    toggleMaximize: () => Promise<void>
    hideWindow: () => void
    launchApp: (id: string) => Promise<boolean>
    getAppearance: () => Promise<AppearanceInfo>
    setAppearance: (patch: { mode?: 'wallpaper' | 'color'; color?: string }) => Promise<AppearanceInfo>
    chooseWallpaper: () => Promise<AppearanceInfo>
    resetWallpaper: () => Promise<AppearanceInfo>
    getBottomInset: () => Promise<number>
    getHardwareMetrics: () => Promise<HardwareMetrics>
    getClipboardHistory: () => Promise<ClipboardEntry[]>
    deleteClipboardEntry: (id: string) => Promise<ClipboardEntry[]>
    toggleClipboardPin: (id: string) => Promise<ClipboardEntry[]>
    clearClipboardHistory: () => Promise<ClipboardEntry[]>
    restoreClipboardEntries: (entries: ClipboardEntry[]) => Promise<ClipboardEntry[]>
    copyClipboardEntry: (id: string) => Promise<boolean>
    saveClipboardImage: (id: string) => Promise<string | null>
    pasteClipboardEntry: (id: string) => Promise<boolean>
    onClipboardHistory: (callback: (entries: ClipboardEntry[]) => void) => () => void
    onClipboardStatus: (callback: (listening: boolean) => void) => () => void
    onClipboardToggle: (callback: (forceOpen: boolean) => void) => () => void
    onSwitchDesktop: (callback: (desktop: number) => void) => () => void
    onWindowState: (callback: (state: WindowState) => void) => () => void
    minimize: () => void
    quit: () => void
  }
}
