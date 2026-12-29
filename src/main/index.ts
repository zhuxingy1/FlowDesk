import { app, BrowserWindow, dialog, globalShortcut, ipcMain, nativeImage, protocol, screen, shell } from 'electron'
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  clearClipboardHistory,
  copyClipboardEntry,
  deleteClipboardEntry,
  getClipboardHistory,
  initClipboard,
  pasteClipboardEntry,
  restoreClipboardEntries,
  saveClipboardImage,
  stopClipboard,
  toggleClipboardPin
} from './clipboard'
import { getWindowsShellIcons } from './windows-icons'
import { getHardwareMetrics } from './hardware'

interface DesktopItem {
  id: string
  name: string
  kind: 'folder' | 'image' | 'link' | 'file'
  extension: string
  path: string
  modifiedAt: number
}

interface AppearanceSettings {
  mode: 'wallpaper' | 'color'
  color: string
  customWallpaperPath: string | null
}

interface AppearanceInfo extends AppearanceSettings {
  wallpaperPath: string | null
  wallpaperSource: 'system' | 'custom'
}

type WindowMode = 'fullscreen' | 'window'

interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

interface WindowState {
  mode: WindowMode
  bounds: WindowBounds | null
  maximized: boolean
}

const execFileAsync = promisify(execFile)
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif'])
const fileIconCache = new Map<string, string>()
let mainWindow: BrowserWindow | null = null
let appearance: AppearanceSettings = { mode: 'wallpaper', color: '#111217', customWallpaperPath: null }
let windowState: WindowState = { mode: 'fullscreen', bounds: null, maximized: false }
let windowSaveTimer: NodeJS.Timeout | undefined
let windowSaveQueue: Promise<void> = Promise.resolve()

app.setName('FlowDesk')
app.setPath('userData', join(app.getPath('appData'), 'FlowDesk'))
const appearanceFile = join(app.getPath('userData'), 'appearance.json')
const windowStateFile = join(app.getPath('userData'), 'window-state.json')
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
])

const gotSingleInstanceLock = app.requestSingleInstanceLock()

function desktopPath() {
  return app.getPath('desktop')
}

function resolveDesktopItem(name: string) {
  if (!name || basename(name) !== name) throw new Error('Invalid desktop item')
  return join(desktopPath(), name)
}

function describeDesktopItem(id: string, name: string, path: string, isDirectory: boolean, modifiedAt = 0): DesktopItem {
  const extension = isDirectory ? '' : extname(name).toLowerCase()
  const kind: DesktopItem['kind'] = isDirectory
    ? 'folder'
    : extension === '.lnk' || extension === '.url'
      ? 'link'
      : imageExtensions.has(extension)
        ? 'image'
        : 'file'
  return { id, name, kind, extension, path, modifiedAt }
}

async function listDesktopItems(): Promise<DesktopItem[]> {
  const entries = await fs.readdir(desktopPath(), { withFileTypes: true })
  const items = await Promise.all(entries
    .filter((entry) => entry.name !== 'desktop.ini')
    .map(async (entry) => {
      const path = join(desktopPath(), entry.name)
      try {
        const stats = await fs.stat(path)
        return describeDesktopItem(`desktop:${entry.name}`, entry.name, path, stats.isDirectory(), stats.mtimeMs)
      } catch {
        return describeDesktopItem(`desktop:${entry.name}`, entry.name, path, entry.isDirectory())
      }
    }))
  return items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
}

async function statCustomItems(paths: string[]): Promise<DesktopItem[]> {
  if (!Array.isArray(paths)) return []
  const items = await Promise.all(paths.slice(0, 500).filter((path): path is string => typeof path === 'string').map(async (path) => {
    try {
      const stats = await fs.stat(path)
      return describeDesktopItem(`custom:${path}`, basename(path), path, stats.isDirectory(), stats.mtimeMs)
    } catch {
      return null
    }
  }))
  return items.filter((item): item is DesktopItem => item !== null)
}

