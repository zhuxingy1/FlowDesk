import { ClipboardItem, app, clipboard, dialog, nativeImage, type BrowserWindow } from 'electron'
import clipboardFiles from 'clipboard-files'
import { execFile, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

export interface ClipboardEntry {
  id: string
  kind: 'text' | 'image' | 'files'
  text: string
  files: string[]
  imageDataUrl: string
  createdAt: number
  pinned: boolean
}

interface ClipboardStore {
  version: 1
  entries: ClipboardEntry[]
}

const historyLimit = 50
const retentionMs = 7 * 24 * 60 * 60 * 1000
const textLimit = 200_000
const imageByteLimit = 8 * 1024 * 1024
const ignoredPrivacyFormats = new Set([
  'ExcludeClipboardContentFromMonitorProcessing',
  'CanIncludeInClipboardHistory',
  'application/x-qt-windows-mime;value="Clipboard Viewer Ignore"'
])

let historyFile = ''
let entries: ClipboardEntry[] = []
let saveQueue: Promise<void> = Promise.resolve()
let captureTimer: NodeJS.Timeout | undefined
let capturing = false
let capturePending = false
let suppressCaptureUntil = 0
let listening = false
let listenerProcess: ChildProcess | null = null
const require = createRequire(__filename)

function fingerprint(entry: Pick<ClipboardEntry, 'kind' | 'text' | 'files' | 'imageDataUrl'>) {
  return createHash('sha256')
    .update(entry.kind)
    .update('\0')
    .update(entry.kind === 'files' ? entry.files.join('\0') : entry.kind === 'image' ? entry.imageDataUrl : entry.text)
    .digest('hex')
}

function pruneHistory() {
  const cutoff = Date.now() - retentionMs
  entries = entries
    .filter((entry) => entry.createdAt >= cutoff)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt)
    .slice(0, historyLimit)
}

function normalizeEntry(value: unknown): ClipboardEntry | null {
  if (!value || typeof value !== 'object') return null
  const entry = value as Partial<ClipboardEntry>
  if (typeof entry.id !== 'string' || !['text', 'image', 'files'].includes(entry.kind || '')) return null
  if (!Number.isFinite(entry.createdAt)) return null
  return {
    id: entry.id,
    kind: entry.kind as ClipboardEntry['kind'],
    text: typeof entry.text === 'string' ? entry.text.slice(0, textLimit) : '',
    files: Array.isArray(entry.files) ? entry.files.filter((path): path is string => typeof path === 'string').slice(0, 100) : [],
    imageDataUrl: typeof entry.imageDataUrl === 'string' && entry.imageDataUrl.startsWith('data:image/png;base64,') ? entry.imageDataUrl : '',
    createdAt: entry.createdAt as number,
    pinned: entry.pinned === true
  }
}

async function loadHistory() {
  try {
    const stored = JSON.parse(await fs.readFile(historyFile, 'utf8')) as Partial<ClipboardStore>
    entries = Array.isArray(stored.entries) ? stored.entries.map(normalizeEntry).filter((entry): entry is ClipboardEntry => entry !== null) : []
  } catch {
    entries = []
  }
  pruneHistory()
}

function saveHistory() {
  pruneHistory()
  const snapshot = JSON.stringify({ version: 1, entries } satisfies ClipboardStore)
  const temporaryFile = `${historyFile}.tmp`
  saveQueue = saveQueue.then(async () => {
    await fs.writeFile(temporaryFile, snapshot, 'utf8')
    await fs.rename(temporaryFile, historyFile)
  }).catch(() => undefined)
}

function sendHistory(window: BrowserWindow | null) {
  if (!window || window.isDestroyed()) return
  window.webContents.send('clipboard:history', entries)
}

function addEntry(entry: ClipboardEntry) {
  const hash = fingerprint(entry)
  const duplicateIndex = entries.findIndex((current) => fingerprint(current) === hash)
  if (duplicateIndex >= 0) {
    const duplicate = entries[duplicateIndex]
    entries = entries.filter((_, index) => index !== duplicateIndex)
    entries.unshift({ ...duplicate, createdAt: entry.createdAt })
  } else {
    entries.unshift(entry)
  }
  pruneHistory()
  saveHistory()
}

async function readClipboardEntry(): Promise<ClipboardEntry | null> {
  const items = await clipboard.read()
  const formats = items.flatMap((item) => item.types)
  if (formats.some((format) => ignoredPrivacyFormats.has(format) || /ExcludeClipboardContentFromMonitorProcessing|CanIncludeInClipboardHistory|Clipboard Viewer Ignore/.test(format))) return null

  let files: string[] = []
  try {
    files = clipboardFiles.readFiles().filter((path) => typeof path === 'string' && path.length > 0).slice(0, 100)
  } catch {
    files = []
  }
  if (files.length > 0) {
    return {
      id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      kind: 'files',
      text: '',
      files,
      imageDataUrl: '',
      createdAt: Date.now(),
      pinned: false
    }
  }

  const imageItem = items.find((item) => item.types.includes('image/png'))
  if (imageItem) {
    const blob = await imageItem.getType('image/png') as Blob
    const buffer = Buffer.from(await blob.arrayBuffer())
    const source = nativeImage.createFromBuffer(buffer)
    const size = source.getSize()
    const scale = Math.min(1, 1600 / Math.max(1, size.width), 1600 / Math.max(1, size.height))
    const image = scale < 1 ? source.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale), quality: 'best' }) : source
    const png = image.toPNG()
    if (png.length <= imageByteLimit) {
      return {
        id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind: 'image',
        text: '',
        files: [],
        imageDataUrl: `data:image/png;base64,${png.toString('base64')}`,
        createdAt: Date.now(),
        pinned: false
      }
    }
  }

  const text = (await clipboard.readText()).slice(0, textLimit)
  if (!text.trim()) return null
  return {
    id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'text',
    text,
    files: [],
    imageDataUrl: '',
    createdAt: Date.now(),
    pinned: false
  }
}

