import { FileTextOutlined } from '@ant-design/icons'
import { Drawer } from 'antd'
import type { ReactNode } from 'react'

interface Props {
  name: string
  version?: number
  extra?: ReactNode
  footer: ReactNode
  onClose: () => void
  children: ReactNode
}

export const designedFormWidth = 'min(864px, 100vw)'

export function DesignedFormDrawer({ name, version, extra, footer, onClose, children }: Props) {
  const badge = version ? 'V' + version : '工作草稿'
  return <Drawer open destroyOnHidden size={designedFormWidth} onClose={onClose}
    className="editor-drawer designed-form-drawer" extra={extra}
    title={<span className="designed-form-title" aria-label={name + ' · ' + badge}>
      <FileTextOutlined aria-hidden="true"/><span>{name}</span><small>{badge}</small>
    </span>}
    footer={<div className="designed-form-actions">{footer}</div>}>
    {children}
  </Drawer>
}
