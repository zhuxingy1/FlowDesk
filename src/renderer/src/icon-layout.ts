export const ICON_WIDTH = 84
export const ICON_HEIGHT = 92
export const GRID_PADDING_X = 18
export const GRID_PADDING_TOP = 14
export const GRID_GAP_X = 10
export const GRID_MIN_GAP_Y = 4
export const GRID_DEFAULT_GAP_Y = 24
export const GRID_CELL_X = ICON_WIDTH + GRID_GAP_X
export const GRID_CELL_Y = ICON_HEIGHT + GRID_DEFAULT_GAP_Y
export const BOTTOM_CLEARANCE = 24
export const TARGET_VERTICAL_ROWS = 8

export interface IconPosition {
  x: number
  y: number
}

export interface GridSlot {
  col: number
  row: number
}

export interface GridMetrics {
  cols: number
  rows: number
  cellX: number
  cellY: number
  originX: number
  originY: number
  maxX: number
  maxY: number
  viewportWidth: number
  viewportHeight: number
}

export type IconSortMode = 'name' | 'kind' | 'time-desc' | 'time-asc'
export type IconLayoutAnchor = 'right' | 'left' | 'top' | 'grouped'
export type SelectionAlignMode = 'vertical' | 'horizontal' | 'pack'

export interface IconOrganizerPrefs {
  snapToGrid: boolean
  layoutAnchor: IconLayoutAnchor
}

export interface DropResolution {
  movedPositions: Record<string, IconPosition>
  displacedPositions: Record<string, IconPosition>
  ghostPositions: IconPosition[]
  signature: string
}

export const iconSortLabels: Record<IconSortMode, string> = {
  name: '名称',
  kind: '类型',
  'time-desc': '时间：新到旧',
  'time-asc': '时间：旧到新'
}

export const iconSortModes: IconSortMode[] = ['name', 'kind', 'time-desc', 'time-asc']

export const layoutAnchorLabels: Record<IconLayoutAnchor, string> = {
  right: '右侧竖排',
  left: '左侧竖排',
  top: '顶部横排',
  grouped: '按类型分区'
}

export const layoutAnchorShortLabels: Record<IconLayoutAnchor, string> = {
  right: '右排',
  left: '左排',
  top: '顶排',
  grouped: '分区'
}

export const layoutAnchors: IconLayoutAnchor[] = ['right', 'left', 'top', 'grouped']

export const iconTypeLabels = ['文件夹', '快捷方式', '应用程序', '图片', '压缩包', '文件']

export const defaultOrganizerPrefs: IconOrganizerPrefs = {
  snapToGrid: true,
  layoutAnchor: 'right'
}

const archiveExtensions = new Set(['.zip', '.rar', '.7z', '.tar', '.gz'])
const applicationExtensions = new Set(['.exe', '.msi', '.bat', '.cmd'])

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max))
}

function slotKey(slot: GridSlot) {
  return `${slot.col},${slot.row}`
}

export function displayName(name: string, kind: DesktopItem['kind']) {
  if (kind === 'folder') return name
  return name.replace(/\.[^.]+$/, '')
}

export function iconTypeRank(item: DesktopItem) {
  if (item.kind === 'folder') return 0
  if (item.kind === 'link') return 1
  if (applicationExtensions.has(item.extension)) return 2
  if (item.kind === 'image') return 3
  if (archiveExtensions.has(item.extension)) return 4
  return 5
}

export function compareIconItems(a: DesktopItem, b: DesktopItem, mode: IconSortMode) {
  if (mode === 'kind') {
    const typeOrder = iconTypeRank(a) - iconTypeRank(b)
    if (typeOrder !== 0) return typeOrder
  }
  if (mode === 'time-desc' || mode === 'time-asc') {
    const timeOrder = (a.modifiedAt || 0) - (b.modifiedAt || 0)
    if (timeOrder !== 0) return mode === 'time-desc' ? -timeOrder : timeOrder
  }
  return displayName(a.name, a.kind).localeCompare(displayName(b.name, b.kind), 'zh-CN')
}

