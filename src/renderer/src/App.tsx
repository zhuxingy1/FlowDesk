import { startTransition, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react'
import {
  Activity,
  AppWindow,
  Check,
  Clipboard,
  Copy,
  CornerDownLeft,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  Globe2,
  Grid2x2,
  GripVertical,
  HardDrive,
  Image,
  LayoutGrid,
  Link,
  LogOut,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  Palette,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  Thermometer,
  Trash2,
  X,
  Zap,
  type LucideIcon
} from 'lucide-react'
import { DesktopIconButton } from './DesktopIconButton'
import {
  GRID_PADDING_TOP,
  ICON_HEIGHT,
  ICON_WIDTH,
  alignSelectedIcons,
  arrangeIconsLayout,
  buildIconPositions,
  compareIconItems,
  computeGridMetrics,
  defaultOrganizerPrefs,
  displayName,
  iconSortLabels,
  iconSortModes,
  iconTypeLabels,
  iconTypeRank,
  layoutAnchorLabels,
  layoutAnchors,
  layoutAnchorShortLabels,
  resolveDropPositions,
  snapAllIconsToGrid,
  type GridMetrics,
  type IconLayoutAnchor,
  type IconOrganizerPrefs,
  type IconPosition,
  type IconSortMode,
  type SelectionAlignMode
} from './icon-layout'

interface ContextMenuState {
  x: number
  y: number
  item?: DesktopItem
}

interface DesktopNote {
  id: string
  desktop: number
  x: number
  y: number
  width: number
  height: number
  text: string
  createdAt: number
  tone: 'violet' | 'amber' | 'blue' | 'mint'
  hidden: boolean
}

interface IconSettings {
  hidden: string[]
  removed: string[]
  custom: DesktopItem[]
  positions: Record<string, IconPosition>
}

const dockApps: { id: string; label: string; icon: LucideIcon; tone: string }[] = [
  { id: 'clipboard', label: '剪贴板历史', icon: Clipboard, tone: 'violet' },
  { id: 'hardware', label: '硬件状态', icon: Activity, tone: 'blue' },
  { id: 'explorer', label: '文件资源管理器', icon: FolderOpen, tone: 'amber' },
  { id: 'edge', label: 'Edge', icon: Globe2, tone: 'blue' },
  { id: 'terminal', label: '终端', icon: Terminal, tone: 'mint' },
  { id: 'notepad', label: '记事本', icon: FileText, tone: 'violet' }
]

const noteTones: DesktopNote['tone'][] = ['violet', 'amber', 'blue', 'mint']
const noteTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
})
const noteWidth = 250
const noteHeight = 190
const minNoteWidth = 220
const minNoteHeight = 150
const desktopCount = 3
const desktopIndices = [0, 1, 2]
const notesStorageKey = 'flowdesk.desktop-notes'
const iconSettingsStorageKey = 'flowdesk.desktop-icons'
const activeDesktopStorageKey = 'flowdesk.active-desktop'
const iconSortStorageKey = 'flowdesk.icon-sort'
const iconOrganizerStorageKey = 'flowdesk.icon-organizer'
const onboardingStorageKey = 'flowdesk.onboarding-done'

interface ToastAction {
  label: string
  run: () => void
}

const backgroundColors = ['#111217', '#1d2330', '#25212d', '#132521', '#2a1d1d', '#e8e6e1']
const defaultAppearance: AppearanceInfo = {
  mode: 'wallpaper',
  color: '#111217',
  customWallpaperPath: null,
  wallpaperPath: null,
  wallpaperSource: 'system'
}

function itemIcon(item: DesktopItem): LucideIcon {
  if (item.kind === 'folder') return Folder
  if (item.kind === 'image') return Image
  if (item.kind === 'link') return Link
  if (['.exe', '.msi'].includes(item.extension)) return AppWindow
  if (['.zip', '.rar', '.7z'].includes(item.extension)) return HardDrive
  return FileText
}

function formatHardwareValue(value: number | null, unit: string, fractionDigits = 0) {
  return value === null ? '—' : `${value.toFixed(fractionDigits)}${unit}`
}

