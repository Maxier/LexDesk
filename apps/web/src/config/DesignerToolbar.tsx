import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const DesignerLayout = createContext<{
  toolbarHost: HTMLElement | null
  setEditing: (open: boolean) => void
} | null>(null)

export function DesignerToolbar({ className, children }: { className: string; children: ReactNode }) {
  const layout = useContext(DesignerLayout)
  const setEditing = layout?.setEditing
  useLayoutEffect(() => {
    setEditing?.(true)
    return () => setEditing?.(false)
  }, [setEditing])
  const toolbar = <div role="group" aria-label="设计器操作" className={className}>{children}</div>
  return layout?.toolbarHost ? createPortal(toolbar, layout.toolbarHost) : toolbar
}