export function computeGridMetrics(viewportWidth: number, viewportHeight: number, bottomInset: number): GridMetrics {
  const usableWidth = Math.max(ICON_WIDTH, viewportWidth - GRID_PADDING_X * 2)
  const usableHeight = Math.max(ICON_HEIGHT, viewportHeight - bottomInset - BOTTOM_CLEARANCE - GRID_PADDING_TOP)
  const cellX = GRID_CELL_X
  const cols = Math.max(1, Math.floor((usableWidth + GRID_GAP_X) / cellX))

  const minCellY = ICON_HEIGHT + GRID_MIN_GAP_Y
  const defaultCellY = ICON_HEIGHT + GRID_DEFAULT_GAP_Y
  const maxRowsAtMinGap = Math.max(1, Math.floor((usableHeight + GRID_MIN_GAP_Y) / minCellY))

  let rows: number
  let cellY: number
  if (maxRowsAtMinGap >= TARGET_VERTICAL_ROWS) {
    const rowsAtDefault = Math.floor((usableHeight + GRID_DEFAULT_GAP_Y) / defaultCellY)
    if (rowsAtDefault >= TARGET_VERTICAL_ROWS) {
      rows = rowsAtDefault
      cellY = defaultCellY
    } else {
      rows = TARGET_VERTICAL_ROWS
      cellY = Math.max(minCellY, Math.floor((usableHeight - ICON_HEIGHT) / (TARGET_VERTICAL_ROWS - 1)))
    }
  } else {
    rows = maxRowsAtMinGap
    cellY = minCellY
  }

  const gridWidth = cols * cellX - GRID_GAP_X
  const originX = Math.max(12, Math.round((viewportWidth - gridWidth) / 2))
  const originY = GRID_PADDING_TOP
  const maxX = Math.max(12, viewportWidth - ICON_WIDTH - 12)
  const maxY = Math.max(GRID_PADDING_TOP, viewportHeight - ICON_HEIGHT - bottomInset - BOTTOM_CLEARANCE)
  return {
    cols,
    rows,
    cellX,
    cellY,
    originX,
    originY,
    maxX,
    maxY,
    viewportWidth,
    viewportHeight
  }
}

export function slotToPosition(col: number, row: number, metrics: GridMetrics): IconPosition {
  const c = clamp(col, 0, metrics.cols - 1)
  const r = clamp(row, 0, metrics.rows - 1)
  return {
    x: Math.round(metrics.originX + c * metrics.cellX),
    y: Math.round(metrics.originY + r * metrics.cellY)
  }
}

export function positionToSlot(pos: IconPosition, metrics: GridMetrics): GridSlot {
  return {
    col: clamp(Math.round((pos.x - metrics.originX) / metrics.cellX), 0, metrics.cols - 1),
    row: clamp(Math.round((pos.y - metrics.originY) / metrics.cellY), 0, metrics.rows - 1)
  }
}

export function clampIconPosition(x: number, y: number, metrics: GridMetrics): IconPosition {
  return {
    x: Math.round(clamp(x, 12, metrics.maxX)),
    y: Math.round(clamp(y, GRID_PADDING_TOP, metrics.maxY))
  }
}

export function generateOrderedSlots(metrics: GridMetrics, anchor: Exclude<IconLayoutAnchor, 'grouped'>): GridSlot[] {
  const slots: GridSlot[] = []
  if (anchor === 'right') {
    for (let col = metrics.cols - 1; col >= 0; col -= 1) {
      for (let row = 0; row < metrics.rows; row += 1) {
        slots.push({ col, row })
      }
    }
  } else if (anchor === 'left') {
    for (let col = 0; col < metrics.cols; col += 1) {
      for (let row = 0; row < metrics.rows; row += 1) {
        slots.push({ col, row })
      }
    }
  } else {
    for (let row = 0; row < metrics.rows; row += 1) {
      for (let col = 0; col < metrics.cols; col += 1) {
        slots.push({ col, row })
      }
    }
  }
  return slots
}