async function captureClipboard(window: BrowserWindow | null) {
  if (Date.now() < suppressCaptureUntil) return
  if (capturing) {
    capturePending = true
    return
  }
  capturing = true
  try {
    const entry = await readClipboardEntry()
    if (entry) {
      addEntry(entry)
      sendHistory(window)
    }
  } catch {
    return
  } finally {
    capturing = false
    if (capturePending) {
      capturePending = false
      captureTimer = setTimeout(() => void captureClipboard(window), 80)
    }
  }
}

function handleClipboardChange(window: BrowserWindow | null) {
  if (Date.now() < suppressCaptureUntil) return
  clearTimeout(captureTimer)
  captureTimer = setTimeout(() => void captureClipboard(window), 90)
}

async function writeClipboard(entry: ClipboardEntry) {
  suppressCaptureUntil = Date.now() + 1500
  if (entry.kind === 'files') {
    clipboardFiles.writeFiles(entry.files)
  } else if (entry.kind === 'image') {
    const blob = new Blob([new Uint8Array(nativeImage.createFromDataURL(entry.imageDataUrl).toPNG())], { type: 'image/png' })
    await clipboard.write([new ClipboardItem({ 'image/png': blob })])
  } else {
    await clipboard.writeText(entry.text)
  }
}

export async function initClipboard(window: BrowserWindow, userDataPath: string) {
  historyFile = join(userDataPath, 'clipboard-history.json')
  await loadHistory()
  if (process.platform !== 'win32') return
  try {
    const executable = join(dirname(require.resolve('clipboard-event')), 'platform', 'clipboard-event-handler-win32.exe')
    listenerProcess = execFile(executable, { windowsHide: true })
    let pending = ''
    listenerProcess.stdout?.setEncoding('ascii')
    listenerProcess.stdout?.on('data', (chunk: string) => {
      pending += chunk
      const lines = pending.split(/\r?\n/)
      pending = lines.pop() || ''
      if (lines.some((line) => line.trim() === 'CLIPBOARD_CHANGE')) handleClipboardChange(window)
    })
    listenerProcess.on('error', () => {
      listening = false
      if (!window.isDestroyed()) window.webContents.send('clipboard:status', false)
    })
    listenerProcess.on('exit', () => {
      listening = false
      if (!window.isDestroyed()) window.webContents.send('clipboard:status', false)
    })
    listening = true
  } catch {
    listening = false
  }
  if (!window.isDestroyed()) {
    window.webContents.send('clipboard:status', listening)
    sendHistory(window)
  }
}

export function getClipboardHistory() {
  pruneHistory()
  return entries
}

export function deleteClipboardEntry(id: string) {
  entries = entries.filter((entry) => entry.id !== id)
  saveHistory()
  return entries
}

export function toggleClipboardPin(id: string) {
  entries = entries.map((entry) => entry.id === id ? { ...entry, pinned: !entry.pinned } : entry)
  pruneHistory()
  saveHistory()
  return entries
}

export function clearClipboardHistory() {
  entries = []
  saveHistory()
  return entries
}

export function restoreClipboardEntries(values: unknown) {
  if (!Array.isArray(values)) return entries
  const restored = values
    .slice(0, historyLimit)
    .map(normalizeEntry)
    .filter((entry): entry is ClipboardEntry => entry !== null)
  const restoredIds = new Set(restored.map((entry) => entry.id))
  entries = [...restored, ...entries.filter((entry) => !restoredIds.has(entry.id))]
  pruneHistory()
  saveHistory()
  return entries
}

export async function copyClipboardEntry(id: string): Promise<boolean> {
  const entry = entries.find((current) => current.id === id)
  if (!entry) return false
  try {
    await writeClipboard(entry)
    return true
  } catch {
    return false
  }
}

export async function saveClipboardImage(id: string, window: BrowserWindow): Promise<string | null> {
  const entry = entries.find((current) => current.id === id)
  if (!entry || entry.kind !== 'image' || !entry.imageDataUrl) return null
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  const fileName = `FlowDesk-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.png`
  const defaultPath = join(app.getPath('desktop'), fileName)
  try {
    const result = await dialog.showSaveDialog(window, {
      title: '保存剪贴板图片',
      defaultPath,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    })
    if (result.canceled || !result.filePath) return null
    const png = nativeImage.createFromDataURL(entry.imageDataUrl).toPNG()
    await fs.writeFile(result.filePath, png)
    return result.filePath
  } catch {
    return null
  }
}

export async function pasteClipboardEntry(id: string, window: BrowserWindow) {
  const entry = entries.find((current) => current.id === id)
  if (!entry) return false
  window.setAlwaysOnTop(false)
  window.hide()
  await new Promise((resolve) => setTimeout(resolve, 100))
  await writeClipboard(entry)
  return true
}

export function stopClipboard() {
  clearTimeout(captureTimer)
  listenerProcess?.removeAllListeners()
  listenerProcess?.kill()
  listenerProcess = null
  listening = false
}