function buildSparklinePoints(values: number[], width: number, height: number) {
  if (values.length === 0) return ''
  const step = values.length > 1 ? width / (values.length - 1) : 0
  return values.map((value, index) => {
    const x = values.length > 1 ? index * step : width / 2
    const y = height - (Math.max(0, Math.min(100, value)) / 100) * (height - 2) - 1
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
}

function itemPathKey(path: string) {
  return path.replace(/[\\/]+$/, '').toLocaleLowerCase()
}

function mergeCustomItems(current: DesktopItem[], additions: DesktopItem[]) {
  const merged = [...current]
  for (const item of additions) {
    if (item.id.startsWith('desktop:')) continue
    const index = merged.findIndex((entry) => entry.id === item.id || itemPathKey(entry.path) === itemPathKey(item.path))
    if (index >= 0) merged[index] = { ...merged[index], ...item, id: merged[index].id }
    else merged.push(item)
  }
  return merged
}

function loadIconSortMode(): IconSortMode {
  const stored = localStorage.getItem(iconSortStorageKey)
  return stored && Object.hasOwn(iconSortLabels, stored) ? stored as IconSortMode : 'name'
}

function loadOrganizerPrefs(): IconOrganizerPrefs {
  try {
    const stored = JSON.parse(localStorage.getItem(iconOrganizerStorageKey) || '{}') as Partial<IconOrganizerPrefs>
    const snapToGrid = typeof stored.snapToGrid === 'boolean' ? stored.snapToGrid : defaultOrganizerPrefs.snapToGrid
    const layoutAnchor = stored.layoutAnchor && Object.hasOwn(layoutAnchorLabels, stored.layoutAnchor)
      ? stored.layoutAnchor
      : defaultOrganizerPrefs.layoutAnchor
    return { snapToGrid, layoutAnchor }
  } catch {
    return { ...defaultOrganizerPrefs }
  }
}

function loadNotes(): DesktopNote[] {
  try {
    const stored = JSON.parse(localStorage.getItem(notesStorageKey) || '[]')
    if (!Array.isArray(stored)) return []
    return stored
      .filter((note) => note && typeof note.id === 'string' && typeof note.text === 'string')
      .map((note) => ({
        ...note,
        desktop: Number.isInteger(note.desktop) && note.desktop >= 0 && note.desktop < desktopCount ? note.desktop : 0,
        width: typeof note.width === 'number' && Number.isFinite(note.width) ? Math.max(minNoteWidth, note.width) : noteWidth,
        height: typeof note.height === 'number' && Number.isFinite(note.height) ? Math.max(minNoteHeight, note.height) : noteHeight,
        hidden: note.hidden === true
      }))
  } catch {
    return []
  }
}

function normalizeIconSettings(value: unknown): IconSettings {
  if (!value || typeof value !== 'object') return { hidden: [], removed: [], custom: [], positions: {} }
  const stored = value as Partial<IconSettings>
  const positions: Record<string, IconPosition> = {}
  if (stored.positions && typeof stored.positions === 'object' && !Array.isArray(stored.positions)) {
    for (const [id, position] of Object.entries(stored.positions)) {
      if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
        positions[id] = { x: position.x, y: position.y }
      }
    }
  }
  return {
    hidden: Array.isArray(stored.hidden) ? stored.hidden.filter((id: unknown) => typeof id === 'string') : [],
    removed: Array.isArray(stored.removed) ? stored.removed.filter((id: unknown) => typeof id === 'string') : [],
    custom: Array.isArray(stored.custom)
      ? stored.custom.filter((item: DesktopItem) =>
          item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.path === 'string' &&
          ['folder', 'image', 'link', 'file'].includes(item.kind)
        ).map((item) => ({
          ...item,
          extension: typeof item.extension === 'string' ? item.extension : '',
          modifiedAt: Number.isFinite(item.modifiedAt) ? item.modifiedAt : 0
        }))
      : [],
    positions
  }
}

function loadIconSettings(): IconSettings[] {
  try {
    const stored = JSON.parse(localStorage.getItem(iconSettingsStorageKey) || '[]')
    if (Array.isArray(stored)) {
      return desktopIndices.map((index) => normalizeIconSettings(stored[index]))
    }
    return [normalizeIconSettings(stored), normalizeIconSettings(null), normalizeIconSettings(null)]
  } catch {
    return desktopIndices.map(() => normalizeIconSettings(null))
  }
}

function loadActiveDesktop(): number {
  const stored = Number(localStorage.getItem(activeDesktopStorageKey))
  return Number.isInteger(stored) && stored >= 0 && stored < desktopCount ? stored : 0
}

export default function App() {
  const [items, setItems] = useState<DesktopItem[]>([])
  const [nativeIcons, setNativeIcons] = useState<Record<string, string>>({})
  const nativeIconsRef = useRef<Record<string, string>>({})
  const nativeIconRequestsRef = useRef(new Set<string>())
  const nativeIconAttemptedRef = useRef(new Set<string>())
  const [appearance, setAppearance] = useState<AppearanceInfo>({ ...defaultAppearance })
  const [appearanceLoaded, setAppearanceLoaded] = useState(false)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const [bottomInset, setBottomInset] = useState(0)
  const [viewportSize, setViewportSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }))
  const [loading, setLoading] = useState(true)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const selectedIdsRef = useRef(selectedIds)
  selectedIdsRef.current = selectedIds
  const [selectionBox, setSelectionBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const [activeDesktop, setActiveDesktop] = useState(loadActiveDesktop)
  const activeDesktopRef = useRef(activeDesktop)
  const [iconsVisible, setIconsVisible] = useState<boolean[]>(() => desktopIndices.map(() => true))
  const iconsVisibleRef = useRef(iconsVisible)
  iconsVisibleRef.current = iconsVisible
  const [arrangingDesktop, setArrangingDesktop] = useState<number | null>(null)
  const arrangeTimerRef = useRef<number | undefined>(undefined)
  const settleTimerRef = useRef<number | undefined>(undefined)
  const dropGhostLayerRef = useRef<HTMLDivElement | null>(null)
  const dragHintRef = useRef<HTMLDivElement | null>(null)
  const [windowState, setWindowState] = useState<WindowState>({ mode: 'fullscreen', bounds: null, maximized: false })
  const [dropActive, setDropActive] = useState(false)
  const dropDepthRef = useRef(0)
  const [iconsManagerOpen, setIconsManagerOpen] = useState(false)
  const [iconManagerQuery, setIconManagerQuery] = useState('')
  const [onboardingVisible, setOnboardingVisible] = useState(() => localStorage.getItem(onboardingStorageKey) !== 'done')
  const [iconSettings, setIconSettings] = useState<IconSettings[]>(loadIconSettings)
  const iconSettingsRef = useRef(iconSettings)
  const visibleItemsRef = useRef<DesktopItem[][]>([])
  const iconPositionsByDesktopRef = useRef<Record<string, IconPosition>[]>([])
  const [sortMode, setSortMode] = useState<IconSortMode>(loadIconSortMode)
  const sortModeRef = useRef(sortMode)
  sortModeRef.current = sortMode
  const [organizerPrefs, setOrganizerPrefs] = useState<IconOrganizerPrefs>(loadOrganizerPrefs)
  const organizerPrefsRef = useRef(organizerPrefs)
  organizerPrefsRef.current = organizerPrefs
  const gridMetrics = useMemo(
    () => computeGridMetrics(viewportSize.width, viewportSize.height, bottomInset),
    [viewportSize.width, viewportSize.height, bottomInset]
  )
  const gridMetricsRef = useRef<GridMetrics>(gridMetrics)
  gridMetricsRef.current = gridMetrics
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [hoveredDockIndex, setHoveredDockIndex] = useState<number | null>(null)
  const [dockRevealed, setDockRevealed] = useState(false)
  const [desktopSwitcherVisible, setDesktopSwitcherVisible] = useState(false)
  const desktopSwitcherTimer = useRef<number | undefined>(undefined)
  const [launchedApps, setLaunchedApps] = useState<Set<string>>(new Set())
  const [notes, setNotes] = useState<DesktopNote[]>(loadNotes)
  const notesRef = useRef(notes)
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null)
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null)
  const [resizingNoteId, setResizingNoteId] = useState<string | null>(null)
  const [hiddenNotesOpen, setHiddenNotesOpen] = useState(false)
  const [clipboardOpen, setClipboardOpen] = useState(false)
  const [clipboardPreviewEntry, setClipboardPreviewEntry] = useState<ClipboardEntry | null>(null)
  const clipboardReturnOnSelectRef = useRef(false)
  const [clipboardHistory, setClipboardHistory] = useState<ClipboardEntry[]>([])
  const [clipboardQuery, setClipboardQuery] = useState('')
  const [clipboardActiveIndex, setClipboardActiveIndex] = useState(0)
  const [clipboardListening, setClipboardListening] = useState(true)
  const [clipboardClearArmed, setClipboardClearArmed] = useState(false)
  const [hardwareOpen, setHardwareOpen] = useState(false)
  const [hardwareMetrics, setHardwareMetrics] = useState<HardwareMetrics | null>(null)
  const [hardwareHistory, setHardwareHistory] = useState<{ cpu: number[]; gpu: number[] }>({ cpu: [], gpu: [] })
  const clipboardSearchRef = useRef<HTMLInputElement>(null)
  const clipboardListRef = useRef<HTMLDivElement>(null)
  const [toast, setToast] = useState<{ message: string; action?: ToastAction } | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const dragRef = useRef<{
    id: string
    offsetX: number
    offsetY: number
    width: number
    height: number
    pointerId: number
    element: HTMLElement | null
    baseX: number
    baseY: number
    lastX: number
    lastY: number
  } | null>(null)
  const noteDragFrameRef = useRef(0)
  const noteDragPendingRef = useRef<{ x: number; y: number } | null>(null)
  const resizeRef = useRef<{
    id: string
    startX: number
    startY: number
    x: number
    y: number
    width: number
    height: number
    pointerId: number
    element: HTMLElement | null
    lastWidth: number
    lastHeight: number
  } | null>(null)
  const noteResizeFrameRef = useRef(0)
  const noteResizePendingRef = useRef<{ x: number; y: number } | null>(null)
  const iconDragRef = useRef<{
    ids: string[]
    anchorId: string
    origins: Record<string, IconPosition>
    otherPositions: Record<string, IconPosition>
    desktop: number
    startX: number
    startY: number
    pointerId: number
    moved: boolean
    elements: Record<string, HTMLElement>
    allElements: Record<string, HTMLElement>
    displacedIds: Set<string>
    minDeltaX: number
    maxDeltaX: number
    minDeltaY: number
    maxDeltaY: number
    lastDelta: { x: number; y: number }
    targetDelta: { x: number; y: number }
    currentDelta: { x: number; y: number }
    currentTilt: number
    lastFrameTime: number
    reducedMotion: boolean
    lastSignature: string
    lastAlt: boolean
  } | null>(null)
  const iconDragFrameRef = useRef(0)
  const iconDragPendingRef = useRef<{ x: number; y: number; altKey: boolean } | null>(null)
  const openItemRef = useRef<(item: DesktopItem) => Promise<void>>(async () => undefined)
  const selectionRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number; additive: boolean; base: Set<string>; moved: boolean } | null>(null)
  const selectionFrameRef = useRef(0)
  const selectionPendingRef = useRef<{ x: number; y: number } | null>(null)
  const suppressIconClickUntilRef = useRef(0)
  const [swipeOffset, setSwipeOffset] = useState(0)
  const [swiping, setSwiping] = useState(false)
  const swipeRef = useRef<{ pointerId: number; startX: number; startY: number; offset: number; horizontal: boolean } | null>(null)
  const wheelOffsetRef = useRef(0)
  const wheelTimeRef = useRef(0)
  const wheelSwitchLockRef = useRef(0)

  const visibleNotesByDesktop = useMemo(() => desktopIndices.map((desktop) =>
    notes.filter((note) => !note.hidden && note.desktop === desktop)
  ), [notes])
  const visibleNotes = visibleNotesByDesktop[activeDesktop]
  const hiddenNotes = useMemo(() => notes.filter((note) => note.hidden && note.desktop === activeDesktop), [notes, activeDesktop])
  const filteredClipboardHistory = useMemo(() => {
    const query = clipboardQuery.trim().toLocaleLowerCase()
    if (!query) return clipboardHistory
    return clipboardHistory.filter((entry) =>
      entry.text.toLocaleLowerCase().includes(query) || entry.files.some((path) => path.toLocaleLowerCase().includes(query))
    )
  }, [clipboardHistory, clipboardQuery])

  const showToast = useCallback((message: string, action?: ToastAction) => {
    setToast({ message, action })
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 6000 : 2400)
  }, [])

  const dismissOnboarding = useCallback(() => {
    localStorage.setItem(onboardingStorageKey, 'done')
    setOnboardingVisible(false)
  }, [])

  const revealDesktopSwitcher = useCallback(() => {
    setDesktopSwitcherVisible(true)
    window.clearTimeout(desktopSwitcherTimer.current)
    desktopSwitcherTimer.current = window.setTimeout(() => setDesktopSwitcherVisible(false), 1500)
  }, [])

  useEffect(() => {
    if (!onboardingVisible) return
    const timeout = window.setTimeout(dismissOnboarding, 12000)
    return () => window.clearTimeout(timeout)
  }, [onboardingVisible, dismissOnboarding])

  useEffect(() => {
    if (!hardwareOpen) return
    let cancelled = false
    let timer = 0
    setHardwareHistory({ cpu: [], gpu: [] })

    const sample = async () => {
      const api = window.desktopShell
      if (!api) return
      try {
        const metrics = await api.getHardwareMetrics()
        if (!cancelled) {
          setHardwareMetrics(metrics)
          setHardwareHistory((current) => ({
            cpu: metrics.cpu.usage === null ? current.cpu : [...current.cpu, metrics.cpu.usage].slice(-30),
            gpu: metrics.gpu.usage === null ? current.gpu : [...current.gpu, metrics.gpu.usage].slice(-30)
          }))
        }
      } catch {
        if (!cancelled) setHardwareMetrics(null)
      }
      if (!cancelled) timer = window.setTimeout(sample, 2000)
    }

    void sample()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hardwareOpen])

  useEffect(() => {
    if (!iconsManagerOpen) setIconManagerQuery('')
  }, [iconsManagerOpen])

  useEffect(() => {
    setClipboardActiveIndex((index) => Math.max(0, Math.min(index, filteredClipboardHistory.length - 1)))
  }, [filteredClipboardHistory.length])

  useEffect(() => {
    const active = clipboardListRef.current?.querySelector<HTMLElement>('[data-active="true"]')
    active?.scrollIntoView({ block: 'nearest' })
  }, [clipboardActiveIndex, clipboardOpen])

  const clearDropGhosts = useCallback(() => {
    const layer = dropGhostLayerRef.current
    if (!layer) return
    for (const child of Array.from(layer.children)) {
      child.classList.remove('visible')
    }
  }, [])

  const updateDropGhosts = useCallback((positions: IconPosition[]) => {
    const layer = dropGhostLayerRef.current
    if (!layer) return
    while (layer.children.length < positions.length) {
      const ghost = document.createElement('div')
      ghost.className = 'icon-drop-ghost'
      layer.appendChild(ghost)
    }
    const children = layer.children
    for (let index = 0; index < children.length; index += 1) {
      const ghost = children[index] as HTMLElement
      if (index < positions.length) {
        const pos = positions[index]
        ghost.style.translate = `${pos.x}px ${pos.y}px 0px`
        ghost.classList.add('visible')
      } else {
        ghost.classList.remove('visible')
      }
    }
  }, [])

  const updateDragHint = useCallback((visible: boolean, altHeld = false) => {
    const pill = dragHintRef.current
    if (!pill) return
    if (!visible) {
      pill.classList.remove('visible')
      return
    }
    if (organizerPrefsRef.current.snapToGrid) {
      pill.textContent = altHeld ? '自由微调（松开 Alt 恢复吸附）' : '网格吸附 · 按住 Alt 自由微调'
    } else {
      pill.textContent = '自由摆放 · Alt+G 开启网格吸附'
    }
    pill.classList.add('visible')
  }, [])

  const clearIconDragEffects = useCallback((drag: NonNullable<typeof iconDragRef.current>, restoreAll: boolean) => {
    clearDropGhosts()
    updateDragHint(false)
    for (const id of drag.ids) {
      const element = drag.elements[id]
      if (!element) continue
      element.classList.remove('dragging')
      if (restoreAll) {
        element.style.transform = ''
        const origin = drag.origins[id]
        if (origin) element.style.translate = `${origin.x}px ${origin.y}px 0px`
      }
    }
    if (restoreAll) {
      for (const displacedId of drag.displacedIds) {
        const element = drag.allElements[displacedId]
        const origin = drag.otherPositions[displacedId]
        if (element) {
          element.classList.remove('displaced')
          if (origin) element.style.translate = `${origin.x}px ${origin.y}px 0px`
        }
      }
      drag.displacedIds.clear()
    }
  }, [clearDropGhosts, updateDragHint])

  const triggerArrangeAnimation = useCallback((desktop: number) => {
    setArrangingDesktop(desktop)
    window.clearTimeout(arrangeTimerRef.current)
    arrangeTimerRef.current = window.setTimeout(() => {
      setArrangingDesktop((current) => current === desktop ? null : current)
    }, 780)
  }, [])

  const cancelPointerFrames = useCallback(() => {
    if (iconDragFrameRef.current) cancelAnimationFrame(iconDragFrameRef.current)
    if (selectionFrameRef.current) cancelAnimationFrame(selectionFrameRef.current)
    if (noteDragFrameRef.current) cancelAnimationFrame(noteDragFrameRef.current)
    if (noteResizeFrameRef.current) cancelAnimationFrame(noteResizeFrameRef.current)
    iconDragFrameRef.current = 0
    selectionFrameRef.current = 0
    noteDragFrameRef.current = 0
    noteResizeFrameRef.current = 0
    iconDragPendingRef.current = null
    selectionPendingRef.current = null
    noteDragPendingRef.current = null
    noteResizePendingRef.current = null
    const activeIconDrag = iconDragRef.current
    if (activeIconDrag) {
      clearIconDragEffects(activeIconDrag, true)
    }
    const activeNoteDrag = dragRef.current
    if (activeNoteDrag?.element) activeNoteDrag.element.style.transform = ''
  }, [clearIconDragEffects])

  useEffect(() => () => cancelPointerFrames(), [cancelPointerFrames])

  const selectDesktop = useCallback((desktop: number) => {
    const next = Math.max(0, Math.min(desktopCount - 1, desktop))
    if (next === activeDesktopRef.current) return
    cancelPointerFrames()
    activeDesktopRef.current = next
    setActiveDesktop(next)
    revealDesktopSwitcher()
    setSelectedIds(new Set())
    setActiveNoteId(null)
    setDraggingNoteId(null)
    setResizingNoteId(null)
    iconDragRef.current = null
    selectionRef.current = null
    setSelectionBox(null)
    setContextMenu(null)
    setHiddenNotesOpen(false)
    setClipboardOpen(false)
    setClipboardPreviewEntry(null)
    clipboardReturnOnSelectRef.current = false
    setToast(null)
    setSwipeOffset(0)
    setSwiping(false)
    dragRef.current = null
    resizeRef.current = null
    swipeRef.current = null
    wheelOffsetRef.current = 0
  }, [cancelPointerFrames, revealDesktopSwitcher])

  const refreshDesktop = useCallback(async () => {
    const api = window.desktopShell
    if (!api) {
      setLoading(false)
      showToast('桌面连接仅在 Electron 应用中可用')
      return
    }
    setLoading(true)
    nativeIconAttemptedRef.current.clear()
    try {
      const customPaths = [...new Set(iconSettingsRef.current.flatMap((settings) => settings.custom.map((item) => item.path)))]
      const [desktopItems, appearanceInfo, inset, customItems] = await Promise.all([
        api.listDesktop(),
        api.getAppearance(),
        api.getBottomInset(),
        api.statCustomItems(customPaths)
      ])
      setItems(desktopItems)
      if (customItems.length > 0) {
        const customByPath = new Map(customItems.map((item) => [item.path, item]))
        setIconSettings((current) => current.map((settings) => ({
          ...settings,
          custom: settings.custom.map((item) => customByPath.get(item.path) || item)
        })))
      }
      setAppearance(appearanceInfo)
      setAppearanceLoaded(true)
      setBottomInset(inset)
    } catch {
      showToast('读取桌面失败，请检查权限')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    void refreshDesktop()
  }, [refreshDesktop])

  useEffect(() => {
    const unsubscribe = window.desktopShell?.onSwitchDesktop((desktop) => selectDesktop(desktop - 1))
    return unsubscribe
  }, [selectDesktop])

  useEffect(() => {
    const api = window.desktopShell
    if (!api) return
    void api.getWindowState().then(setWindowState).catch(() => undefined)
    return api.onWindowState(setWindowState)
  }, [])

  useEffect(() => {
    const api = window.desktopShell
    if (!api) return
    void api.getClipboardHistory().then(setClipboardHistory).catch(() => undefined)
    const unsubscribeHistory = api.onClipboardHistory(setClipboardHistory)
    const unsubscribeStatus = api.onClipboardStatus(setClipboardListening)
    const unsubscribeToggle = api.onClipboardToggle((forceOpen) => {
      clipboardReturnOnSelectRef.current = forceOpen
      setClipboardPreviewEntry(null)
      setClipboardOpen((open) => forceOpen || !open)
      setClipboardQuery('')
      setClipboardActiveIndex(0)
      setClipboardClearArmed(false)
    })
    return () => {
      unsubscribeHistory()
      unsubscribeStatus()
      unsubscribeToggle()
    }
  }, [])

  useEffect(() => {
    if (!clipboardOpen) return
    setClipboardQuery('')
    setClipboardActiveIndex(0)
    setClipboardClearArmed(false)
    const frame = requestAnimationFrame(() => clipboardSearchRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [clipboardOpen])

  useEffect(() => {
    localStorage.setItem(activeDesktopStorageKey, String(activeDesktop))
  }, [activeDesktop])

  useEffect(() => {
    localStorage.setItem(iconSortStorageKey, sortMode)
  }, [sortMode])

  useEffect(() => {
    localStorage.setItem(iconOrganizerStorageKey, JSON.stringify(organizerPrefs))
  }, [organizerPrefs])

  useEffect(() => {
    let frame = 0
    const handleResize = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        setViewportSize({ width: window.innerWidth, height: window.innerHeight })
      })
    }
    window.addEventListener('resize', handleResize)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('resize', handleResize)
    }
  }, [])

  useEffect(() => {
    notesRef.current = notes
    const timeout = window.setTimeout(() => {
      localStorage.setItem(notesStorageKey, JSON.stringify(notes))
    }, 150)
    return () => window.clearTimeout(timeout)
  }, [notes])

  useEffect(() => {
    iconSettingsRef.current = iconSettings
    const timeout = window.setTimeout(() => {
      localStorage.setItem(iconSettingsStorageKey, JSON.stringify(iconSettings))
    }, 150)
    return () => window.clearTimeout(timeout)
  }, [iconSettings])

  useEffect(() => {
    if (!appearanceLoaded) return
    const timeout = window.setTimeout(() => {
      void window.desktopShell?.setAppearance({ mode: appearance.mode, color: appearance.color })
        .then(setAppearance)
        .catch(() => showToast('背景设置保存失败'))
    }, 150)
    return () => window.clearTimeout(timeout)
  }, [appearance.mode, appearance.color, appearanceLoaded, showToast])

  useEffect(() => {
    const flushState = () => {
      localStorage.setItem(notesStorageKey, JSON.stringify(notesRef.current))
      localStorage.setItem(iconSettingsStorageKey, JSON.stringify(iconSettingsRef.current))
      localStorage.setItem(activeDesktopStorageKey, String(activeDesktopRef.current))
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushState()
    }
    window.addEventListener('beforeunload', flushState)
    window.addEventListener('pagehide', flushState)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.removeEventListener('beforeunload', flushState)
      window.removeEventListener('pagehide', flushState)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === 'g') {
        event.preventDefault()
        setOrganizerPrefs((current) => {
          const next = !current.snapToGrid
          showToast(next ? '已开启网格吸附（按住 Alt 可自由微调）' : '已关闭网格吸附（自由摆放）')
          return { ...current, snapToGrid: next }
        })
        return
      }
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        snapDesktopToGrid()
        return
      }
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'r') {
        event.preventDefault()
        arrangeDesktop()
        return
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey && ['1', '2', '3'].includes(event.key)) {
        event.preventDefault()
        selectDesktop(Number(event.key) - 1)
        return
      }
      if (event.key === 'Escape') {
        if (clipboardPreviewEntry) {
          setClipboardPreviewEntry(null)
          return
        }
        cancelPointerFrames()
        setContextMenu(null)
        setSelectedIds(new Set())
        setActiveNoteId(null)
        setDraggingNoteId(null)
        setResizingNoteId(null)
        iconDragRef.current = null
        selectionRef.current = null
        setSelectionBox(null)
        setSwipeOffset(0)
        setSwiping(false)
        dragRef.current = null
        resizeRef.current = null
        swipeRef.current = null
        setAppearanceOpen(false)
        setIconsManagerOpen(false)
        setHiddenNotesOpen(false)
        setClipboardOpen(false)
        setClipboardPreviewEntry(null)
        clipboardReturnOnSelectRef.current = false
        setHardwareOpen(false)
        return
      }
      const target = event.target
      if (target instanceof HTMLElement && target.closest(
        'input, textarea, [contenteditable="true"], .icons-manager, .appearance-panel, .clipboard-panel, .hardware-panel, .context-menu, .dock, .window-titlebar'
      )) return
      const desktopItems = visibleItemsRef.current[activeDesktopRef.current]
      const page = document.querySelector<HTMLElement>('.desktop-page.active')
      const iconButtons = [...(page?.querySelectorAll<HTMLButtonElement>('.desktop-icon') || [])]
      const buttonById = new Map(iconButtons.map((button) => [button.dataset.iconId, button]))
      const focusedId = target instanceof HTMLButtonElement ? target.dataset.iconId : undefined
      const anchorId = [...selectedIds].at(-1) || focusedId

      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'a') {
        if (!iconsVisible[activeDesktopRef.current] || desktopItems.length === 0) return
        event.preventDefault()
        setSelectedIds(new Set(desktopItems.map((item) => item.id)))
        setContextMenu(null)
        return
      }
      if (event.key === 'F5') {
        event.preventDefault()
        void refreshDesktop()
        return
      }
      if (event.key === 'Enter') {
        const openedIds = selectedIds.size > 0 ? selectedIds : focusedId ? new Set([focusedId]) : new Set<string>()
        const openedItems = desktopItems.filter((item) => openedIds.has(item.id))
        if (openedItems.length > 0) {
          event.preventDefault()
          openedItems.forEach((item) => void openItem(item))
        }
        return
      }
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        if (!iconsVisible[activeDesktopRef.current]) return
        event.preventDefault()
        const selectedItem = selectedIds.size === 1 ? desktopItems.find((item) => selectedIds.has(item.id)) : undefined
        const selectedButton = selectedItem ? buttonById.get(selectedItem.id) : undefined
        const rect = selectedButton?.getBoundingClientRect()
        setContextMenu(selectedItem && rect
          ? { x: rect.left + rect.width / 2, y: rect.bottom, item: selectedItem }
          : { x: window.innerWidth / 2, y: window.innerHeight / 2 })
        return
      }
      const directions: Record<string, 'left' | 'right' | 'up' | 'down'> = {
        ArrowLeft: 'left',
        ArrowRight: 'right',
        ArrowUp: 'up',
        ArrowDown: 'down'
      }
      const direction = directions[event.key]
      if (direction || event.key === 'Home' || event.key === 'End') {
        if (!iconsVisible[activeDesktopRef.current] || desktopItems.length === 0) return
        event.preventDefault()
        let nextId: string | undefined
        if (event.key === 'Home') nextId = desktopItems[0].id
        else if (event.key === 'End') nextId = desktopItems[desktopItems.length - 1].id
        else {
          const anchor = anchorId ? buttonById.get(anchorId) : undefined
          if (!anchor) nextId = desktopItems[0].id
          else {
            const positionsMap = iconPositionsByDesktopRef.current[activeDesktopRef.current] || {}
            const origin = positionsMap[anchorId!]
            if (!origin) nextId = desktopItems[0].id
            else {
              const candidates = iconButtons.flatMap((button) => {
                const candidateId = button.dataset.iconId
                if (!candidateId || candidateId === anchorId) return []
                const pos = positionsMap[candidateId]
                if (!pos) return []
                const dx = pos.x - origin.x
                const dy = pos.y - origin.y
                const inDirection = direction === 'left' ? dx < -8 : direction === 'right' ? dx > 8 : direction === 'up' ? dy < -8 : dy > 8
                if (!inDirection) return []
                const score = Math.hypot(dx, dy) + (direction === 'left' || direction === 'right' ? Math.abs(dy) * 2 : Math.abs(dx) * 2)
                return [{ id: candidateId, score }]
              }).sort((a, b) => a.score - b.score)
              nextId = candidates[0]?.id
            }
          }
        }
        if (!nextId) return
        setSelectedIds((current) => event.shiftKey && anchorId ? new Set([...current, nextId!]) : new Set([nextId]))
        buttonById.get(nextId)?.focus({ preventScroll: true })
        setContextMenu(null)
        return
      }
      if (event.key === 'Delete' && selectedIds.size > 0) {
        const selectedItems = desktopItems.filter((item) => selectedIds.has(item.id))
        if (selectedItems.length > 0) {
          event.preventDefault()
          removeIcons(selectedItems)
        }
        return
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [cancelPointerFrames, clipboardPreviewEntry, iconsVisible, refreshDesktop, selectDesktop, selectedIds, showToast])

  useEffect(() => () => window.clearTimeout(toastTimer.current), [])
  useEffect(() => () => window.clearTimeout(desktopSwitcherTimer.current), [])
  useEffect(() => () => window.clearTimeout(arrangeTimerRef.current), [])
  useEffect(() => () => window.clearTimeout(settleTimerRef.current), [])

  const sortedItemsByDesktop = useMemo(() => iconSettings.map((settings) =>
    [...items, ...settings.custom].sort((a, b) => compareIconItems(a, b, sortMode))
  ), [items, iconSettings, sortMode])
  const visibleItemsByDesktop = useMemo(() => sortedItemsByDesktop.map((desktopItems, desktop) =>
    desktopItems.filter((item) =>
      !iconSettings[desktop].hidden.includes(item.id) && !iconSettings[desktop].removed.includes(item.id)
    )
  ), [sortedItemsByDesktop, iconSettings])
  visibleItemsRef.current = visibleItemsByDesktop
  const iconPositionsByDesktop = useMemo(() => sortedItemsByDesktop.map((desktopItems, desktop) =>
    buildIconPositions(desktopItems, iconSettings[desktop].positions, gridMetrics, organizerPrefs.layoutAnchor)
  ), [sortedItemsByDesktop, iconSettings, gridMetrics, organizerPrefs.layoutAnchor])
  iconPositionsByDesktopRef.current = iconPositionsByDesktop
  const currentIconSettings = iconSettings[activeDesktop]
  const sortedItems = sortedItemsByDesktop[activeDesktop]
  const filteredManagerItems = useMemo(() => {
    const query = iconManagerQuery.trim().toLocaleLowerCase()
    if (!query) return sortedItems
    return sortedItems.filter((item) => item.name.toLocaleLowerCase().includes(query) || item.path.toLocaleLowerCase().includes(query))
  }, [sortedItems, iconManagerQuery])
  const managerGroups = useMemo(() => {
    const groups: DesktopItem[][] = iconTypeLabels.map(() => [])
    for (const item of filteredManagerItems) groups[iconTypeRank(item)].push(item)
    return groups.map((items, rank) => ({ label: iconTypeLabels[rank], items })).filter((group) => group.items.length > 0)
  }, [filteredManagerItems])
  const allNativeIconPaths = useMemo(() => {
    const customPaths = iconSettings.flatMap((settings) => settings.custom.map((item) => item.path))
    return [...new Set([...items.map((item) => item.path), ...customPaths])]
  }, [items, iconSettings])
  const nativeIconPaths = useMemo(() => {
    const candidates = iconsVisible[activeDesktop] ? visibleItemsByDesktop[activeDesktop] : []
    return [...new Set([...candidates, ...(iconsManagerOpen ? sortedItems : [])].map((item) => item.path))]
  }, [iconsVisible, activeDesktop, visibleItemsByDesktop, iconsManagerOpen, sortedItems])

  const loadNativeIcons = useCallback(async (paths: string[]) => {
    const api = window.desktopShell
    if (!api || paths.length === 0) return
    const missing = [...new Set(paths)].filter((path) =>
      !nativeIconsRef.current[path] &&
      !nativeIconRequestsRef.current.has(path) &&
      !nativeIconAttemptedRef.current.has(path)
    )
    if (missing.length === 0) return
    missing.forEach((path) => nativeIconRequestsRef.current.add(path))
    let succeeded = false
    try {
      const icons = await api.getFileIcons(missing)
      succeeded = true
      const next = { ...nativeIconsRef.current, ...icons }
      nativeIconsRef.current = next
      startTransition(() => setNativeIcons(next))
      await Promise.all(Object.values(icons).map((source) => new Promise<void>((resolve) => {
        const image = document.createElement('img')
        image.decoding = 'async'
        image.onload = () => resolve()
        image.onerror = () => resolve()
        image.src = source
      })))
    } catch {
      return
    } finally {
      missing.forEach((path) => {
        nativeIconRequestsRef.current.delete(path)
        if (succeeded) nativeIconAttemptedRef.current.add(path)
      })
    }
  }, [])

  useEffect(() => {
    void loadNativeIcons(nativeIconPaths)
  }, [loadNativeIcons, nativeIconPaths])

  useEffect(() => {
    const api = window.desktopShell
    if (!api || allNativeIconPaths.length === 0) return
    const idleCallback = window.requestIdleCallback?.bind(window)
    const cancelIdleCallback = window.cancelIdleCallback?.bind(window)
    let idleHandle = 0
    let timeoutHandle = 0
    let cancelled = false

    const scheduleNext = () => {
      if (cancelled) return
      const hasPending = allNativeIconPaths.some((path) =>
        !nativeIconsRef.current[path] &&
        !nativeIconRequestsRef.current.has(path) &&
        !nativeIconAttemptedRef.current.has(path)
      )
      if (!hasPending) return
      if (idleCallback) idleHandle = idleCallback(prewarmNext, { timeout: 1000 })
      else timeoutHandle = window.setTimeout(prewarmNext, 250)
    }

    const prewarmNext = () => {
      if (cancelled) return
      const pending = allNativeIconPaths.filter((path) =>
        !nativeIconsRef.current[path] &&
        !nativeIconRequestsRef.current.has(path) &&
        !nativeIconAttemptedRef.current.has(path)
      )
      if (pending.length === 0) return
      void loadNativeIcons(pending.slice(0, 24)).finally(scheduleNext)
    }

    scheduleNext()
    return () => {
      cancelled = true
      if (idleHandle) cancelIdleCallback?.(idleHandle)
      window.clearTimeout(timeoutHandle)
    }
  }, [allNativeIconPaths, loadNativeIcons])

  const allIconsVisible = iconsVisible[activeDesktop] && sortedItems.length > 0 && sortedItems.every((item) =>
    !currentIconSettings.hidden.includes(item.id) && !currentIconSettings.removed.includes(item.id)
  )
  const wallpaperUrl = appearance.wallpaperPath
    ? `app://wallpaper?v=${encodeURIComponent(appearance.wallpaperPath)}`
    : null

  async function openItem(item: DesktopItem) {
    setContextMenu(null)
    const opened = item.id.startsWith('desktop:')
      ? await window.desktopShell?.openDesktop(item.name)
      : await window.desktopShell?.openPath(item.path)
    if (!opened) showToast(`无法打开「${displayName(item.name, item.kind)}」`)
  }
  openItemRef.current = openItem

  async function revealItem(item: DesktopItem) {
    setContextMenu(null)
    const revealed = item.id.startsWith('desktop:')
      ? await window.desktopShell?.revealDesktop(item.name)
      : await window.desktopShell?.revealPath(item.path)
    if (!revealed) showToast('无法在文件资源管理器中定位')
  }

  async function launchApp(id: string, label: string) {
    setContextMenu(null)
    const launched = await window.desktopShell?.launchApp(id)
    if (!launched) {
      showToast(`无法启动${label}`)
      return
    }
    setLaunchedApps((current) => new Set(current).add(id))
  }

  function updateCurrentIconSettings(update: (settings: IconSettings) => IconSettings) {
    setIconSettings((current) => current.map((settings, desktop) =>
      desktop === activeDesktopRef.current ? update(settings) : settings
    ))
  }

  function setCurrentIconsVisible(visible: boolean) {
    setIconsVisible((current) => current.map((value, desktop) => desktop === activeDesktopRef.current ? visible : value))
  }

  const renderDragTransform = useCallback((drag: NonNullable<typeof iconDragRef.current>, x: number, y: number, tilt: number) => {
    const dpr = window.devicePixelRatio || 1
    const rx = Math.round(x * dpr) / dpr
    const ry = Math.round(y * dpr) / dpr
    const transform = Math.abs(tilt) > 0.02
      ? `scale(1.06) rotate(${tilt.toFixed(2)}deg)`
      : 'scale(1.06)'
    for (const id of drag.ids) {
      const element = drag.elements[id]
      const origin = drag.origins[id]
      if (element && origin) {
        element.style.translate = `${origin.x + rx}px ${origin.y + ry}px 0px`
        element.style.transform = transform
      }
    }
  }, [])

  const tickIconDrag = useCallback((now: number) => {
    iconDragFrameRef.current = 0
    const drag = iconDragRef.current
    if (!drag || !drag.moved) return

    const dt = drag.lastFrameTime > 0
      ? Math.min(0.05, Math.max(0.001, (now - drag.lastFrameTime) / 1000))
      : 1 / 60
    drag.lastFrameTime = now

    const targetX = drag.targetDelta.x
    const targetY = drag.targetDelta.y

    if (drag.reducedMotion) {
      drag.currentDelta.x = targetX
      drag.currentDelta.y = targetY
      drag.currentTilt = 0
      renderDragTransform(drag, targetX, targetY, 0)
      return
    }

    const curX = drag.currentDelta.x
    const curY = drag.currentDelta.y
    const alpha = 1 - Math.exp(-34 * dt)
    const nextX = curX + (targetX - curX) * alpha
    const nextY = curY + (targetY - curY) * alpha
    const vx = (nextX - curX) / dt
    const targetTilt = Math.max(-5.5, Math.min(5.5, vx * 0.006))
    const tiltAlpha = 1 - Math.exp(-18 * dt)
    const nextTilt = drag.currentTilt + (targetTilt - drag.currentTilt) * tiltAlpha

    drag.currentDelta.x = nextX
    drag.currentDelta.y = nextY
    drag.currentTilt = nextTilt

    if (Math.hypot(targetX - nextX, targetY - nextY) <= 0.08 && Math.abs(nextTilt) <= 0.04) {
      drag.currentDelta.x = targetX
      drag.currentDelta.y = targetY
      drag.currentTilt = 0
      renderDragTransform(drag, targetX, targetY, 0)
      return
    }

    renderDragTransform(drag, nextX, nextY, nextTilt)
    iconDragFrameRef.current = requestAnimationFrame(tickIconDrag)
  }, [renderDragTransform])

  const applyDragVisuals = useCallback((
    drag: NonNullable<typeof iconDragRef.current>,
    clientX: number,
    clientY: number,
    altKey: boolean
  ) => {
    const rawDeltaX = Math.max(drag.minDeltaX, Math.min(clientX - drag.startX, drag.maxDeltaX))
    const rawDeltaY = Math.max(drag.minDeltaY, Math.min(clientY - drag.startY, drag.maxDeltaY))
    const dx = Math.round(rawDeltaX)
    const dy = Math.round(rawDeltaY)
    drag.lastDelta = { x: dx, y: dy }
    drag.targetDelta = { x: dx, y: dy }

    if (!iconDragFrameRef.current) {
      drag.lastFrameTime = 0
      iconDragFrameRef.current = requestAnimationFrame(tickIconDrag)
    }

    const snap = organizerPrefsRef.current.snapToGrid && !altKey
    if (altKey !== drag.lastAlt) {
      drag.lastAlt = altKey
      updateDragHint(true, altKey)
    }

    const resolution = resolveDropPositions({
      dragIds: drag.ids,
      anchorId: drag.anchorId,
      dragOrigins: drag.origins,
      delta: { x: dx, y: dy },
      otherPositions: drag.otherPositions,
      metrics: gridMetricsRef.current,
      snap
    })

    if (resolution.signature !== drag.lastSignature) {
      drag.lastSignature = resolution.signature
      if (resolution.ghostPositions.length > 0) updateDropGhosts(resolution.ghostPositions)
      else clearDropGhosts()

      for (const prevId of Array.from(drag.displacedIds)) {
        if (!resolution.displacedPositions[prevId]) {
          drag.displacedIds.delete(prevId)
          const el = drag.allElements[prevId]
          const basePos = drag.otherPositions[prevId]
          if (el) {
            el.classList.remove('displaced')
            if (basePos) el.style.translate = `${basePos.x}px ${basePos.y}px 0px`
          }
        }
      }

      for (const [displacedId, pos] of Object.entries(resolution.displacedPositions)) {
        drag.displacedIds.add(displacedId)
        const el = drag.allElements[displacedId]
        if (el) {
          el.classList.add('displaced')
          el.style.translate = `${pos.x}px ${pos.y}px 0px`
        }
      }
    }
  }, [clearDropGhosts, tickIconDrag, updateDragHint, updateDropGhosts])

  useEffect(() => {
    const handleAltToggle = (event: KeyboardEvent) => {
      if (event.key !== 'Alt') return
      const drag = iconDragRef.current
      if (!drag || !drag.moved) return
      event.preventDefault()
      const lastPending = iconDragPendingRef.current
      const clientX = lastPending ? lastPending.x : drag.startX + drag.lastDelta.x
      const clientY = lastPending ? lastPending.y : drag.startY + drag.lastDelta.y
      const altHeld = event.type === 'keydown'
      applyDragVisuals(drag, clientX, clientY, altHeld)
    }
    window.addEventListener('keydown', handleAltToggle)
    window.addEventListener('keyup', handleAltToggle)
    return () => {
      window.removeEventListener('keydown', handleAltToggle)
      window.removeEventListener('keyup', handleAltToggle)
    }
  }, [applyDragVisuals])

  const startIconDrag = useCallback((event: ReactPointerEvent<HTMLButtonElement>, item: DesktopItem) => {
    if (event.button !== 0) return
    event.stopPropagation()
    const desktop = activeDesktopRef.current
    const desktopVisible = visibleItemsRef.current[desktop] || []
    const positionsMap = iconPositionsByDesktopRef.current[desktop] || {}
    const available = new Set(desktopVisible.map((entry) => entry.id))
    const currentSelected = selectedIdsRef.current
    const ids = (currentSelected.has(item.id) ? [...currentSelected] : [item.id]).filter((id) => available.has(id) && positionsMap[id])
    if (ids.length === 0) return
    const idSet = new Set(ids)
    const origins: Record<string, IconPosition> = {}
    for (const id of ids) origins[id] = positionsMap[id]
    const otherPositions: Record<string, IconPosition> = {}
    for (const entry of desktopVisible) {
      if (!idSet.has(entry.id) && positionsMap[entry.id]) {
        otherPositions[entry.id] = positionsMap[entry.id]
      }
    }

    const originList = Object.values(origins)
    const minX = Math.min(...originList.map((origin) => origin.x))
    const maxX = Math.max(...originList.map((origin) => origin.x))
    const minY = Math.min(...originList.map((origin) => origin.y))
    const maxY = Math.max(...originList.map((origin) => origin.y))
    const metrics = gridMetricsRef.current

    const page = event.currentTarget.closest('.desktop-page')
    const allElements: Record<string, HTMLElement> = {}
    if (page) {
      for (const button of Array.from(page.querySelectorAll<HTMLElement>('.desktop-icon'))) {
        const iconId = button.dataset.iconId
        if (iconId) allElements[iconId] = button
      }
    }
    const elements: Record<string, HTMLElement> = {}
    for (const id of ids) {
      if (allElements[id]) elements[id] = allElements[id]
    }

    suppressIconClickUntilRef.current = 0
    iconDragRef.current = {
      ids,
      anchorId: item.id,
      origins,
      otherPositions,
      desktop,
      startX: event.clientX,
      startY: event.clientY,
      pointerId: event.pointerId,
      moved: false,
      elements,
      allElements,
      displacedIds: new Set<string>(),
      minDeltaX: 12 - minX,
      maxDeltaX: metrics.maxX - maxX,
      minDeltaY: GRID_PADDING_TOP - minY,
      maxDeltaY: metrics.maxY - maxY,
      lastDelta: { x: 0, y: 0 },
      targetDelta: { x: 0, y: 0 },
      currentDelta: { x: 0, y: 0 },
      currentTilt: 0,
      lastFrameTime: 0,
      reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      lastSignature: '',
      lastAlt: event.altKey
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }, [])

  const moveIconDrag = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = iconDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const deltaX = event.clientX - drag.startX
    const deltaY = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 4) return
    event.preventDefault()
    event.stopPropagation()
    if (!drag.moved) {
      drag.moved = true
      drag.lastAlt = event.altKey
      const idSet = new Set(drag.ids)
      for (const [id, element] of Object.entries(drag.allElements)) {
        if (idSet.has(id)) {
          element.classList.add('selected', 'dragging')
        } else {
          element.classList.remove('selected')
        }
      }
      updateDragHint(true, event.altKey)
    }
    iconDragPendingRef.current = { x: event.clientX, y: event.clientY, altKey: event.altKey }
    applyDragVisuals(drag, event.clientX, event.clientY, event.altKey)
  }, [applyDragVisuals, updateDragHint])

  const endIconDrag = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = iconDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (iconDragFrameRef.current) cancelAnimationFrame(iconDragFrameRef.current)
    iconDragFrameRef.current = 0
    iconDragPendingRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    clearDropGhosts()
    updateDragHint(false)

    if (drag.moved) {
      const rawDeltaX = Math.max(drag.minDeltaX, Math.min(event.clientX - drag.startX, drag.maxDeltaX))
      const rawDeltaY = Math.max(drag.minDeltaY, Math.min(event.clientY - drag.startY, drag.maxDeltaY))
      const delta = event.type === 'pointercancel'
        ? drag.lastDelta
        : { x: Math.round(rawDeltaX), y: Math.round(rawDeltaY) }
      const snap = organizerPrefsRef.current.snapToGrid && !(event.type === 'pointercancel' ? drag.lastAlt : event.altKey)
      const resolution = resolveDropPositions({
        dragIds: drag.ids,
        anchorId: drag.anchorId,
        dragOrigins: drag.origins,
        delta,
        otherPositions: drag.otherPositions,
        metrics: gridMetricsRef.current,
        snap
      })

      const settledElements: HTMLElement[] = []
      for (const id of drag.ids) {
        const element = drag.elements[id]
        if (!element) continue
        element.classList.remove('dragging')
        element.classList.add('settling')
        settledElements.push(element)
      }
      // Flush current interpolated transform/translate so CSS spring transitions smoothly into the slot
      if (settledElements.length > 0) void settledElements[0].offsetHeight
      for (const id of drag.ids) {
        const element = drag.elements[id]
        const target = resolution.movedPositions[id]
        if (!element) continue
        if (target) element.style.translate = `${target.x}px ${target.y}px 0px`
        element.style.transform = ''
      }

      for (const prevId of drag.displacedIds) {
        const el = drag.allElements[prevId]
        if (!el) continue
        const finalPos = resolution.displacedPositions[prevId]
        if (finalPos) {
          el.classList.add('displaced')
          el.style.translate = `${finalPos.x}px ${finalPos.y}px 0px`
          settledElements.push(el)
        } else {
          el.classList.remove('displaced')
          const basePos = drag.otherPositions[prevId]
          if (basePos) el.style.translate = `${basePos.x}px ${basePos.y}px 0px`
        }
      }

      for (const [displacedId, finalPos] of Object.entries(resolution.displacedPositions)) {
        const el = drag.allElements[displacedId]
        if (!el || drag.displacedIds.has(displacedId)) continue
        el.classList.add('displaced')
        el.style.translate = `${finalPos.x}px ${finalPos.y}px 0px`
        settledElements.push(el)
      }

      if (settledElements.length > 0) {
        window.clearTimeout(settleTimerRef.current)
        settleTimerRef.current = window.setTimeout(() => {
          for (const el of settledElements) {
            el.classList.remove('settling', 'displaced')
          }
        }, 440)
      }

      const mergedPositions = { ...resolution.movedPositions, ...resolution.displacedPositions }
      const changed = Object.entries(mergedPositions).some(([id, pos]) => {
        const prev = drag.origins[id] || drag.otherPositions[id]
        return !prev || prev.x !== pos.x || prev.y !== pos.y
      })
      if (changed) {
        setIconSettings((current) => current.map((settings, desktop) =>
          desktop === drag.desktop
            ? { ...settings, positions: { ...settings.positions, ...mergedPositions } }
            : settings
        ))
      }
      setSelectedIds(new Set(drag.ids))
      suppressIconClickUntilRef.current = performance.now() + 300
    }

    iconDragRef.current = null
  }, [clearDropGhosts, updateDragHint])

  const selectIconOnClick = useCallback((event: MouseEvent<HTMLButtonElement>, item: DesktopItem) => {
    if (event.ctrlKey || event.metaKey) {
      setSelectedIds((current) => {
        const next = new Set(current)
        if (next.has(item.id)) next.delete(item.id)
        else next.add(item.id)
        return next
      })
      return
    }
    const currentSelected = selectedIdsRef.current
    if (event.shiftKey && currentSelected.size > 0) {
      const ids = (visibleItemsRef.current[activeDesktopRef.current] || []).map((entry) => entry.id)
      const anchor = [...currentSelected].at(-1)
      const start = ids.indexOf(anchor || item.id)
      const end = ids.indexOf(item.id)
      if (start >= 0 && end >= 0) {
        setSelectedIds(new Set(ids.slice(Math.min(start, end), Math.max(start, end) + 1)))
        return
      }
    }
    setSelectedIds(new Set([item.id]))
  }, [])

  const handleIconClick = useCallback((event: MouseEvent<HTMLButtonElement>, item: DesktopItem) => {
    event.stopPropagation()
    if (performance.now() < suppressIconClickUntilRef.current) return
    selectIconOnClick(event, item)
    setContextMenu(null)
  }, [selectIconOnClick])

  const handleIconDoubleClick = useCallback((event: MouseEvent<HTMLButtonElement>, item: DesktopItem) => {
    event.stopPropagation()
    if (performance.now() < suppressIconClickUntilRef.current) return
    void openItemRef.current(item)
  }, [])

  const handleIconContextMenu = useCallback((event: MouseEvent<HTMLButtonElement>, item: DesktopItem) => {
    event.preventDefault()
    event.stopPropagation()
    if (!selectedIdsRef.current.has(item.id)) setSelectedIds(new Set([item.id]))
    setContextMenu({ x: event.clientX, y: event.clientY, item })
  }, [])

  function startSelection(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || event.pointerType === 'touch' || !iconsVisible[activeDesktopRef.current]) return
    if ((event.target as HTMLElement).closest('.desktop-icon, .desktop-note, .context-menu, .settings-panel, .clipboard-panel, .desktop-switcher, .hidden-notes-pill, .hidden-notes-panel, input, textarea, button')) return
    event.preventDefault()
    event.stopPropagation()
    const additive = event.ctrlKey || event.metaKey || event.shiftKey
    const pageRect = event.currentTarget.getBoundingClientRect()
    selectionRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pageRect.left,
      originY: pageRect.top,
      additive,
      base: additive ? new Set(selectedIds) : new Set(),
      moved: false
    }
    if (!additive) setSelectedIds(new Set())
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveSelection(event: ReactPointerEvent<HTMLElement>) {
    const selection = selectionRef.current
    if (!selection || selection.pointerId !== event.pointerId) return
    event.stopPropagation()
    const deltaX = event.clientX - selection.startX
    const deltaY = event.clientY - selection.startY
    if (!selection.moved && Math.hypot(deltaX, deltaY) < 4) return
    if (!selection.moved) {
      selection.moved = true
      event.preventDefault()
    }
    selectionPendingRef.current = { x: event.clientX, y: event.clientY }
    if (selectionFrameRef.current) return
    selectionFrameRef.current = requestAnimationFrame(() => {
      selectionFrameRef.current = 0
      const pending = selectionPendingRef.current
      const activeSelection = selectionRef.current
      selectionPendingRef.current = null
      if (!pending || !activeSelection || activeSelection.pointerId !== selection.pointerId) return
      const width = Math.abs(pending.x - activeSelection.startX)
      const height = Math.abs(pending.y - activeSelection.startY)
      const box = {
        left: Math.min(activeSelection.startX, pending.x),
        top: Math.min(activeSelection.startY, pending.y),
        width,
        height
      }
      setSelectionBox(box)
      const desktop = activeDesktopRef.current
      const localLeft = box.left - activeSelection.originX
      const localTop = box.top - activeSelection.originY
      const hits = visibleItemsByDesktop[desktop].flatMap((item) => {
        const position = iconPositionsByDesktop[desktop][item.id]
        const intersects = position.x < localLeft + box.width && position.x + ICON_WIDTH > localLeft &&
          position.y < localTop + box.height && position.y + ICON_HEIGHT > localTop
        return intersects ? [item.id] : []
      })
      setSelectedIds(new Set(activeSelection.additive ? [...activeSelection.base, ...hits] : hits))
    })
  }

  function endSelection(event: ReactPointerEvent<HTMLElement>) {
    const selection = selectionRef.current
    if (!selection || selection.pointerId !== event.pointerId) return
    if (selectionFrameRef.current) cancelAnimationFrame(selectionFrameRef.current)
    selectionFrameRef.current = 0
    const pending = selectionPendingRef.current
    selectionPendingRef.current = null
    event.stopPropagation()
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!selection.moved && !selection.additive) setSelectedIds(new Set())
    selectionRef.current = null
    setSelectionBox(null)
  }

  function toggleIcon(item: DesktopItem) {
    const settings = iconSettings[activeDesktopRef.current]
    const visible = !settings.hidden.includes(item.id) && !settings.removed.includes(item.id)
    updateCurrentIconSettings((current) => ({
      ...current,
      hidden: visible ? [...new Set([...current.hidden, item.id])] : current.hidden.filter((id) => id !== item.id),
      removed: visible ? current.removed : current.removed.filter((id) => id !== item.id)
    }))
    if (!visible) setCurrentIconsVisible(true)
  }

  function removeIcons(removedItems: DesktopItem[]) {
    if (removedItems.length === 0) return
    const desktop = activeDesktopRef.current
    const ids = new Set(removedItems.map((item) => item.id))
    const snapshot = removedItems.map((item) => ({
      item,
      wasVisible: !currentIconSettings.hidden.includes(item.id) && !currentIconSettings.removed.includes(item.id)
    }))
    updateCurrentIconSettings((current) => ({
      ...current,
      hidden: current.hidden.filter((id) => !ids.has(id)),
      removed: [...new Set([...current.removed, ...removedItems.filter((item) => item.id.startsWith('desktop:')).map((item) => item.id)])],
      custom: current.custom.filter((item) => !ids.has(item.id))
    }))
    setSelectedIds((current) => {
      const next = new Set(current)
      ids.forEach((id) => next.delete(id))
      return next
    })
    setContextMenu(null)
    showToast(`已从桌面 ${desktop + 1} 移除 ${removedItems.length} 个图标，原文件未删除`, {
      label: '撤销',
      run: () => {
        updateCurrentIconSettings((current) => ({
          ...current,
          hidden: snapshot.reduce((hidden, entry) => entry.wasVisible
            ? hidden.filter((id) => id !== entry.item.id)
            : [...new Set([...hidden, entry.item.id])], current.hidden),
          removed: current.removed.filter((id) => !ids.has(id)),
          custom: mergeCustomItems(current.custom, removedItems)
        }))
        showToast(`已恢复 ${removedItems.length} 个图标`)
      }
    })
  }

  function removeIcon(item: DesktopItem) {
    removeIcons([item])
  }

  function addAllIcons() {
    updateCurrentIconSettings((current) => ({ ...current, hidden: [], removed: [] }))
    setCurrentIconsVisible(true)
  }

  function hideIcons(targetItems: DesktopItem[]) {
    if (targetItems.length === 0) return
    const desktop = activeDesktopRef.current
    const ids = new Set(targetItems.map((item) => item.id))
    const previousHidden = iconSettingsRef.current[desktop].hidden
    updateCurrentIconSettings((current) => ({
      ...current,
      hidden: [...new Set([...current.hidden, ...ids])]
    }))
    setSelectedIds((current) => {
      const next = new Set(current)
      ids.forEach((id) => next.delete(id))
      return next
    })
    setContextMenu(null)
    showToast(`已隐藏 ${targetItems.length} 个图标`, {
      label: '撤销',
      run: () => {
        setIconSettings((current) => current.map((settings, index) =>
          index === desktop ? { ...settings, hidden: previousHidden } : settings
        ))
        showToast(`已恢复显示 ${targetItems.length} 个图标`)
      }
    })
  }

  function arrangeDesktop(anchor?: IconLayoutAnchor, nextSort?: IconSortMode) {
    const desktop = activeDesktopRef.current
    const activeAnchor = anchor ?? organizerPrefsRef.current.layoutAnchor
    const activeSort = nextSort ?? sortModeRef.current
    if (anchor) setOrganizerPrefs((current) => ({ ...current, layoutAnchor: anchor }))
    if (nextSort) setSortMode(nextSort)
    const previousPositions = iconSettingsRef.current[desktop].positions
    const desktopVisible = visibleItemsRef.current[desktop] || []
    const nextVisiblePositions = arrangeIconsLayout(desktopVisible, activeSort, activeAnchor, gridMetricsRef.current)
    const preservedPositions: Record<string, IconPosition> = {}
    const visibleIdSet = new Set(desktopVisible.map((entry) => entry.id))
    for (const [id, pos] of Object.entries(previousPositions)) {
      if (!visibleIdSet.has(id)) preservedPositions[id] = pos
    }
    triggerArrangeAnimation(desktop)
    setIconSettings((current) => current.map((settings, index) =>
      index === desktop
        ? { ...settings, positions: { ...preservedPositions, ...nextVisiblePositions } }
        : settings
    ))
    setCurrentIconsVisible(true)
    setContextMenu(null)
    showToast(`已按「${layoutAnchorLabels[activeAnchor]} · ${iconSortLabels[activeSort]}」整理桌面 ${desktop + 1}`, {
      label: '撤销',
      run: () => {
        triggerArrangeAnimation(desktop)
        setIconSettings((current) => current.map((settings, index) =>
          index === desktop ? { ...settings, positions: previousPositions } : settings
        ))
        showToast(`已恢复桌面 ${desktop + 1} 的原图标位置`)
      }
    })
  }

  function snapDesktopToGrid() {
    const desktop = activeDesktopRef.current
    const desktopVisible = visibleItemsRef.current[desktop] || []
    if (desktopVisible.length === 0) return
    const previousPositions = iconSettingsRef.current[desktop].positions
    const currentPositions = iconPositionsByDesktopRef.current[desktop] || {}
    const snapped = snapAllIconsToGrid(desktopVisible, currentPositions, gridMetricsRef.current)
    triggerArrangeAnimation(desktop)
    setIconSettings((current) => current.map((settings, index) =>
      index === desktop
        ? { ...settings, positions: { ...settings.positions, ...snapped } }
        : settings
    ))
    setCurrentIconsVisible(true)
    setContextMenu(null)
    showToast(`已对齐桌面 ${desktop + 1} 的图标到网格`, {
      label: '撤销',
      run: () => {
        triggerArrangeAnimation(desktop)
        setIconSettings((current) => current.map((settings, index) =>
          index === desktop ? { ...settings, positions: previousPositions } : settings
        ))
        showToast(`已恢复桌面 ${desktop + 1} 的原图标位置`)
      }
    })
  }

  function alignSelection(mode: SelectionAlignMode) {
    const desktop = activeDesktopRef.current
    const selected = [...selectedIdsRef.current]
    if (selected.length < 2) return
    const desktopVisible = visibleItemsRef.current[desktop] || []
    const currentPositions = iconPositionsByDesktopRef.current[desktop] || {}
    const aligned = alignSelectedIcons(selected, desktopVisible, currentPositions, mode, gridMetricsRef.current)
    if (Object.keys(aligned).length === 0) return
    const previousPositions = iconSettingsRef.current[desktop].positions
    triggerArrangeAnimation(desktop)
    setIconSettings((current) => current.map((settings, index) =>
      index === desktop
        ? { ...settings, positions: { ...settings.positions, ...aligned } }
        : settings
    ))
    setContextMenu(null)
    const label = mode === 'vertical' ? '垂直对齐' : mode === 'horizontal' ? '水平对齐' : '紧凑排列'
    showToast(`已${label}选中图标`, {
      label: '撤销',
      run: () => {
        triggerArrangeAnimation(desktop)
        setIconSettings((current) => current.map((settings, index) =>
          index === desktop ? { ...settings, positions: previousPositions } : settings
        ))
        showToast(`已撤销${label}`)
      }
    })
  }

  function moveIconsToDesktop(targetDesktop: number, targetItems: DesktopItem[]) {
    const sourceDesktop = activeDesktopRef.current
    if (targetDesktop === sourceDesktop || targetItems.length === 0) return
    const ids = new Set(targetItems.map((item) => item.id))
    const prevSource = iconSettingsRef.current[sourceDesktop]
    const prevTarget = iconSettingsRef.current[targetDesktop]
    const prevTargetVisible = iconsVisibleRef.current[targetDesktop]
    setIconSettings((current) => current.map((settings, index) => {
      if (index === sourceDesktop) {
        return {
          ...settings,
          hidden: settings.hidden.filter((id) => !ids.has(id)),
          removed: [...new Set([...settings.removed, ...targetItems.filter((item) => item.id.startsWith('desktop:')).map((item) => item.id)])],
          custom: settings.custom.filter((item) => !ids.has(item.id))
        }
      }
      if (index === targetDesktop) {
        const nextPositions = { ...settings.positions }
        ids.forEach((id) => { delete nextPositions[id] })
        return {
          ...settings,
          custom: mergeCustomItems(settings.custom, targetItems),
          hidden: settings.hidden.filter((id) => !ids.has(id)),
          removed: settings.removed.filter((id) => !ids.has(id)),
          positions: nextPositions
        }
      }
      return settings
    }))
    setIconsVisible((current) => current.map((visible, index) => index === targetDesktop ? true : visible))
    setSelectedIds(new Set())
    setContextMenu(null)
    showToast(`已将 ${targetItems.length} 个图标移至桌面 ${targetDesktop + 1}`, {
      label: '撤销',
      run: () => {
        setIconSettings((current) => current.map((settings, index) => {
          if (index === sourceDesktop) return prevSource
          if (index === targetDesktop) return prevTarget
          return settings
        }))
        setIconsVisible((current) => current.map((visible, index) => index === targetDesktop ? prevTargetVisible : visible))
        showToast(`已撤回至桌面 ${sourceDesktop + 1}`)
      }
    })
  }

  function cycleIconSort() {
    const next = iconSortModes[(iconSortModes.indexOf(sortMode) + 1) % iconSortModes.length]
    arrangeDesktop(organizerPrefsRef.current.layoutAnchor, next)
  }

  function formatModifiedTime(timestamp: number) {
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '时间未知'
    return new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(timestamp))
  }

  function deleteAllIcons() {
    setSelectedIds(new Set())
    updateCurrentIconSettings((current) => ({
      ...current,
      hidden: [],
      removed: [...new Set([...items, ...current.custom].map((item) => item.id))]
    }))
    setCurrentIconsVisible(false)
  }

  function prepareIconAdditions(picked: DesktopItem[], desktop: number) {
    const settings = iconSettingsRef.current[desktop]
    const available = [...items, ...settings.custom]
    const existingByPath = new Map(available.map((item) => [itemPathKey(item.path), item]))
    const activeIds = new Set(available
      .filter((item) => !settings.hidden.includes(item.id) && !settings.removed.includes(item.id))
      .map((item) => item.id))
    const activePaths = new Set(available
      .filter((item) => activeIds.has(item.id))
      .map((item) => itemPathKey(item.path)))
    const seen = new Set<string>()
    const resolved = picked.flatMap((item) => {
      const existing = existingByPath.get(itemPathKey(item.path)) || item
      const key = itemPathKey(existing.path)
      if (seen.has(key)) return []
      seen.add(key)
      return [existing]
    })
    const additions = resolved.filter((item) => !activeIds.has(item.id) && !activePaths.has(itemPathKey(item.path)))
    return { additions, duplicateCount: resolved.length - additions.length }
  }

  function applyIconAdditions(desktop: number, additions: DesktopItem[]) {
    if (additions.length === 0) return
    const ids = new Set(additions.map((item) => item.id))
    setIconSettings((current) => current.map((settings, index) => index === desktop ? {
      ...settings,
      custom: mergeCustomItems(settings.custom, additions),
      hidden: settings.hidden.filter((id) => !ids.has(id)),
      removed: settings.removed.filter((id) => !ids.has(id))
    } : settings))
    setIconsVisible((current) => current.map((visible, index) => index === desktop ? true : visible))
  }

  async function addIcons(kind: 'file' | 'folder') {
    const api = window.desktopShell
    if (!api) {
      showToast('添加图标仅在 Electron 应用中可用')
      return
    }
    const targetDesktop = activeDesktopRef.current
    try {
      const picked = await api.pickDesktopItems(kind)
      const { additions, duplicateCount } = prepareIconAdditions(picked, targetDesktop)
      if (additions.length === 0) {
        if (picked.length > 0) showToast(`这些图标已经在桌面 ${targetDesktop + 1} 中`)
        return
      }
      applyIconAdditions(targetDesktop, additions)
      setIconsManagerOpen(true)
      showToast(`已添加到桌面 ${targetDesktop + 1}：${additions.length} 个图标${duplicateCount > 0 ? `，${duplicateCount} 个已存在` : ''}`)
    } catch {
      showToast('添加图标失败')
    }
  }

  async function addDroppedPaths(paths: string[]) {
    const api = window.desktopShell
    if (!api || paths.length === 0) return
    const targetDesktop = activeDesktopRef.current
    try {
      const picked = await api.addDroppedPaths(paths)
      const { additions, duplicateCount } = prepareIconAdditions(picked, targetDesktop)
      if (additions.length === 0) {
        if (picked.length > 0) showToast(`这些图标已经在桌面 ${targetDesktop + 1} 中`)
        else showToast('没有找到可添加的文件或文件夹')
        return
      }
      applyIconAdditions(targetDesktop, additions)
      setSelectedIds(new Set([additions[0].id]))
      setIconsManagerOpen(false)
      setContextMenu(null)
      showToast(`已添加到桌面 ${targetDesktop + 1}：${additions.length} 个图标${duplicateCount > 0 ? `，${duplicateCount} 个已存在` : ''}`)
    } catch {
      showToast('添加拖入的文件失败')
    }
  }

  async function toggleWindowMode() {
    const api = window.desktopShell
    if (!api) return
    const next = windowState.mode === 'fullscreen' ? 'window' : 'fullscreen'
    try {
      setWindowState(await api.setWindowMode(next))
    } catch {
      showToast('切换窗口模式失败')
    }
  }

  function hasDraggedFiles(event: ReactDragEvent<HTMLDivElement>) {
    return Array.from(event.dataTransfer.types).includes('Files')
  }

  function handleDragEnter(event: ReactDragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event)) return
    event.preventDefault()
    dropDepthRef.current += 1
    setDropActive(true)
  }

  function handleDragOver(event: ReactDragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  function handleDragLeave(event: ReactDragEvent<HTMLDivElement>) {
    if (dropDepthRef.current === 0) return
    event.preventDefault()
    dropDepthRef.current = Math.max(0, dropDepthRef.current - 1)
    if (dropDepthRef.current === 0) setDropActive(false)
  }

  function handleDrop(event: ReactDragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(event)) return
    event.preventDefault()
    dropDepthRef.current = 0
    setDropActive(false)
    const api = window.desktopShell
    if (!api) return
    const paths = Array.from(event.dataTransfer.files)
      .map((file) => api.getDroppedFilePath(file))
      .filter((path): path is string => typeof path === 'string' && path.length > 0)
    void addDroppedPaths(paths)
  }

  async function chooseWallpaper() {
    try {
      setAppearance(await window.desktopShell?.chooseWallpaper() ?? appearance)
    } catch {
      showToast('选择壁纸失败')
    }
  }

  async function restoreWallpaper() {
    try {
      setAppearance(await window.desktopShell?.resetWallpaper() ?? appearance)
    } catch {
      showToast('恢复 Windows 壁纸失败')
    }
  }

  function clampNotePosition(x: number, y: number, width = noteWidth, height = noteHeight) {
    return {
      x: Math.max(12, Math.min(x, window.innerWidth - width - 12)),
      y: Math.max(12, Math.min(y, window.innerHeight - height - bottomInset - 12))
    }
  }

  function createNote(clientX: number, clientY: number) {
    const position = clampNotePosition(clientX - 24, clientY - 18)
    const note: DesktopNote = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      desktop: activeDesktopRef.current,
      ...position,
      width: noteWidth,
      height: noteHeight,
      text: '',
      createdAt: Date.now(),
      tone: noteTones[notes.length % noteTones.length],
      hidden: false
    }
    setNotes((current) => [...current, note])
    setActiveNoteId(note.id)
    setContextMenu(null)
  }

  function updateNote(id: string, patch: Partial<DesktopNote>) {
    setNotes((current) => current.map((note) => (note.id === id ? { ...note, ...patch } : note)))
  }

  function hideNote(id: string) {
    updateNote(id, { hidden: true })
    if (activeNoteId === id) setActiveNoteId(null)
    if (resizingNoteId === id) setResizingNoteId(null)
    if (resizeRef.current?.id === id) resizeRef.current = null
  }

  function showNote(id: string) {
    updateNote(id, { hidden: false })
    setActiveNoteId(id)
    if (hiddenNotes.length === 1) setHiddenNotesOpen(false)
  }

  function deleteNote(id: string) {
    setNotes((current) => current.filter((note) => note.id !== id))
    if (activeNoteId === id) setActiveNoteId(null)
    if (draggingNoteId === id) setDraggingNoteId(null)
    if (dragRef.current?.id === id) dragRef.current = null
    if (resizingNoteId === id) setResizingNoteId(null)
    if (resizeRef.current?.id === id) resizeRef.current = null
    if (hiddenNotes.length === 1) setHiddenNotesOpen(false)
    showToast('备注已删除')
  }

  function showAllNotes() {
    const desktop = activeDesktopRef.current
    setNotes((current) => current.map((note) => (note.desktop === desktop && note.hidden ? { ...note, hidden: false } : note)))
    setHiddenNotesOpen(false)
    setContextMenu(null)
  }

  function startDrag(event: ReactPointerEvent<HTMLElement>, note: DesktopNote) {
    if ((event.target as HTMLElement).closest('button')) return
    event.preventDefault()
    event.stopPropagation()
    const noteElement = event.currentTarget.closest('.desktop-note') as HTMLElement | null
    if (!noteElement) return
    const rect = noteElement.getBoundingClientRect()
    dragRef.current = {
      id: note.id,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: note.width,
      height: note.height,
      pointerId: event.pointerId,
      element: noteElement,
      baseX: note.x,
      baseY: note.y,
      lastX: note.x,
      lastY: note.y
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setActiveNoteId(note.id)
    setDraggingNoteId(note.id)
  }

  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    noteDragPendingRef.current = { x: event.clientX, y: event.clientY }
    if (noteDragFrameRef.current) return
    noteDragFrameRef.current = requestAnimationFrame(() => {
      noteDragFrameRef.current = 0
      const pending = noteDragPendingRef.current
      const active = dragRef.current
      noteDragPendingRef.current = null
      if (!pending || !active || active.pointerId !== drag.pointerId) return
      const position = clampNotePosition(pending.x - active.offsetX, pending.y - active.offsetY, active.width, active.height)
      active.lastX = position.x
      active.lastY = position.y
      if (active.element) {
        active.element.style.transform = `translate3d(${position.x - active.baseX}px, ${position.y - active.baseY}px, 0)`
      }
    })
  }

  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (noteDragFrameRef.current) cancelAnimationFrame(noteDragFrameRef.current)
    noteDragFrameRef.current = 0
    noteDragPendingRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (drag.element) drag.element.style.transform = ''
    const position = event.type === 'pointercancel'
      ? { x: drag.lastX, y: drag.lastY }
      : clampNotePosition(event.clientX - drag.offsetX, event.clientY - drag.offsetY, drag.width, drag.height)
    if (position.x !== drag.baseX || position.y !== drag.baseY) updateNote(drag.id, position)
    dragRef.current = null
    setDraggingNoteId(null)
  }

  function startResize(event: ReactPointerEvent<HTMLButtonElement>, note: DesktopNote) {
    event.preventDefault()
    event.stopPropagation()
    const noteElement = event.currentTarget.closest('.desktop-note') as HTMLElement | null
    resizeRef.current = {
      id: note.id,
      startX: event.clientX,
      startY: event.clientY,
      x: note.x,
      y: note.y,
      width: note.width,
      height: note.height,
      pointerId: event.pointerId,
      element: noteElement,
      lastWidth: note.width,
      lastHeight: note.height
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setActiveNoteId(note.id)
    setResizingNoteId(note.id)
  }

  function moveResize(event: ReactPointerEvent<HTMLButtonElement>) {
    const resize = resizeRef.current
    if (!resize || resize.pointerId !== event.pointerId) return
    noteResizePendingRef.current = { x: event.clientX, y: event.clientY }
    if (noteResizeFrameRef.current) return
    noteResizeFrameRef.current = requestAnimationFrame(() => {
      noteResizeFrameRef.current = 0
      const pending = noteResizePendingRef.current
      const active = resizeRef.current
      noteResizePendingRef.current = null
      if (!pending || !active || active.pointerId !== resize.pointerId) return
      const maxWidth = Math.max(minNoteWidth, window.innerWidth - active.x - 12)
      const maxHeight = Math.max(minNoteHeight, window.innerHeight - active.y - bottomInset - 12)
      const width = Math.round(Math.max(minNoteWidth, Math.min(active.width + pending.x - active.startX, maxWidth)))
      const height = Math.round(Math.max(minNoteHeight, Math.min(active.height + pending.y - active.startY, maxHeight)))
      active.lastWidth = width
      active.lastHeight = height
      if (active.element) {
        active.element.style.width = `${width}px`
        active.element.style.height = `${height}px`
      }
    })
  }

  function endResize(event: ReactPointerEvent<HTMLButtonElement>) {
    const resize = resizeRef.current
    if (!resize || resize.pointerId !== event.pointerId) return
    if (noteResizeFrameRef.current) cancelAnimationFrame(noteResizeFrameRef.current)
    noteResizeFrameRef.current = 0
    noteResizePendingRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    let width = resize.lastWidth
    let height = resize.lastHeight
    if (event.type !== 'pointercancel') {
      const maxWidth = Math.max(minNoteWidth, window.innerWidth - resize.x - 12)
      const maxHeight = Math.max(minNoteHeight, window.innerHeight - resize.y - bottomInset - 12)
      width = Math.round(Math.max(minNoteWidth, Math.min(resize.width + event.clientX - resize.startX, maxWidth)))
      height = Math.round(Math.max(minNoteHeight, Math.min(resize.height + event.clientY - resize.startY, maxHeight)))
    }
    if (width !== resize.width || height !== resize.height) {
      updateNote(resize.id, { width, height })
    } else if (resize.element) {
      resize.element.style.width = `${width}px`
      resize.element.style.height = `${height}px`
    }
    resizeRef.current = null
    setResizingNoteId(null)
  }

  function showDesktopMenu(event: MouseEvent<HTMLElement>) {
    event.preventDefault()
    setSelectedIds(new Set())
    setAppearanceOpen(false)
    setIconsManagerOpen(false)
    setHardwareOpen(false)
    setContextMenu({ x: event.clientX, y: event.clientY })
  }

  function handleDesktopDoubleClick(event: MouseEvent<HTMLElement>) {
    const target = event.target as HTMLElement
    if (target.closest('.desktop-icon, .dock, .desktop-note, .context-menu, .hidden-notes-pill, .hidden-notes-panel, .appearance-panel, .icons-manager, .clipboard-panel, .hardware-panel, .desktop-switcher')) return
    createNote(event.clientX, event.clientY)
  }

  function shouldIgnoreSwipe(target: EventTarget | null) {
    return target instanceof HTMLElement && Boolean(target.closest('.desktop-icon, .desktop-note, .dock, .context-menu, .settings-panel, .hidden-notes-panel, .clipboard-panel, .hardware-panel, .desktop-switcher, input, textarea'))
  }

  function openClipboard() {
    clipboardReturnOnSelectRef.current = false
    setClipboardPreviewEntry(null)
    setClipboardOpen(true)
    setClipboardQuery('')
    setClipboardActiveIndex(0)
    setClipboardClearArmed(false)
    setContextMenu(null)
    setAppearanceOpen(false)
    setIconsManagerOpen(false)
    setHiddenNotesOpen(false)
    setHardwareOpen(false)
  }

  function closeClipboard() {
    setClipboardPreviewEntry(null)
    clipboardReturnOnSelectRef.current = false
    setClipboardOpen(false)
  }

  function toggleHardware() {
    if (hardwareOpen) {
      setHardwareOpen(false)
      return
    }
    setHardwareOpen(true)
    closeClipboard()
    setContextMenu(null)
    setAppearanceOpen(false)
    setIconsManagerOpen(false)
    setHiddenNotesOpen(false)
  }

  async function copyClipboard(entry: ClipboardEntry) {
    const copied = await window.desktopShell?.copyClipboardEntry(entry.id)
    if (!copied) {
      showToast('无法复制这条记录')
      return
    }
    showToast('已复制到剪贴板，按 Ctrl+V 粘贴')
  }

  async function saveClipboardImage(entry: ClipboardEntry) {
    const savedPath = await window.desktopShell?.saveClipboardImage(entry.id)
    if (savedPath) showToast('图片已保存')
  }

  async function activateClipboardEntry(entry: ClipboardEntry, fromKeyboard = false) {
    if (!fromKeyboard && entry.kind === 'image') {
      setClipboardPreviewEntry(entry)
      return
    }
    if (clipboardReturnOnSelectRef.current) {
      clipboardReturnOnSelectRef.current = false
      setClipboardPreviewEntry(null)
      setClipboardOpen(false)
      const pasted = await window.desktopShell?.pasteClipboardEntry(entry.id)
      if (!pasted) {
        clipboardReturnOnSelectRef.current = true
        setClipboardOpen(true)
        showToast('无法粘贴这条记录')
      }
      return
    }
    await copyClipboard(entry)
  }

  async function updateClipboard(action: 'delete' | 'toggle-pin' | 'clear', id?: string) {
    const api = window.desktopShell
    if (!api) return
    try {
      if (action === 'delete' && id) setClipboardHistory(await api.deleteClipboardEntry(id))
      if (action === 'toggle-pin' && id) setClipboardHistory(await api.toggleClipboardPin(id))
      if (action === 'clear') {
        const previousHistory = clipboardHistory
        setClipboardHistory(await api.clearClipboardHistory())
        setClipboardClearArmed(false)
        showToast(`已清空 ${previousHistory.length} 条剪贴板记录`, {
          label: '撤销',
          run: () => {
            void api.restoreClipboardEntries(previousHistory).then((restored) => {
              setClipboardHistory(restored)
              showToast('剪贴板记录已恢复')
            }).catch(() => showToast('恢复剪贴板记录失败'))
          }
        })
      }
    } catch {
      showToast('剪贴板历史保存失败')
    }
  }

  function handleClipboardKeys(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (clipboardPreviewEntry) setClipboardPreviewEntry(null)
      else closeClipboard()
      return
    }
    if (!filteredClipboardHistory.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setClipboardActiveIndex((index) => (index + direction + filteredClipboardHistory.length) % filteredClipboardHistory.length)
    }
    if (event.key === 'Enter') {
      const entry = filteredClipboardHistory[clipboardActiveIndex]
      if (!entry) return
      event.preventDefault()
      void activateClipboardEntry(entry, true)
    }
  }

  function clipboardFileName(path: string) {
    return path.split(/[\\/]/).filter(Boolean).pop() || path
  }

  function clipboardTime(timestamp: number) {
    const date = new Date(timestamp)
    const today = new Date()
    const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
    return date.toDateString() === today.toDateString()
      ? time
      : new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
  }

  function startSwipe(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' || shouldIgnoreSwipe(event.target) || swipeRef.current) return
    swipeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offset: 0,
      horizontal: false
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setSwiping(true)
  }

  function moveSwipe(event: ReactPointerEvent<HTMLDivElement>) {
    const swipe = swipeRef.current
    if (!swipe || swipe.pointerId !== event.pointerId) return
    const deltaX = event.clientX - swipe.startX
    const deltaY = event.clientY - swipe.startY
    if (!swipe.horizontal && Math.abs(deltaX) > 8 && Math.abs(deltaX) > Math.abs(deltaY)) {
      swipe.horizontal = true
      revealDesktopSwitcher()
    }
    if (!swipe.horizontal) return
    event.preventDefault()
    const atEdge = (activeDesktopRef.current === 0 && deltaX > 0) || (activeDesktopRef.current === desktopCount - 1 && deltaX < 0)
    swipe.offset = Math.max(-window.innerWidth * 0.8, Math.min(window.innerWidth * 0.8, deltaX * (atEdge ? 0.28 : 1)))
    setSwipeOffset(swipe.offset)
  }

  function endSwipe(event: ReactPointerEvent<HTMLDivElement>) {
    const swipe = swipeRef.current
    if (!swipe || swipe.pointerId !== event.pointerId) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (swipe.horizontal && Math.abs(swipe.offset) >= Math.min(120, window.innerWidth * 0.12)) {
      selectDesktop(activeDesktopRef.current - Math.sign(swipe.offset))
    }
    swipeRef.current = null
    setSwipeOffset(0)
    setSwiping(false)
  }

  function handleWheel(event: ReactWheelEvent<HTMLDivElement>) {
    if (event.ctrlKey || shouldIgnoreSwipe(event.target)) return
    const delta = (event.shiftKey ? event.deltaY : event.deltaX) * (event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? window.innerWidth : 1)
    if (Math.abs(delta) < 2) return
    const now = performance.now()
    if (now - wheelTimeRef.current > 180) wheelOffsetRef.current = 0
    wheelTimeRef.current = now
    wheelOffsetRef.current += delta
    if (Math.abs(wheelOffsetRef.current) < 64 || now < wheelSwitchLockRef.current) return
    selectDesktop(activeDesktopRef.current + (wheelOffsetRef.current < 0 ? 1 : -1))
    wheelOffsetRef.current = 0
    wheelSwitchLockRef.current = now + 480
  }

  const menuItems = contextMenu?.item
    ? (selectedIds.has(contextMenu.item.id) && selectedIds.size > 1
        ? visibleItemsByDesktop[activeDesktop].filter((entry) => selectedIds.has(entry.id))
        : [contextMenu.item])
    : []
  const menuLeft = contextMenu ? Math.min(contextMenu.x, window.innerWidth - 232) : 0
  const menuTop = contextMenu
    ? Math.max(12, Math.min(contextMenu.y, window.innerHeight - bottomInset - (contextMenu.item ? (menuItems.length > 1 ? 300 : 256) : 436)))
    : 0

  function handleDockProximity(event: MouseEvent<HTMLDivElement>) {
    if (iconDragRef.current || selectionRef.current || dragRef.current || resizeRef.current) return
    const bottomThreshold = window.innerHeight - bottomInset - 120
    if (event.clientY < bottomThreshold) {
      if (dockRevealed) setDockRevealed(false)
      return
    }
    const overDock = Boolean((event.target as HTMLElement).closest('.dock'))
    const nearDock = event.clientY >= window.innerHeight - bottomInset - 48 &&
      Math.abs(event.clientX - window.innerWidth / 2) <= 360
    const revealed = overDock || nearDock
    if (revealed !== dockRevealed) setDockRevealed(revealed)
  }

  return (
    <div
      className={`desktop${windowState.mode === 'window' ? ' windowed' : ''}`}
      style={{
        backgroundColor: appearance.color,
        backgroundImage: appearance.mode === 'wallpaper'
          ? wallpaperUrl ? `url("${wallpaperUrl}")` : undefined
          : 'none',
        '--bottom-inset': `${bottomInset}px`
      } as CSSProperties}
      onMouseMove={handleDockProximity}
      onMouseLeave={() => setDockRevealed(false)}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {appearance.mode === 'wallpaper' && <div className="wallpaper-shade" />}
      {loading && <div className="desktop-loading"><RefreshCw size={14} />正在读取桌面</div>}
      <div ref={dragHintRef} className="drag-status-pill" aria-hidden="true" />

      {windowState.mode === 'window' && (
        <header
          className="window-titlebar"
          onDoubleClick={() => void window.desktopShell?.toggleMaximize()}
        >
          <div className="window-title">
            <AppWindow size={14} />
            <strong>FlowDesk</strong>
            <span>从 Windows 拖入文件或文件夹</span>
          </div>
          <div className="window-controls">
            <button aria-label="最小化窗口" title="最小化到任务栏" onClick={() => window.desktopShell?.minimize()}><Minus size={15} /></button>
            <button
              aria-label={windowState.maximized ? '还原窗口' : '最大化窗口'}
              title={windowState.maximized ? '还原' : '最大化'}
              onClick={() => window.desktopShell?.toggleMaximize()}
            >
              {windowState.maximized ? <Copy size={13} /> : <Maximize2 size={13} />}
            </button>
            <button aria-label="回到全屏" title="回到全屏 · Alt+Enter" onClick={() => void toggleWindowMode()}><Monitor size={14} /></button>
            <button className="window-close" aria-label="隐藏窗口" title="隐藏到 Windows 桌面" onClick={() => window.desktopShell?.hideWindow()}><X size={15} /></button>
          </div>
        </header>
      )}

      {dropActive && (
        <div className="drop-overlay">
          <div className="drop-card">
            <span><Plus size={26} /></span>
            <strong>添加到桌面 {activeDesktop + 1}</strong>
            <small>文件、文件夹或快捷方式 · 不会移动原文件</small>
          </div>
        </div>
      )}

      {selectionBox && (
        <div
          className="selection-marquee"
          style={{
            left: selectionBox.left,
            top: selectionBox.top,
            width: selectionBox.width,
            height: selectionBox.height
          }}
        />
      )}

      {onboardingVisible && !loading && (
        <aside className="onboarding-card" aria-label="FlowDesk 使用提示">
          <header>
            <strong>几个顺手的操作</strong>
            <button aria-label="关闭使用提示" onClick={dismissOnboarding}><X size={14} /></button>
          </header>
          <div><span className="onboarding-key">双击</span><span>桌面空白处，新建便签</span></div>
          <div><span className="onboarding-key">右键</span><span>管理图标、更换背景</span></div>
          <div><span className="onboarding-key">Ctrl+Shift+V</span><span>打开剪贴板历史</span></div>
          <small>提示会自动消失，之后不会打扰你</small>
        </aside>
      )}

      <div
        className="desktop-viewport"
        onPointerDown={startSwipe}
        onPointerMove={moveSwipe}
        onPointerUp={endSwipe}
        onPointerCancel={endSwipe}
        onWheel={handleWheel}
      >
        <div
          className={`desktop-track ${swiping ? 'swiping' : ''}`}
          style={{ transform: `translate3d(calc(${-activeDesktop * 100}% + ${swipeOffset}px), 0, 0)` }}
        >
          {desktopIndices.map((desktop) => (
            <section
              key={desktop}
              className={`desktop-page ${desktop === activeDesktop ? 'active' : ''}`}
              aria-label={`桌面 ${desktop + 1}`}
              aria-hidden={desktop !== activeDesktop}
              inert={desktop !== activeDesktop}
              onContextMenu={showDesktopMenu}
              onDoubleClick={handleDesktopDoubleClick}
              onPointerDown={startSelection}
              onPointerMove={moveSelection}
              onPointerUp={endSelection}
              onPointerCancel={endSelection}
              onClick={() => {
                setContextMenu(null)
                setHiddenNotesOpen(false)
                setAppearanceOpen(false)
                setIconsManagerOpen(false)
                setClipboardOpen(false)
                setHardwareOpen(false)
              }}
            >
              {iconsVisible[desktop] && (
                <div className={`desktop-icons${arrangingDesktop === desktop ? ' arranging' : ''}`} aria-label={`桌面 ${desktop + 1} 图标`}>
                  <div
                    className="icon-drop-ghost-layer"
                    ref={desktop === activeDesktop ? dropGhostLayerRef : undefined}
                    aria-hidden="true"
                  />
                  {visibleItemsByDesktop[desktop].map((item, index) => {
                    const position = iconPositionsByDesktop[desktop][item.id]
                    return (
                      <DesktopIconButton
                        key={item.id}
                        item={item}
                        x={position.x}
                        y={position.y}
                        index={index}
                        selected={selectedIds.has(item.id)}
                        nativeIcon={nativeIcons[item.path]}
                        Icon={itemIcon(item)}
                        onPointerDown={startIconDrag}
                        onPointerMove={moveIconDrag}
                        onPointerUp={endIconDrag}
                        onPointerCancel={endIconDrag}
                        onClick={handleIconClick}
                        onDoubleClick={handleIconDoubleClick}
                        onContextMenu={handleIconContextMenu}
                      />
                    )
                  })}
                </div>
              )}

              {visibleNotesByDesktop[desktop].map((note) => {
                const time = noteTimeFormatter.format(note.createdAt)
                return (
                  <article
                    key={note.id}
                    className={`desktop-note tone-${note.tone} ${activeNoteId === note.id ? 'active' : ''} ${draggingNoteId === note.id ? 'dragging' : ''} ${resizingNoteId === note.id ? 'resizing' : ''}`}
                    style={{ left: note.x, top: note.y, width: note.width, height: note.height }}
                    onPointerDown={() => setActiveNoteId(note.id)}
                    onContextMenu={(event) => event.stopPropagation()}
                  >
                    <header
                      className="note-header"
                      onPointerDown={(event) => startDrag(event, note)}
                      onPointerMove={moveDrag}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                    >
                      <GripVertical size={14} />
                      <span className="note-time">备注 · {time}</span>
                      <button aria-label="隐藏便签" onPointerDown={(event) => event.stopPropagation()} onClick={() => hideNote(note.id)}>
                        <EyeOff size={14} />
                      </button>
                      <button className="danger" aria-label="删除便签" onPointerDown={(event) => event.stopPropagation()} onClick={() => deleteNote(note.id)}>
                        <Trash2 size={14} />
                      </button>
                    </header>
                    <textarea
                      autoFocus={activeNoteId === note.id}
                      value={note.text}
                      onChange={(event) => updateNote(note.id, { text: event.target.value })}
                      onFocus={() => setActiveNoteId(note.id)}
                      placeholder="写下事件、想法或待办…"
                      aria-label={`桌面 ${desktop + 1} 备注`}
                    />
                    <button
                      className="note-resize-handle"
                      aria-label="调整备注大小"
                      onPointerDown={(event) => startResize(event, note)}
                      onPointerMove={moveResize}
                      onPointerUp={endResize}
                      onPointerCancel={endResize}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <Maximize2 size={12} />
                    </button>
                  </article>
                )
              })}
            </section>
          ))}
        </div>
      </div>

      {hiddenNotes.length > 0 && (
        <button
          className="hidden-notes-pill"
          onClick={(event) => {
            event.stopPropagation()
            setHiddenNotesOpen((open) => !open)
          }}
        >
          <EyeOff size={13} />
          {hiddenNotes.length} 条隐藏便签
        </button>
      )}

      {hiddenNotesOpen && hiddenNotes.length > 0 && (
        <div
          className="hidden-notes-panel"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="hidden-notes-heading">
            <strong>隐藏便签</strong>
            <button onClick={showAllNotes}>全部显示</button>
            <button className="panel-close" aria-label="关闭隐藏便签列表" onClick={() => setHiddenNotesOpen(false)}><X size={14} /></button>
          </div>
          <div className="hidden-notes-list">
            {hiddenNotes.map((note) => {
              const time = new Intl.DateTimeFormat('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
              }).format(note.createdAt)
              return (
                <div className="hidden-note-row" key={note.id}>
                  <span className="hidden-note-copy">
                    <strong>{note.text.trim() || '空白备注'}</strong>
                    <small>备注 · {time}</small>
                  </span>
                  <button aria-label="显示便签" onClick={() => showNote(note.id)}><Eye size={14} /></button>
                  <button className="danger" aria-label="删除隐藏便签" onClick={() => deleteNote(note.id)}><Trash2 size={14} /></button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {appearanceOpen && (
        <section
          className="settings-panel appearance-panel"
          aria-label="桌面外观设置"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <header className="settings-panel-header">
            <strong>桌面外观</strong>
            <button className="panel-close" aria-label="关闭桌面外观" onClick={() => setAppearanceOpen(false)}><X size={14} /></button>
          </header>
          <div className="appearance-body">
            <span className="setting-label">背景类型</span>
            <div className="segmented-control">
              <button className={appearance.mode === 'wallpaper' ? 'active' : ''} onClick={() => setAppearance((current) => ({ ...current, mode: 'wallpaper' }))}>
                <Image size={15} />壁纸
              </button>
              <button className={appearance.mode === 'color' ? 'active' : ''} onClick={() => setAppearance((current) => ({ ...current, mode: 'color' }))}>
                <Palette size={15} />颜色
              </button>
            </div>
            {appearance.mode === 'wallpaper' ? (
              <>
                <div
                  className="wallpaper-preview"
                  style={{ backgroundImage: wallpaperUrl ? `url("${wallpaperUrl}")` : undefined }}
                >
                  {!appearance.wallpaperPath && <span>默认渐变背景</span>}
                </div>
                <div className="appearance-actions">
                  <button onClick={() => void chooseWallpaper()}><Image size={15} />选择壁纸</button>
                  <button onClick={() => void restoreWallpaper()}><RefreshCw size={15} />恢复 Windows</button>
                </div>
                <p className="setting-hint">当前：{appearance.wallpaperSource === 'custom' ? '自定义壁纸' : 'Windows 壁纸'}</p>
              </>
            ) : (
              <>
                <div className="color-preview" style={{ backgroundColor: appearance.color }} />
                <div className="color-swatches">
                  {backgroundColors.map((color) => (
                    <button
                      key={color}
                      className={appearance.color.toLowerCase() === color.toLowerCase() ? 'selected' : ''}
                      style={{ backgroundColor: color }}
                      aria-label={`背景颜色 ${color}`}
                      onClick={() => setAppearance((current) => ({ ...current, color }))}
                    />
                  ))}
                </div>
                <label className="color-picker-label">
                  <span>自定义颜色</span>
                  <input
                    type="color"
                    value={appearance.color}
                    onChange={(event) => setAppearance((current) => ({ ...current, color: event.target.value }))}
                  />
                </label>
              </>
            )}
          </div>
        </section>
      )}

      {iconsManagerOpen && (
        <section
          className="settings-panel icons-manager"
          aria-label={`桌面 ${activeDesktop + 1} 图标管理`}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <header className="settings-panel-header icons-manager-header">
            <strong>桌面 {activeDesktop + 1} 图标</strong>
            <button className="header-action" onClick={() => void addIcons('file')}><Plus size={14} />添加文件</button>
            <button className="header-action" onClick={() => void addIcons('folder')}><Folder size={14} />添加文件夹</button>
            <button className="header-action" onClick={allIconsVisible ? deleteAllIcons : addAllIcons}>
              {allIconsVisible ? '全部删除' : '全部添加'}
            </button>
            <button className="panel-close" aria-label="关闭图标管理" onClick={() => setIconsManagerOpen(false)}><X size={14} /></button>
          </header>
          <div className="icons-manager-toolbar">
            <label className="icons-manager-filter">
              <Search size={13} />
              <input
                value={iconManagerQuery}
                onChange={(event) => setIconManagerQuery(event.target.value)}
                placeholder="筛选图标…"
                aria-label="筛选桌面图标"
              />
              {iconManagerQuery && <button aria-label="清除图标筛选" onClick={() => setIconManagerQuery('')}><X size={12} /></button>}
            </label>
            <label>
              <span>排序</span>
              <select
                aria-label="图标排序方式"
                value={sortMode}
                onChange={(event) => arrangeDesktop(organizerPrefs.layoutAnchor, event.target.value as IconSortMode)}
              >
                {iconSortModes.map((mode) => <option key={mode} value={mode}>{iconSortLabels[mode]}</option>)}
              </select>
            </label>
            <span className="icons-manager-sort-hint">{filteredManagerItems.length} / {sortedItems.length} 项</span>
            <button className="header-action" onClick={() => arrangeDesktop()}><LayoutGrid size={14} />重排桌面</button>
          </div>
          <div className="icons-manager-organize">
            <span className="icons-manager-organize-label">排布</span>
            <div className="icons-manager-presets" role="group" aria-label="排布预设">
              {layoutAnchors.map((anchor) => (
                <button
                  key={anchor}
                  className={organizerPrefs.layoutAnchor === anchor ? 'active' : ''}
                  onClick={() => arrangeDesktop(anchor)}
                >
                  {layoutAnchorLabels[anchor]}
                </button>
              ))}
            </div>
            <button className="icons-manager-chip" onClick={snapDesktopToGrid} title="将所有图标对齐到最近网格（Alt+Shift+A）">
              <Grid2x2 size={13} />对齐网格
            </button>
            <button
              className={`icons-manager-chip${organizerPrefs.snapToGrid ? ' active' : ''}`}
              onClick={() => setOrganizerPrefs((current) => {
                const next = !current.snapToGrid
                showToast(next ? '已开启网格吸附（按住 Alt 可自由微调）' : '已关闭网格吸附（自由摆放）')
                return { ...current, snapToGrid: next }
              })}
              title="切换网格吸附（Alt+G）"
            >
              <Magnet size={13} />网格吸附
            </button>
          </div>
          <div className="icons-manager-list">
            {(sortMode === 'kind' ? managerGroups : [{ label: '', items: filteredManagerItems }]).map((group) => (
              <div className="icon-manager-group" key={group.label || 'all'}>
                {group.label && <div className="icon-manager-group-title"><span>{group.label}</span><small>{group.items.length}</small></div>}
                {group.items.map((item) => {
                  const Icon = itemIcon(item)
                  const visible = !currentIconSettings.hidden.includes(item.id) && !currentIconSettings.removed.includes(item.id)
                  return (
                    <div className="icon-manager-row" key={item.id} title={item.path}>
                      <span className={`icon-manager-glyph tone-${item.kind}`}>
                        {nativeIcons[item.path]
                          ? <img className="native-file-icon" src={nativeIcons[item.path]} alt="" draggable={false} decoding="async" />
                          : <Icon size={19} strokeWidth={1.6} />}
                      </span>
                      <span className="icon-manager-copy">
                        <strong>{displayName(item.name, item.kind)}</strong>
                        <small>
                          {item.id.startsWith('desktop:') ? 'Windows 桌面' : '自定义图标'}
                          {(sortMode === 'time-desc' || sortMode === 'time-asc') && ` · ${formatModifiedTime(item.modifiedAt)}`}
                        </small>
                      </span>
                      <button
                        aria-label={visible ? '隐藏图标' : '重新添加图标'}
                        title={visible ? '隐藏' : '重新显示'}
                        onClick={() => toggleIcon(item)}
                      >
                        {visible ? <EyeOff size={15} /> : <Plus size={15} />}
                      </button>
                      <button className="danger" aria-label="移除图标" title="移除" onClick={() => removeIcon(item)}><Trash2 size={15} /></button>
                    </div>
                  )
                })}
              </div>
            ))}
            {filteredManagerItems.length === 0 && (
              <div className="icons-manager-empty">
                {iconManagerQuery ? <Search size={24} /> : <LayoutGrid size={24} />}
                <span>{iconManagerQuery ? '没有匹配的图标' : '还没有桌面图标'}</span>
                {iconManagerQuery ? (
                  <button onClick={() => setIconManagerQuery('')}>清除筛选</button>
                ) : (
                  <>
                    <button onClick={() => void addIcons('file')}><Plus size={14} />添加文件</button>
                    <button onClick={() => void addIcons('folder')}><Folder size={14} />添加文件夹</button>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="icons-manager-footer">桌面 {activeDesktop + 1} · 移除仅影响 FlowDesk，不会删除原文件</div>
        </section>
      )}

      {clipboardOpen && (
        <section
          className="clipboard-panel"
          role="dialog"
          aria-label="剪贴板历史"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
          onKeyDown={handleClipboardKeys}
        >
          <header className="clipboard-header">
            <div className="clipboard-title"><Clipboard size={15} /><strong>剪贴板历史</strong></div>
            <span className="clipboard-shortcut">Ctrl+Shift+V</span>
            <button className="panel-close" aria-label="关闭剪贴板历史" onClick={closeClipboard}><X size={14} /></button>
          </header>
          <label className="clipboard-search">
            <Search size={15} />
            <input
              ref={clipboardSearchRef}
              value={clipboardQuery}
              onChange={(event) => {
                setClipboardQuery(event.target.value)
                setClipboardActiveIndex(0)
                setClipboardClearArmed(false)
              }}
              placeholder="搜索文字或文件…"
              aria-label="搜索剪贴板历史"
            />
            {clipboardQuery && <button aria-label="清除搜索" onClick={() => { setClipboardQuery(''); setClipboardActiveIndex(0) }}><X size={13} /></button>}
          </label>
          <div className="clipboard-list" ref={clipboardListRef} role="listbox" aria-label="剪贴板记录">
            {filteredClipboardHistory.map((entry, index) => (
              <div
                key={entry.id}
                id={`clipboard-entry-${entry.id}`}
                className={`clipboard-entry${index === clipboardActiveIndex ? ' active' : ''}`}
                role="option"
                aria-selected={index === clipboardActiveIndex}
                data-active={index === clipboardActiveIndex}
                onMouseMove={() => setClipboardActiveIndex(index)}
                onClick={() => void activateClipboardEntry(entry)}
              >
                {entry.kind === 'image' ? (
                  <img className="clipboard-image" src={entry.imageDataUrl} alt="剪贴板图片预览" />
                ) : (
                  <span className={`clipboard-kind tone-${entry.kind}`}>
                    {entry.kind === 'files' ? <Folder size={18} /> : <FileText size={18} />}
                  </span>
                )}
                <span className="clipboard-copy">
                  <strong>
                    {entry.kind === 'files'
                      ? entry.files.slice(0, 2).map(clipboardFileName).join('、') + (entry.files.length > 2 ? ` 等 ${entry.files.length} 项` : '')
                      : entry.kind === 'image'
                        ? '剪贴板图片'
                        : entry.text}
                  </strong>
                  <small>{entry.kind === 'files' ? `${entry.files.length} 个文件` : entry.kind === 'image' ? '图片 · 点击预览' : '文字'} · {clipboardTime(entry.createdAt)}</small>
                </span>
                {entry.kind === 'image' && (
                  <button
                    aria-label="预览图片"
                    title="预览图片"
                    onClick={(event) => { event.stopPropagation(); setClipboardPreviewEntry(entry) }}
                  >
                    <Eye size={14} />
                  </button>
                )}
                <button
                  aria-label="复制到剪贴板"
                  title="复制到剪贴板"
                  onClick={(event) => { event.stopPropagation(); void copyClipboard(entry) }}
                >
                  <Copy size={14} />
                </button>
                <button
                  className={entry.pinned ? 'pinned' : ''}
                  aria-label={entry.pinned ? '取消固定' : '固定记录'}
                  title={entry.pinned ? '取消固定' : '固定记录'}
                  onClick={(event) => { event.stopPropagation(); void updateClipboard('toggle-pin', entry.id) }}
                >
                  <Pin size={14} />
                </button>
                <button
                  className="danger"
                  aria-label="删除记录"
                  title="删除记录"
                  onClick={(event) => { event.stopPropagation(); void updateClipboard('delete', entry.id) }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {filteredClipboardHistory.length === 0 && (
              <div className="clipboard-empty">
                <Clipboard size={25} />
                <strong>{clipboardQuery ? '没有匹配的记录' : '还没有剪贴板记录'}</strong>
                <span>{clipboardQuery ? '换个关键词试试' : '复制文字、图片或文件后会自动出现在这里'}</span>
              </div>
            )}
          </div>
          <footer className="clipboard-footer">
            <span className={clipboardListening ? '' : 'clipboard-warning'}>{clipboardListening ? '本机保存 · 50 条 / 7 天' : '监听未启动，请重启 FlowDesk'}</span>
            <span className="clipboard-keys">点击图片预览 · Enter 复制</span>
            <button
              className={clipboardClearArmed ? 'confirm' : ''}
              disabled={clipboardHistory.length === 0}
              onClick={() => {
                if (!clipboardClearArmed) {
                  setClipboardClearArmed(true)
                  return
                }
                void updateClipboard('clear')
              }}
            >
              {clipboardClearArmed ? '确认清空' : '清空'}
            </button>
          </footer>
        </section>
      )}

      {clipboardPreviewEntry && clipboardPreviewEntry.kind === 'image' && (
        <div
          className="clipboard-preview-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="剪贴板图片预览"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            setClipboardPreviewEntry(null)
          }}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <div
            className="clipboard-preview-dialog"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="clipboard-preview-header">
              <strong>图片预览</strong>
              <span>{clipboardTime(clipboardPreviewEntry.createdAt)}</span>
              <button
                className="panel-close"
                aria-label="关闭图片预览"
                onClick={() => setClipboardPreviewEntry(null)}
              >
                <X size={15} />
              </button>
            </header>
            <div className="clipboard-preview-stage">
              <img src={clipboardPreviewEntry.imageDataUrl} alt="剪贴板图片预览" draggable={false} />
            </div>
            <footer className="clipboard-preview-footer">
              <button
                className="primary"
                onClick={() => void copyClipboard(clipboardPreviewEntry)}
              >
                <Copy size={14} />复制图片
              </button>
              <button
                onClick={() => void saveClipboardImage(clipboardPreviewEntry)}
              >
                <Download size={14} />另存为 PNG
              </button>
            </footer>
          </div>
        </div>
      )}

      {hardwareOpen && (
        <section
          className="hardware-panel"
          role="dialog"
          aria-label="硬件状态"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <header className="hardware-header">
            <div className="hardware-title"><Activity size={15} /><strong>硬件状态</strong><span className="hardware-live"><i />实时</span></div>
            <button className="panel-close" aria-label="关闭硬件状态" onClick={() => setHardwareOpen(false)}><X size={14} /></button>
          </header>
          <div className="hardware-body">
            {[
              { key: 'cpu', label: 'CPU', icon: Cpu, data: hardwareMetrics?.cpu },
              { key: 'gpu', label: 'GPU', icon: Monitor, data: hardwareMetrics?.gpu }
            ].map((group) => {
              const Icon = group.icon
              const usage = group.data?.usage ?? null
              const temperature = group.data?.temperature ?? null
              const power = group.data?.power ?? null
              return (
                <div className={`hardware-group ${group.key}`} key={group.key}>
                  <div className="hardware-device">
                    <span className="hardware-device-icon"><Icon size={18} strokeWidth={1.7} /></span>
                    <span className="hardware-device-copy">
                      <strong>{group.label}</strong>
                      <small title={group.data?.name}>{group.data?.name || group.label}</small>
                    </span>
                  </div>
                  <div className="hardware-metrics">
                    <div className={`hardware-metric${usage !== null && usage >= 90 ? ' hot' : ''}`}>
                      <span className="hardware-metric-label"><Activity size={12} />占用率</span>
                      <strong>{formatHardwareValue(usage, '%')}</strong>
                      <span className="hardware-meter"><i style={{ width: `${usage ?? 0}%` }} /></span>
                    </div>
                    <div className={`hardware-metric${temperature !== null && temperature >= 80 ? ' hot' : ''}`}>
                      <span className="hardware-metric-label"><Thermometer size={12} />温度</span>
                      <strong>{formatHardwareValue(temperature, '°')}</strong>
                    </div>
                    <div className="hardware-metric">
                      <span className="hardware-metric-label"><Zap size={12} />功耗</span>
                      <strong>{formatHardwareValue(power, ' W', 1)}</strong>
                    </div>
                  </div>
                  <div className="hardware-trend" aria-label={`${group.label} 占用率趋势`}>
                    <span className="hardware-trend-label">近 60 秒</span>
                    <svg className="hardware-trend-svg" viewBox="0 0 200 32" preserveAspectRatio="none" role="img">
                      {(() => {
                        const points = buildSparklinePoints(hardwareHistory[group.key as 'cpu' | 'gpu'], 200, 32)
                        return points
                          ? <polyline points={points} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                          : <line x1="0" y1="31" x2="200" y2="31" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                      })()}
                    </svg>
                  </div>
                </div>
              )
            })}
          </div>
          <footer className="hardware-footer">
            <span>{hardwareMetrics ? `更新于 ${new Date(hardwareMetrics.updatedAt).toLocaleTimeString('zh-CN', { hour12: false })}` : '正在读取硬件状态…'}</span>
            <span>{hardwareMetrics?.cpu.temperature === null ? 'CPU 温度/功耗暂不可用' : '每 2 秒刷新 · 关闭后停止采样'}</span>
          </footer>
        </section>
      )}

      <div
        className={`desktop-switcher${desktopSwitcherVisible ? ' visible' : ''}`}
        aria-label="切换桌面"
        aria-hidden={!desktopSwitcherVisible}
        inert={!desktopSwitcherVisible}
      >
        {desktopIndices.map((desktop) => (
          <button
            key={desktop}
            className={desktop === activeDesktop ? 'active' : ''}
            aria-label={`切换到桌面 ${desktop + 1}`}
            aria-current={desktop === activeDesktop ? 'page' : undefined}
            title={`桌面 ${desktop + 1} · Alt+${desktop + 1}`}
            onClick={(event) => {
              event.stopPropagation()
              selectDesktop(desktop)
            }}
          >
            {desktop + 1}
          </button>
        ))}
      </div>

      <div className={`dock${dockRevealed ? ' revealed' : ''}`} onMouseLeave={() => setHoveredDockIndex(null)} aria-label="应用程序 Dock">
        {dockApps.map((app, index) => {
          const Icon = app.icon
          const distance = hoveredDockIndex === null ? 2 : Math.abs(index - hoveredDockIndex)
          const scale = distance === 0 ? 1.26 : distance === 1 ? 1.11 : 1
          const lift = distance === 0 ? -10 : distance === 1 ? -5 : 0
          return (
            <button
              key={app.id}
              className="dock-item"
              style={{ transform: `translateY(${lift}px) scale(${scale})` }}
              onMouseEnter={() => setHoveredDockIndex(index)}
              onClick={() => {
                if (app.id === 'clipboard') openClipboard()
                else if (app.id === 'hardware') toggleHardware()
                else void launchApp(app.id, app.label)
              }}
              aria-label={app.label}
              title={app.id === 'clipboard' ? '剪贴板历史 · Ctrl+Shift+V' : app.id === 'hardware' ? 'CPU / GPU 实时状态' : app.label}
            >
              <span className={`dock-icon tone-${app.tone}`}><Icon size={25} strokeWidth={1.65} /></span>
              <span className="dock-tooltip">{app.label}</span>
              {((app.id === 'hardware' && hardwareOpen) || launchedApps.has(app.id)) && <span className="dock-running" />}
            </button>
          )
        })}
      </div>

      {contextMenu && (
        <div
          className="context-menu"
          style={{ left: menuLeft, top: menuTop }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {contextMenu.item ? (
            <>
              <div className="context-menu-title">
                {menuItems.length > 1 ? `已选中 ${menuItems.length} 个图标` : displayName(contextMenu.item.name, contextMenu.item.kind)}
              </div>
              <button onClick={() => { setContextMenu(null); menuItems.forEach((entry) => void openItem(entry)) }}>
                <AppWindow size={15} />打开{menuItems.length > 1 ? ` (${menuItems.length})` : ''}<CornerDownLeft size={13} />
              </button>
              {menuItems.length === 1 && (
                <button onClick={() => void revealItem(menuItems[0])}><FolderOpen size={15} />在文件资源管理器中显示</button>
              )}
              {menuItems.length >= 2 && (
                <>
                  <div className="context-menu-section-label">整理选中</div>
                  <div className="context-menu-pills">
                    <button onClick={() => alignSelection('vertical')}>成列</button>
                    <button onClick={() => alignSelection('horizontal')}>成行</button>
                    <button onClick={() => alignSelection('pack')}>紧凑</button>
                  </div>
                </>
              )}
              <div className="context-menu-section-label">移至桌面</div>
              <div className="context-menu-pills">
                {desktopIndices.map((desktop) => (
                  <button
                    key={desktop}
                    className={desktop === activeDesktop ? 'active' : ''}
                    disabled={desktop === activeDesktop}
                    onClick={() => moveIconsToDesktop(desktop, menuItems)}
                  >
                    桌面 {desktop + 1}
                  </button>
                ))}
              </div>
              <div className="context-menu-divider" />
              <button onClick={() => hideIcons(menuItems)}><EyeOff size={15} />隐藏图标</button>
              <button className="danger" onClick={() => removeIcons(menuItems)}><Trash2 size={15} />从桌面移除</button>
            </>
          ) : (
            <>
              <button onClick={() => { setContextMenu(null); void refreshDesktop() }}><RefreshCw size={15} />刷新</button>
              <div className="context-menu-section-label">整理桌面</div>
              <div className="context-menu-pills">
                {layoutAnchors.map((anchor) => (
                  <button
                    key={anchor}
                    className={organizerPrefs.layoutAnchor === anchor ? 'active' : ''}
                    onClick={() => arrangeDesktop(anchor)}
                    title={layoutAnchorLabels[anchor]}
                  >
                    {layoutAnchorShortLabels[anchor]}
                  </button>
                ))}
              </div>
              <button onClick={snapDesktopToGrid}><Grid2x2 size={15} />对齐到网格</button>
              <button onClick={cycleIconSort}><Monitor size={15} />排序：{iconSortLabels[sortMode]}</button>
              <button
                onClick={() => {
                  setOrganizerPrefs((current) => {
                    const next = !current.snapToGrid
                    showToast(next ? '已开启网格吸附（按住 Alt 可自由微调）' : '已关闭网格吸附（自由摆放）')
                    return { ...current, snapToGrid: next }
                  })
                  setContextMenu(null)
                }}
              >
                <Magnet size={15} />网格吸附
                <span className="context-menu-check">{organizerPrefs.snapToGrid ? <Check size={13} /> : null}</span>
              </button>
              <div className="context-menu-divider" />
              <button onClick={() => { setContextMenu(null); setAppearanceOpen(false); setIconsManagerOpen(true) }}><LayoutGrid size={15} />管理桌面图标</button>
              <button onClick={() => { setContextMenu(null); setIconsManagerOpen(false); setAppearanceOpen(true) }}><Palette size={15} />桌面外观</button>
              <button onClick={() => { setContextMenu(null); openClipboard() }}><Clipboard size={15} />剪贴板历史<CornerDownLeft size={13} /></button>
              <button onClick={() => { setCurrentIconsVisible(!iconsVisible[activeDesktop]); setContextMenu(null) }}>{iconsVisible[activeDesktop] ? <EyeOff size={15} /> : <Eye size={15} />}{iconsVisible[activeDesktop] ? '隐藏桌面图标' : '显示桌面图标'}</button>
              {hiddenNotes.length > 0 && (
                <button onClick={showAllNotes}><Eye size={15} />显示隐藏便签 ({hiddenNotes.length})</button>
              )}
              <button onClick={() => { setContextMenu(null); void toggleWindowMode() }}>
                {windowState.mode === 'fullscreen' ? <AppWindow size={15} /> : <Monitor size={15} />}
                {windowState.mode === 'fullscreen' ? '切换到窗口模式 · Alt+Enter' : '回到全屏 · Alt+Enter'}
              </button>
              <div className="context-menu-divider" />
              <button onClick={() => { setContextMenu(null); window.desktopShell?.minimize() }}><Minimize2 size={15} />最小化 FlowDesk</button>
              <button className="danger" onClick={() => window.desktopShell?.quit()}><LogOut size={15} />退出到 Windows 桌面</button>
            </>
          )}
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.action && (
            <button onClick={() => { toast.action?.run(); setToast(null) }}>{toast.action.label}</button>
          )}
        </div>
      )}
    </div>
  )
}