export function findNearestFreeSlot(
  target: GridSlot,
  occupiedKeys: Set<string>,
  metrics: GridMetrics,
  preferred?: GridSlot[]
): GridSlot {
  if (preferred) {
    for (const slot of preferred) {
      const clamped: GridSlot = {
        col: clamp(slot.col, 0, metrics.cols - 1),
        row: clamp(slot.row, 0, metrics.rows - 1)
      }
      if (!occupiedKeys.has(slotKey(clamped))) return clamped
    }
  }

  if (occupiedKeys.size >= metrics.cols * metrics.rows) {
    return {
      col: clamp(target.col, 0, metrics.cols - 1),
      row: clamp(target.row, 0, metrics.rows - 1)
    }
  }

  let best: GridSlot | null = null
  let bestDistSq = Number.POSITIVE_INFINITY
  let bestRowDist = Number.POSITIVE_INFINITY

  for (let col = 0; col < metrics.cols; col += 1) {
    for (let row = 0; row < metrics.rows; row += 1) {
      if (occupiedKeys.has(`${col},${row}`)) continue
      const dc = col - target.col
      const dr = row - target.row
      const distSq = dc * dc + dr * dr
      const rowDist = Math.abs(dr)
      if (
        distSq < bestDistSq ||
        (distSq === bestDistSq && rowDist < bestRowDist) ||
        (distSq === bestDistSq && rowDist === bestRowDist && best && (col < best.col || (col === best.col && row < best.row)))
      ) {
        best = { col, row }
        bestDistSq = distSq
        bestRowDist = rowDist
      }
    }
  }

  return best || {
    col: clamp(target.col, 0, metrics.cols - 1),
    row: clamp(target.row, 0, metrics.rows - 1)
  }
}

export function buildIconPositions(
  desktopItems: DesktopItem[],
  storedPositions: Record<string, IconPosition>,
  metrics: GridMetrics,
  anchor: IconLayoutAnchor = 'right'
): Record<string, IconPosition> {
  const positions: Record<string, IconPosition> = {}
  const occupied: IconPosition[] = []
  const missing: DesktopItem[] = []

  for (const item of desktopItems) {
    const stored = storedPositions[item.id]
    if (stored) {
      const clamped = clampIconPosition(stored.x, stored.y, metrics)
      positions[item.id] = clamped
      occupied.push(clamped)
    } else {
      missing.push(item)
    }
  }

  if (missing.length > 0) {
    const orderedSlots = generateOrderedSlots(metrics, anchor === 'grouped' ? 'right' : anchor)
    let cursor = 0
    for (const item of missing) {
      let placed: IconPosition | null = null
      while (cursor < orderedSlots.length) {
        const slot = orderedSlots[cursor]
        cursor += 1
        const candidate = slotToPosition(slot.col, slot.row, metrics)
        if (!occupied.some((entry) => Math.abs(entry.x - candidate.x) < ICON_WIDTH && Math.abs(entry.y - candidate.y) < ICON_HEIGHT)) {
          placed = candidate
          break
        }
      }
      if (!placed) {
        const fallback = orderedSlots[Math.min(orderedSlots.length - 1, missing.indexOf(item) % orderedSlots.length)]
        placed = slotToPosition(fallback.col, fallback.row, metrics)
      }
      positions[item.id] = placed
      occupied.push(placed)
    }
  }

  return positions
}