async function getFileIcons(paths: unknown): Promise<Record<string, string>> {
  if (!Array.isArray(paths)) return {}
  const unique = [...new Set(paths.filter((path): path is string => typeof path === 'string' && path.length > 0))].slice(0, 500)
  const missing = unique.filter((path) => !fileIconCache.has(path))
  for (const path of missing) {
    if (!imageExtensions.has(extname(path).toLowerCase())) continue
    try {
      const image = nativeImage.createFromPath(path)
      if (image.isEmpty()) continue
      const { width, height } = image.getSize()
      if (width <= 0 || height <= 0) continue
      const scale = Math.min(1, 160 / width, 160 / height)
      const preview = image.resize({
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
        quality: 'best'
      })
      fileIconCache.set(path, preview.toDataURL())
    } catch {
      continue
    }
  }
  const unresolved = missing.filter((path) => !fileIconCache.has(path))
  if (process.platform === 'win32' && unresolved.length > 0) {
    const shellIcons = await getWindowsShellIcons(unresolved)
    for (const [path, icon] of Object.entries(shellIcons)) fileIconCache.set(path, icon)
  }
  const fallback = missing.filter((path) => !fileIconCache.has(path))
  for (let index = 0; index < fallback.length; index += 8) {
    const chunk = fallback.slice(index, index + 8)
    await Promise.all(chunk.map(async (path) => {
      try {
        const icon = await app.getFileIcon(path, { size: 'large' })
        if (icon.isEmpty()) return
        fileIconCache.set(path, icon.toDataURL())
      } catch {
        return
      }
    }))
  }
  while (fileIconCache.size > 500) {
    const oldest = fileIconCache.keys().next().value
    if (!oldest) break
    fileIconCache.delete(oldest)
  }
  return Object.fromEntries(unique.flatMap((path) => {
    const icon = fileIconCache.get(path)
    return icon ? [[path, icon]] : []
  }))
}

async function loadAppearance() {
  try {
    const stored = JSON.parse(await fs.readFile(appearanceFile, 'utf8'))
    if (stored.mode === 'wallpaper' || stored.mode === 'color') appearance.mode = stored.mode
    if (typeof stored.color === 'string' && /^#[0-9a-f]{6}$/i.test(stored.color)) appearance.color = stored.color
    if (typeof stored.customWallpaperPath === 'string' && imageExtensions.has(extname(stored.customWallpaperPath).toLowerCase())) {
      appearance.customWallpaperPath = stored.customWallpaperPath
    }
  } catch {
    appearance = { mode: 'wallpaper', color: '#111217', customWallpaperPath: null }
  }
}

async function saveAppearance() {
  await fs.writeFile(appearanceFile, JSON.stringify(appearance), 'utf8')
}

async function getSystemWallpaperPath() {
  let registeredPath: string | null = null
  try {
    const { stdout } = await execFileAsync(
      'reg.exe',
      ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'Wallpaper'],
      { windowsHide: true, encoding: 'buffer' }
    )
    const buffer = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
    const output = buffer.includes(0)
      ? buffer.toString('utf16le').replace(/^\uFEFF/, '')
      : buffer.toString('utf8')
    registeredPath = output.match(/Wallpaper\s+REG_SZ\s+(.+)/i)?.[1].trim() || null
  } catch {
    registeredPath = null
  }

  const themesDirectory = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Themes')
  const candidates = [registeredPath, join(themesDirectory, 'TranscodedWallpaper')]
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      await fs.access(candidate)
      return candidate
    } catch {
      continue
    }
  }
  return null
}

async function getCurrentWallpaper(): Promise<{ wallpaperPath: string | null; wallpaperSource: 'system' | 'custom' }> {
  if (appearance.customWallpaperPath) {
    try {
      await fs.access(appearance.customWallpaperPath)
      return { wallpaperPath: appearance.customWallpaperPath, wallpaperSource: 'custom' }
    } catch {
      appearance.customWallpaperPath = null
    }
  }
  try {
    return { wallpaperPath: await getSystemWallpaperPath(), wallpaperSource: 'system' }
  } catch {
    return { wallpaperPath: null, wallpaperSource: 'system' }
  }
}

