import { memo, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { type LucideIcon } from 'lucide-react'
import { displayName } from './icon-layout'

interface DesktopIconButtonProps {
  item: DesktopItem
  x: number
  y: number
  index: number
  selected: boolean
  nativeIcon: string | undefined
  Icon: LucideIcon
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, item: DesktopItem) => void
  onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onClick: (event: MouseEvent<HTMLButtonElement>, item: DesktopItem) => void
  onDoubleClick: (event: MouseEvent<HTMLButtonElement>, item: DesktopItem) => void
  onContextMenu: (event: MouseEvent<HTMLButtonElement>, item: DesktopItem) => void
}

export const DesktopIconButton = memo(function DesktopIconButton({
  item,
  x,
  y,
  index,
  selected,
  nativeIcon,
  Icon,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onClick,
  onDoubleClick,
  onContextMenu
}: DesktopIconButtonProps) {
  const imagePreview = item.kind === 'image' && Boolean(nativeIcon)
  return (
    <button
      data-icon-id={item.id}
      className={`desktop-icon${imagePreview ? ' has-image-preview' : ''}${selected ? ' selected' : ''}`}
      style={{
        translate: `${x}px ${y}px 0px`,
        animationDelay: `${Math.min(index, 28) * 18}ms`,
        '--icon-index': Math.min(index, 24)
      } as CSSProperties}
      onPointerDown={(event) => onPointerDown(event, item)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={(event) => onClick(event, item)}
      onDoubleClick={(event) => onDoubleClick(event, item)}
      onContextMenu={(event) => onContextMenu(event, item)}
      title={item.name}
    >
      <span className={`desktop-icon-glyph tone-${item.kind}`}>
        {nativeIcon
          ? <img className="native-file-icon" src={nativeIcon} alt="" draggable={false} decoding="async" />
          : <Icon size={34} strokeWidth={1.45} />}
      </span>
      <span className="desktop-icon-label">{displayName(item.name, item.kind)}</span>
    </button>
  )
})
