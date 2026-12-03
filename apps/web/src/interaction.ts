import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

const motionPreference = typeof window === 'undefined' ? undefined : window.matchMedia('(prefers-reduced-motion: reduce)')
function subscribe(notify: () => void) {
  motionPreference?.addEventListener('change', notify)
  return () => motionPreference?.removeEventListener('change', notify)
}
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, () => motionPreference?.matches ?? true, () => true)
}

/** Reveal the new result in place while preserving table state and keyboard focus. */
export function useResultEntrance<T extends HTMLElement>(selection: string, ready: boolean) {
  const container = useRef<T>(null)
  const previous = useRef(selection)
  const reduce = useReducedMotion()
  useLayoutEffect(() => {
    if (!ready || previous.current === selection) return
    previous.current = selection
    if (reduce) return
    const transition = container.current?.animate?.([
      { opacity: 0.55 },
      { opacity: 1 },
    ], { duration: 220, easing: 'ease-out' })
    return () => transition?.cancel()
  }, [selection, ready, reduce])
  return container
}

export type OverlayMotion = { open: boolean; afterOpenChange: (open: boolean) => void }

/** Keep the last opened dialog or drawer mounted through its closing transition. */
export function OverlayPresence<T>({ value, children }: {
  value: T | undefined
  children: (item: T, motion: OverlayMotion) => ReactNode
}) {
  const [previous, setPrevious] = useState(value)
  const current = useRef(value)
  useLayoutEffect(() => {
    current.current = value
    if (value !== undefined) setPrevious(value)
  }, [value])
  const item = value ?? previous
  if (item === undefined) return null
  return children(item, {
    open: value !== undefined,
    afterOpenChange(open) {
      if (!open && current.current === undefined) setPrevious(undefined)
    },
  })
}
