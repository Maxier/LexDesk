import type { ReactNode } from 'react'

export function WorkspaceToolbar({ children }: { children: ReactNode }) {
  return (
    <div className="workspace-toolbar">
      <div className="workspace-topline">{children}</div>
    </div>
  )
}