async function getAppearance(): Promise<AppearanceInfo> {
  return { ...appearance, ...(await getCurrentWallpaper()) }
}

async function setAppearance(patch: Partial<Pick<AppearanceSettings, 'mode' | 'color'>>): Promise<AppearanceInfo> {
  if (!patch || typeof patch !== 'object') throw new Error('Invalid appearance')
  if (patch.mode !== undefined && patch.mode !== 'wallpaper' && patch.mode !== 'color') throw new Error('Invalid background mode')
  if (patch.color !== undefined && !/^#[0-9a-f]{6}$/i.test(patch.color)) throw new Error('Invalid background color')
  appearance = {
    mode: patch.mode ?? appearance.mode,
    color: patch.color ?? appearance.color,
    customWallpaperPath: appearance.customWallpaperPath
  }
  await saveAppearance()
  return getAppearance()
}

async function chooseWallpaper(): Promise<AppearanceInfo> {
  if (!mainWindow) return getAppearance()
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择背景壁纸',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: [...imageExtensions].map((extension) => extension.slice(1)) }]
  })
  if (result.canceled || !result.filePaths[0]) return getAppearance()
  const selected = result.filePaths[0]
  if (!imageExtensions.has(extname(selected).toLowerCase())) throw new Error('Unsupported image')
  appearance = { ...appearance, mode: 'wallpaper', customWallpaperPath: selected }
  await saveAppearance()
  return getAppearance()
}

async function resetWallpaper(): Promise<AppearanceInfo> {
  appearance = { ...appearance, mode: 'wallpaper', customWallpaperPath: null }
  await saveAppearance()
  return getAppearance()
}

async function pickDesktopItems(kind: 'file' | 'folder'): Promise<DesktopItem[]> {
  if (!mainWindow) return []
  if (kind !== 'file' && kind !== 'folder') throw new Error('Invalid item kind')
  const result = await dialog.showOpenDialog(mainWindow, {
    title: kind === 'file' ? '添加文件图标' : '添加文件夹图标',
    properties: [kind === 'file' ? 'openFile' : 'openDirectory', 'multiSelections', 'dontAddToRecent']
  })
  if (result.canceled) return []
  const items = await Promise.all(result.filePaths.map(async (path) => {
    try {
      const stats = await fs.stat(path)
      return describeDesktopItem(`custom:${path}`, basename(path), path, stats.isDirectory(), stats.mtimeMs)
    } catch {
      return null
    }
  }))
  return items.filter((item): item is DesktopItem => item !== null)
}

async function openLocalPath(path: string) {
  if (!path || typeof path !== 'string') return false
  try {
    const stats = await fs.stat(path)
    if (!stats.isFile() && !stats.isDirectory()) return false
    mainWindow?.setAlwaysOnTop(false)
    const error = await shell.openPath(path)
    return !error
  } catch {
    return false
  }
}

async function launchApp(id: string) {
  const windowsDir = process.env.WINDIR || 'C:\\Windows'
  const edgeCandidates = [
    join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ]
  const targets: Record<string, string[]> = {
    explorer: [join(windowsDir, 'explorer.exe')],
    terminal: [join(windowsDir, 'System32', 'wt.exe'), join(windowsDir, 'System32', 'cmd.exe')],
    notepad: [join(windowsDir, 'notepad.exe')]
  }

  const candidates = id === 'edge' ? edgeCandidates : targets[id]
  if (!candidates) return false
  mainWindow?.setAlwaysOnTop(false)
  for (const candidate of candidates) {
    try {
      await fs.access(candidate)
    } catch {
      continue
    }
    const error = await shell.openPath(candidate)
    if (!error) return true
  }
  return false
}