export function arrangeIconsLayout(
  visibleItems: DesktopItem[],
  sortMode: IconSortMode,
  anchor: IconLayoutAnchor,
  metrics: GridMetrics
): Record<string, IconPosition> {
  const sorted = [...visibleItems].sort((a, b) => compareIconItems(a, b, sortMode))
  const positions: Record<string, IconPosition> = {}
  if (sorted.length === 0) return positions

  const capacity = metrics.cols * metrics.rows

  if (anchor !== 'grouped') {
    const orderedSlots = generateOrderedSlots(metrics, anchor)
    sorted.forEach((item, index) => {
      if (index < orderedSlots.length) {
        const slot = orderedSlots[index]
        positions[item.id] = slotToPosition(slot.col, slot.row, metrics)
      } else {
        const overflow = index - orderedSlots.length
        const x = metrics.originX + (overflow % metrics.cols) * metrics.cellX
        const y = metrics.originY + (Math.floor(overflow / metrics.cols) % metrics.rows) * metrics.cellY
        positions[item.id] = clampIconPosition(x, y, metrics)
      }
    })
    return positions
  }

  const buckets: DesktopItem[][] = iconTypeLabels.map(() => [])
  for (const item of sorted) {
    buckets[iconTypeRank(item)].push(item)
  }
  const nonEmptyGroups = buckets.filter((group) => group.length > 0)
  const totalColsNeeded = nonEmptyGroups.reduce((sum, group) => sum + Math.ceil(group.length / metrics.rows), 0)

  if (totalColsNeeded <= metrics.cols) {
    let col = 0
    for (const group of nonEmptyGroups) {
      group.forEach((item, index) => {
        const targetCol = col + Math.floor(index / metrics.rows)
        const targetRow = index % metrics.rows
        positions[item.id] = slotToPosition(targetCol, targetRow, metrics)
      })
      col += Math.ceil(group.length / metrics.rows)
    }
    return positions
  }

  const useGap = sorted.length + nonEmptyGroups.length - 1 <= capacity
  const orderedSlots = generateOrderedSlots(metrics, 'left')
  let slotIndex = 0
  nonEmptyGroups.forEach((group, groupIndex) => {
    for (const item of group) {
      if (slotIndex < orderedSlots.length) {
        const slot = orderedSlots[slotIndex]
        positions[item.id] = slotToPosition(slot.col, slot.row, metrics)
      } else {
        const overflow = slotIndex - orderedSlots.length
        positions[item.id] = clampIconPosition(
          metrics.originX + (overflow % metrics.cols) * metrics.cellX,
          metrics.originY + (Math.floor(overflow / metrics.cols) % metrics.rows) * metrics.cellY,
          metrics
        )
      }
      slotIndex += 1
    }
    if (useGap && groupIndex < nonEmptyGroups.length - 1) {
      slotIndex += 1
    }
  })

  return positions
}

export function snapAllIconsToGrid(
  visibleItems: DesktopItem[],
  currentPositions: Record<string, IconPosition>,
  metrics: GridMetrics
): Record<string, IconPosition> {
  const ranked = visibleItems
    .map((item) => {
      const pos = currentPositions[item.id] || slotToPosition(0, 0, metrics)
      const slot = positionToSlot(pos, metrics)
      const snapped = slotToPosition(slot.col, slot.row, metrics)
      const distSq = (pos.x - snapped.x) ** 2 + (pos.y - snapped.y) ** 2
      return { item, slot, distSq }
    })
    .sort((a, b) => a.distSq - b.distSq || a.slot.col - b.slot.col || a.slot.row - b.slot.row)

  const occupied = new Set<string>()
  const result: Record<string, IconPosition> = {}

  for (const entry of ranked) {
    const free = findNearestFreeSlot(entry.slot, occupied, metrics)
    occupied.add(slotKey(free))
    result[entry.item.id] = slotToPosition(free.col, free.row, metrics)
  }

  return result
}

