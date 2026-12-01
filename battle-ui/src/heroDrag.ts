import { useEffect, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'

export type DragTeam = 'atk' | 'def'
export interface DragSlot { team: DragTeam; slot: number }

/** 长按判定与移动容差 */
const LONG_PRESS_MS = 360
const MOVE_TOLERANCE = 10

/**
 * 主界面武将拖拽：长按激活，拖到同队另一槽位。
 * 目标为空则移动，目标有武将则互换。
 */
export function useHeroDrag(
  heroIdOf: (s: DragSlot) => string,
  onDrop: (from: DragSlot, to: DragSlot) => void,
) {
  const [dragFrom, setDragFrom] = useState<DragSlot | null>(null)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [over, setOver] = useState<DragSlot | null>(null)

  const overRef = useRef<DragSlot | null>(null)
  const dragRef = useRef<DragSlot | null>(null)
  const timerRef = useRef<number | null>(null)
  const startRef = useRef({ x: 0, y: 0 })
  const suppressRef = useRef(false)
  const onDropRef = useRef(onDrop)
  onDropRef.current = onDrop

  const setOverSlot = (v: DragSlot | null) => { overRef.current = v; setOver(v) }

  const cancel = () => {
    if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null }
    dragRef.current = null
    setDragFrom(null)
    setOverSlot(null)
  }

  const onDown = (e: RPointerEvent, from: DragSlot) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (!heroIdOf(from)) return // 空槽位不可拖
    startRef.current = { x: e.clientX, y: e.clientY }
    suppressRef.current = false
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      dragRef.current = from
      suppressRef.current = true
      setOverSlot(null)
      setPos({ x: startRef.current.x, y: startRef.current.y })
      setDragFrom(from)
      try { navigator.vibrate?.(12) } catch { /* 忽略 */ }
    }, LONG_PRESS_MS)
  }

  /** 长按未成立前移动过多 → 认为用户在滑动页面，取消 */
  const onMoveBefore = (e: RPointerEvent) => {
    if (dragRef.current || timerRef.current === null) return
    const dx = e.clientX - startRef.current.x
    const dy = e.clientY - startRef.current.y
    if (Math.hypot(dx, dy) > MOVE_TOLERANCE) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const onUpBefore = () => {
    if (dragRef.current) return
    if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null }
  }

  // 激活后：移动/落点挂到 window，手指移出卡片也能收到
  useEffect(() => {
    if (!dragFrom) return
    const move = (ev: PointerEvent) => {
      setPos({ x: ev.clientX, y: ev.clientY })
      const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)
        ?.closest('[data-hxslot]') as HTMLElement | null
      const raw = el?.dataset.hxslot
      if (!raw) { setOverSlot(null); return }
      const [team, slot] = raw.split('-')
      setOverSlot({ team: team as DragTeam, slot: Number(slot) })
    }
    const finish = (commit: boolean) => {
      const from = dragRef.current
      const to = overRef.current
      const ok = commit && !!from && !!to && from.team === to.team && from.slot !== to.slot
      if (ok) onDropRef.current(from!, to!)
      // 成功落位才吞掉随后的 click；原地松手仍按普通点击处理
      if (ok) window.setTimeout(() => { suppressRef.current = false }, 400)
      else suppressRef.current = false
      cancel()
    }
    const up = () => finish(true)
    const upCancel = () => finish(false)
    const blockScroll = (ev: TouchEvent) => ev.preventDefault()
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', upCancel)
    window.addEventListener('touchmove', blockScroll, { passive: false })
    document.body.classList.add('hero-dragging')
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', upCancel)
      window.removeEventListener('touchmove', blockScroll)
      document.body.classList.remove('hero-dragging')
    }
  }, [dragFrom])

  const drag = dragFrom ? { from: dragFrom, x: pos.x, y: pos.y, heroId: heroIdOf(dragFrom) } : null

  return {
    drag,
    over,
    handlers: (from: DragSlot) => ({
      onPointerDown: (e: RPointerEvent) => onDown(e, from),
      onPointerMove: onMoveBefore,
      onPointerUp: onUpBefore,
      onPointerCancel: onUpBefore,
      onContextMenu: (e: RMouseEvent) => { if (suppressRef.current) e.preventDefault() },
    }),
    /** 长按落位后吞掉随之而来的 click，避免同时打开详情 */
    takeClickSuppress: () => {
      if (!suppressRef.current) return false
      suppressRef.current = false
      return true
    },
  }
}