function getBottomInset() {
  const display = screen.getPrimaryDisplay()
  return Math.max(0, display.bounds.y + display.bounds.height - (display.workArea.y + display.workArea.height))
}

function clampWindowBounds(bounds: WindowBounds): WindowBounds {
  const display = screen.getDisplayMatching(bounds)
  const workArea = display.workArea
  const width = Math.round(Math.max(640, Math.min(bounds.width, workArea.width)))
  const height = Math.round(Math.max(480, Math.min(bounds.height, workArea.height)))
  return {
    width,
    height,
    x: Math.round(Math.max(workArea.x, Math.min(bounds.x, workArea.x + workArea.width - width))),
    y: Math.round(Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - height)))
  }
}

function defaultWindowBounds(): WindowBounds {
  const workArea = screen.getPrimaryDisplay().workArea
  const width = Math.min(1080, workArea.width)
  const height = Math.min(720, workArea.height)
  return {
    width,
    height,
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2)
  }
}

async function loadWindowState() {
  try {
    const stored = JSON.parse(await fs.readFile(windowStateFile, 'utf8')) as Partial<WindowState>
    if (stored.mode === 'fullscreen' || stored.mode === 'window') windowState.mode = stored.mode
    windowState.maximized = stored.mode === 'window' && stored.maximized === true
    if (stored.bounds && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(stored.bounds?.[key as keyof WindowBounds]))) {
      windowState.bounds = clampWindowBounds(stored.bounds as WindowBounds)
    }
  } catch {
    windowState = { mode: 'fullscreen', bounds: null, maximized: false }
  }
}

function saveWindowState() {
  const snapshot = JSON.stringify(windowState)
  const temporaryFile = `${windowStateFile}.tmp`
  windowSaveQueue = windowSaveQueue.then(async () => {
    await fs.writeFile(temporaryFile, snapshot, 'utf8')
    await fs.rename(temporaryFile, windowStateFile)
  }).catch(() => undefined)
}

function queueWindowStateSave() {
  clearTimeout(windowSaveTimer)
  windowSaveTimer = setTimeout(saveWindowState, 250)
}

function sendWindowState(window: BrowserWindow | null = mainWindow) {
  if (!window || window.isDestroyed()) return
  window.webContents.send('window:state', windowState)
}

function rememberWindowBounds(window: BrowserWindow) {
  if (windowState.mode !== 'window' || window.isMaximized()) return
  windowState.bounds = clampWindowBounds(window.getBounds())
  queueWindowStateSave()
}

function setWindowMode(mode: WindowMode) {
  const window = mainWindow
  if (!window || window.isDestroyed() || (mode !== 'fullscreen' && mode !== 'window')) return windowState
  if (mode === 'window') {
    if (windowState.mode === 'fullscreen') windowState.bounds = windowState.bounds || defaultWindowBounds()
    windowState.mode = 'window'
    window.setAlwaysOnTop(false)
    window.setSkipTaskbar(false)
    window.setResizable(true)
    window.setMovable(true)
    window.setMaximizable(true)
    window.setMinimumSize(640, 480)
    window.setBounds(clampWindowBounds(windowState.bounds || defaultWindowBounds()))
    if (windowState.maximized) window.maximize()
  } else {
    if (windowState.mode === 'window' && !window.isMaximized()) windowState.bounds = clampWindowBounds(window.getBounds())
    windowState.mode = 'fullscreen'
    windowState.maximized = false
    if (window.isMaximized()) window.unmaximize()
    window.setSkipTaskbar(true)
    window.setResizable(false)
    window.setMovable(false)
    window.setMaximizable(false)
    window.setAlwaysOnTop(true)
    window.setBounds(screen.getPrimaryDisplay().bounds)
    window.moveTop()
  }
  queueWindowStateSave()
  sendWindowState(window)
  return windowState
}

function toggleMaximize() {
  if (!mainWindow || mainWindow.isDestroyed() || windowState.mode !== 'window') return
  if (mainWindow.isMaximized()) mainWindow.unmaximize()
  else mainWindow.maximize()
}