export function alignSelectedIcons(
  selectedIds: string[],
  visibleItems: DesktopItem[],
  currentPositions: Record<string, IconPosition>,
  mode: SelectionAlignMode,
  metrics: GridMetrics
): Record<string, IconPosition> {
  const selectedSet = new Set(selectedIds)
  const selectedItems = visibleItems.filter((item) => selectedSet.has(item.id) && currentPositions[item.id])
  if (selectedItems.length < 2) return {}

  const occupied = new Set<string>()
  for (const item of visibleItems) {
    if (selectedSet.has(item.id)) continue
    const pos = currentPositions[item.id]
    if (!pos) continue
    occupied.add(slotKey(positionToSlot(pos, metrics)))
  }

  const result: Record<string, IconPosition> = {}
  const entries = selectedItems.map((item) => ({
    item,
    pos: currentPositions[item.id],
    slot: positionToSlot(currentPositions[item.id], metrics)
  }))

  if (mode === 'vertical') {
    entries.sort((a, b) => a.pos.y - b.pos.y || a.pos.x - b.pos.x)
    const startCol = entries[0].slot.col
    let col = startCol
    let row = entries[0].slot.row
    for (const entry of entries) {
      const preferred: GridSlot[] = []
      let c = col
      let r = row
      for (let i = 0; i < metrics.cols * metrics.rows; i += 1) {
        preferred.push({ col: c, row: r })
        r += 1
        if (r >= metrics.rows) {
          r = 0
          c = (c + 1) % metrics.cols
        }
      }
      const target = findNearestFreeSlot({ col, row }, occupied, metrics, preferred)
      occupied.add(slotKey(target))
      result[entry.item.id] = slotToPosition(target.col, target.row, metrics)
      col = target.col
      row = target.row + 1
      if (row >= metrics.rows) {
        row = 0
        col = (col + 1) % metrics.cols
      }
    }
    return result
  }

  if (mode === 'horizontal') {
    entries.sort((a, b) => a.pos.x - b.pos.x || a.pos.y - b.pos.y)
    let col = entries[0].slot.col
    let row = entries[0].slot.row
    for (const entry of entries) {
      const preferred: GridSlot[] = []
      let c = col
      let r = row
      for (let i = 0; i < metrics.cols * metrics.rows; i += 1) {
        preferred.push({ col: c, row: r })
        c += 1
        if (c >= metrics.cols) {
          c = 0
          r = (r + 1) % metrics.rows
        }
      }
      const target = findNearestFreeSlot({ col, row }, occupied, metrics, preferred)
      occupied.add(slotKey(target))
      result[entry.item.id] = slotToPosition(target.col, target.row, metrics)
      row = target.row
      col = target.col + 1
      if (col >= metrics.cols) {
        col = 0
        row = (row + 1) % metrics.rows
      }
    }
    return result
  }

  // 'pack': compact block starting at bounding top-left slot
  entries.sort((a, b) => a.pos.y - b.pos.y || a.pos.x - b.pos.x)
  const minCol = Math.min(...entries.map((entry) => entry.slot.col))
  const minRow = Math.min(...entries.map((entry) => entry.slot.row))
  const maxCol = Math.max(...entries.map((entry) => entry.slot.col))
  const spanCols = Math.max(1, Math.min(metrics.cols - minCol, maxCol - minCol + 1))
  const preferred: GridSlot[] = []
  for (let c = minCol; c < minCol + spanCols; c += 1) {
    for (let r = minRow; r < metrics.rows; r += 1) {
      preferred.push({ col: c, row: r })
    }
  }
  for (const entry of entries) {
    const target = findNearestFreeSlot({ col: minCol, row: minRow }, occupied, metrics, preferred)
    occupied.add(slotKey(target))
    result[entry.item.id] = slotToPosition(target.col, target.row, metrics)
  }
  return result
}

function buildSignature(movedPositions: Record<string, IconPosition>, displacedPositions: Record<string, IconPosition>) {
  const movedPart = Object.keys(movedPositions)
    .sort()
    .map((id) => `${id}:${movedPositions[id].x},${movedPositions[id].y}`)
    .join('|')
  const displacedPart = Object.keys(displacedPositions)
    .sort()
    .map((id) => `${id}:${displacedPositions[id].x},${displacedPositions[id].y}`)
    .join('|')
  return `${movedPart}#${displacedPart}`
}