function focusWindow(window: BrowserWindow) {
  if (window.isMinimized()) window.restore()
  window.setAlwaysOnTop(true)
  window.show()
  window.moveTop()
  setTimeout(() => {
    if (window.isDestroyed()) return
    window.moveTop()
    window.focus()
  }, 200)
}

function toggleDesktop() {
  if (!mainWindow) {
    createWindow()
    return
  }
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.setAlwaysOnTop(false)
    mainWindow.hide()
    return
  }
  focusWindow(mainWindow)
}

function createWindow() {
  const display = screen.getPrimaryDisplay()
  const initialBounds = windowState.mode === 'window'
    ? clampWindowBounds(windowState.bounds || defaultWindowBounds())
    : display.bounds
  const window = new BrowserWindow({
    icon: join(__dirname, '../../assets/flowdesk-icon.png'),
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    frame: false,
    show: false,
    skipTaskbar: windowState.mode !== 'window',
    alwaysOnTop: windowState.mode === 'fullscreen',
    resizable: windowState.mode === 'window',
    movable: windowState.mode === 'window',
    minimizable: true,
    maximizable: windowState.mode === 'window',
    backgroundColor: '#101014',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow = window
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })
  window.on('ready-to-show', () => {
    if (windowState.mode === 'window') {
      window.setBounds(clampWindowBounds(windowState.bounds || defaultWindowBounds()))
      if (windowState.maximized) window.maximize()
    } else {
      window.setBounds(display.bounds)
    }
    window.show()
    if (windowState.mode === 'fullscreen') {
      // 重新应用一次全屏 bounds：首次 show 时 Windows 会按不可见边框裁掉底部约 8px，
      // 导致屏幕最底下露出一条任务栏/桌面。
      window.setAlwaysOnTop(true)
      window.setBounds(display.bounds)
    }
    window.moveTop()
    window.focus()
    sendWindowState(window)
  })
  window.on('focus', () => {
    if (windowState.mode !== 'fullscreen') return
    window.setAlwaysOnTop(true)
    window.setBounds(screen.getPrimaryDisplay().bounds)
  })
  window.on('blur', () => window.setAlwaysOnTop(false))
  window.on('move', () => rememberWindowBounds(window))
  window.on('resize', () => rememberWindowBounds(window))
  window.on('maximize', () => {
    windowState.maximized = windowState.mode === 'window'
    queueWindowStateSave()
    sendWindowState(window)
  })
  window.on('unmaximize', () => {
    windowState.maximized = false
    rememberWindowBounds(window)
    sendWindowState(window)
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (rendererUrl) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) {
      createWindow()
      return
    }
    focusWindow(mainWindow)
  })

  ipcMain.handle('desktop:list', listDesktopItems)
  ipcMain.handle('desktop:open', (_, name: string) => openLocalPath(resolveDesktopItem(name)))
  ipcMain.handle('desktop:reveal', (_, name: string) => {
    try {
      shell.showItemInFolder(resolveDesktopItem(name))
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('desktop:open-path', (_, path: string) => openLocalPath(path))
  ipcMain.handle('desktop:reveal-path', (_, path: string) => {
    try {
      if (!path || typeof path !== 'string') return false
      shell.showItemInFolder(path)
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('desktop:launch', (_, id: string) => launchApp(id))
  ipcMain.handle('desktop:pick-items', (_, kind: 'file' | 'folder') => pickDesktopItems(kind))
  ipcMain.handle('desktop:stat-custom', (_, paths: string[]) => statCustomItems(paths))
  ipcMain.handle('desktop:get-icons', (_, paths: unknown) => getFileIcons(paths))
  ipcMain.handle('desktop:add-paths', (_, paths: unknown) => statCustomItems(Array.isArray(paths) ? paths.slice(0, 100) : []))
  ipcMain.handle('window:get-state', () => windowState)
  ipcMain.handle('window:set-mode', (_, mode: WindowMode) => setWindowMode(mode))
  ipcMain.handle('window:toggle-maximize', toggleMaximize)
  ipcMain.on('window:hide', () => {
    mainWindow?.setAlwaysOnTop(false)
    mainWindow?.hide()
  })
  ipcMain.handle('appearance:get', getAppearance)
  ipcMain.handle('appearance:set', (_, patch: Partial<Pick<AppearanceSettings, 'mode' | 'color'>>) => setAppearance(patch))
  ipcMain.handle('appearance:choose-wallpaper', chooseWallpaper)
  ipcMain.handle('appearance:reset-wallpaper', resetWallpaper)
  ipcMain.handle('desktop:bottom-inset', getBottomInset)
  ipcMain.handle('hardware:get-metrics', getHardwareMetrics)
  ipcMain.handle('clipboard:get-history', getClipboardHistory)
  ipcMain.handle('clipboard:delete', (_, id: string) => deleteClipboardEntry(id))
  ipcMain.handle('clipboard:toggle-pin', (_, id: string) => toggleClipboardPin(id))
  ipcMain.handle('clipboard:clear', clearClipboardHistory)
  ipcMain.handle('clipboard:restore', (_, entries: unknown) => restoreClipboardEntries(entries))
  ipcMain.handle('clipboard:copy', (_, id: string) => typeof id === 'string' ? copyClipboardEntry(id) : false)
  ipcMain.handle('clipboard:save-image', (_, id: string) => mainWindow && typeof id === 'string' ? saveClipboardImage(id, mainWindow) : null)
  ipcMain.handle('clipboard:paste', async (_, id: string) => {
    if (!mainWindow || typeof id !== 'string') return false
    return pasteClipboardEntry(id, mainWindow)
  })
  ipcMain.on('desktop:minimize', () => mainWindow?.minimize())
  ipcMain.on('desktop:quit', () => app.quit())

  app.whenReady().then(async () => {
    await loadAppearance()
    await loadWindowState()
    protocol.handle('app', async (request) => {
      const url = new URL(request.url)
      if (url.hostname !== 'wallpaper') return new Response('Not found', { status: 404 })
      try {
        const { wallpaperPath: wallpaper } = await getCurrentWallpaper()
        if (!wallpaper) return new Response('Not found', { status: 404 })
        const data = await fs.readFile(wallpaper)
        const extension = extname(wallpaper).toLowerCase()
        const contentType = extension === '.png'
          ? 'image/png'
          : extension === '.bmp'
            ? 'image/bmp'
            : extension === '.gif'
              ? 'image/gif'
              : extension === '.webp'
                ? 'image/webp'
                : extension === '.avif'
                  ? 'image/avif'
                  : 'image/jpeg'
        return new Response(data, {
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'no-store'
          }
        })
      } catch {
        return new Response('Not found', { status: 404 })
      }
    })

    createWindow()
    if (mainWindow) await initClipboard(mainWindow, app.getPath('userData'))
    globalShortcut.register('Alt+D', toggleDesktop)
    globalShortcut.register('Alt+Enter', () => {
      if (!mainWindow) return
      setWindowMode(windowState.mode === 'fullscreen' ? 'window' : 'fullscreen')
    })
    globalShortcut.register('Ctrl+Shift+V', () => {
      if (!mainWindow) return
      const hidden = !mainWindow.isVisible()
      focusWindow(mainWindow)
      mainWindow.webContents.send('clipboard:toggle', hidden)
    })
    for (const desktop of [1, 2, 3]) {
      globalShortcut.register(`Alt+${desktop}`, () => {
        if (!mainWindow) return
        focusWindow(mainWindow)
        mainWindow.webContents.send('desktop:switch', desktop)
      })
    }
  })

  app.on('will-quit', () => {
    clearTimeout(windowSaveTimer)
    void saveWindowState()
    globalShortcut.unregisterAll()
    stopClipboard()
  })
  app.on('window-all-closed', () => app.quit())
}