export function resolveDropPositions(params: {
  dragIds: string[]
  anchorId: string
  dragOrigins: Record<string, IconPosition>
  delta: { x: number; y: number }
  otherPositions: Record<string, IconPosition>
  metrics: GridMetrics
  snap: boolean
}): DropResolution {
  const { dragIds, anchorId, dragOrigins, delta, otherPositions, metrics, snap } = params
  const movedPositions: Record<string, IconPosition> = {}
  const displacedPositions: Record<string, IconPosition> = {}

  if (!snap) {
    for (const id of dragIds) {
      const origin = dragOrigins[id]
      if (!origin) continue
      movedPositions[id] = clampIconPosition(origin.x + delta.x, origin.y + delta.y, metrics)
    }
    return {
      movedPositions,
      displacedPositions,
      ghostPositions: [],
      signature: 'free'
    }
  }

  const otherEntries = Object.entries(otherPositions).map(([id, pos]) => ({
    id,
    pos,
    slot: positionToSlot(pos, metrics)
  }))
  const occupantsBySlot = new Map<string, string[]>()
  for (const entry of otherEntries) {
    const key = slotKey(entry.slot)
    const list = occupantsBySlot.get(key)
    if (list) list.push(entry.id)
    else occupantsBySlot.set(key, [entry.id])
  }

  if (dragIds.length === 1) {
    const id = dragIds[0]
    const origin = dragOrigins[id]
    if (!origin) {
      return { movedPositions, displacedPositions, ghostPositions: [], signature: 'empty' }
    }
    const originSlot = positionToSlot(origin, metrics)
    const candidate = clampIconPosition(origin.x + delta.x, origin.y + delta.y, metrics)
    const targetSlot = positionToSlot(candidate, metrics)
    const targetKey = slotKey(targetSlot)
    movedPositions[id] = slotToPosition(targetSlot.col, targetSlot.row, metrics)

    const occupants = occupantsBySlot.get(targetKey)
    if (occupants && occupants.length > 0) {
      const occupied = new Set<string>()
      for (const entry of otherEntries) {
        if (!occupants.includes(entry.id)) {
          occupied.add(slotKey(entry.slot))
        }
      }
      occupied.add(targetKey)
      for (const occupantId of occupants) {
        const displacedSlot = findNearestFreeSlot(targetSlot, occupied, metrics, [originSlot])
        occupied.add(slotKey(displacedSlot))
        displacedPositions[occupantId] = slotToPosition(displacedSlot.col, displacedSlot.row, metrics)
      }
    }

    return {
      movedPositions,
      displacedPositions,
      ghostPositions: [movedPositions[id]],
      signature: buildSignature(movedPositions, displacedPositions)
    }
  }

  // Multi-icon grid-aligned drop with collision avoidance
  const anchorOrigin = dragOrigins[anchorId] || dragOrigins[dragIds[0]]
  if (!anchorOrigin) {
    return { movedPositions, displacedPositions, ghostPositions: [], signature: 'empty' }
  }
  const originAnchorSlot = positionToSlot(anchorOrigin, metrics)
  const candidateAnchor = clampIconPosition(anchorOrigin.x + delta.x, anchorOrigin.y + delta.y, metrics)
  const targetAnchorSlot = positionToSlot(candidateAnchor, metrics)

  const originSlots: Record<string, GridSlot> = {}
  let minCol = metrics.cols - 1
  let maxCol = 0
  let minRow = metrics.rows - 1
  let maxRow = 0
  const freedSlots: GridSlot[] = []

  for (const id of dragIds) {
    const slot = positionToSlot(dragOrigins[id], metrics)
    originSlots[id] = slot
    freedSlots.push(slot)
    if (slot.col < minCol) minCol = slot.col
    if (slot.col > maxCol) maxCol = slot.col
    if (slot.row < minRow) minRow = slot.row
    if (slot.row > maxRow) maxRow = slot.row
  }

  const stepCol = clamp(targetAnchorSlot.col - originAnchorSlot.col, -minCol, metrics.cols - 1 - maxCol)
  const stepRow = clamp(targetAnchorSlot.row - originAnchorSlot.row, -minRow, metrics.rows - 1 - maxRow)

  const assignedDraggedKeys = new Set<string>()
  const ghostPositions: IconPosition[] = []

  for (const id of dragIds) {
    const originSlot = originSlots[id]
    const desired: GridSlot = {
      col: clamp(originSlot.col + stepCol, 0, metrics.cols - 1),
      row: clamp(originSlot.row + stepRow, 0, metrics.rows - 1)
    }
    const assigned = assignedDraggedKeys.has(slotKey(desired))
      ? findNearestFreeSlot(desired, assignedDraggedKeys, metrics)
      : desired
    assignedDraggedKeys.add(slotKey(assigned))
    const pos = slotToPosition(assigned.col, assigned.row, metrics)
    movedPositions[id] = pos
    ghostPositions.push(pos)
  }

  const displacedIds = new Set<string>()
  const displacedEntries: { id: string; slot: GridSlot }[] = []
  for (const entry of otherEntries) {
    if (assignedDraggedKeys.has(slotKey(entry.slot))) {
      displacedIds.add(entry.id)
      displacedEntries.push({ id: entry.id, slot: entry.slot })
    }
  }

  if (displacedEntries.length > 0) {
    const occupied = new Set<string>(assignedDraggedKeys)
    for (const entry of otherEntries) {
      if (!displacedIds.has(entry.id)) {
        occupied.add(slotKey(entry.slot))
      }
    }
    for (const entry of displacedEntries) {
      const free = findNearestFreeSlot(entry.slot, occupied, metrics, freedSlots)
      occupied.add(slotKey(free))
      displacedPositions[entry.id] = slotToPosition(free.col, free.row, metrics)
    }
  }

  return {
    movedPositions,
    displacedPositions,
    ghostPositions,
    signature: buildSignature(movedPositions, displacedPositions)
  }
}
