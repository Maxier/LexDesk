import { useRef, useState, type ReactNode } from 'react'
import { DownOutlined, LogoutOutlined, SwapOutlined } from '@ant-design/icons'
import { Avatar, Dropdown } from 'antd'

export function WorkspaceToolbar({ children }: { children: ReactNode }) {
  return (
    <div className="workspace-toolbar">
      <div className="workspace-topline">{children}</div>
    </div>
  )
}

export function WorkspaceAccountMenu({ name, demo, onAction }: { name: string; demo: boolean; onAction: (allDevices?:boolean) => void }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const action = {
    key: 'account-action',
    icon: demo ? <SwapOutlined /> : <LogoutOutlined />,
    label: demo ? '切换演示身份' : '退出本机',
  }
  return <Dropdown
    placement="bottomRight" trigger={['click']} autoFocus open={open} onOpenChange={setOpen}
    classNames={{ root: 'workspace-account-menu' }} transitionName="lex-account-popup"
    menu={{
      items: [{ type: 'group', label: name, children: demo?[action]:[action,{key:'all',label:'退出所有设备',icon:<LogoutOutlined/>}] }],
      onClick: ({key}) => {
        trigger.current?.focus()
        onAction(key==='all')
      },
      onKeyDown: event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          setOpen(false)
          trigger.current?.focus()
        }
      },
    }}
  >
    <button ref={trigger} type="button" className="profile" aria-label={'账号菜单，' + name} aria-haspopup="menu" aria-expanded={open}>
      <Avatar size={28} aria-hidden="true">{Array.from(name.trim()).at(-1)}</Avatar>
      <span>{name}</span>
      <DownOutlined aria-hidden="true" />
    </button>
  </Dropdown>
}

export function WorkspaceSkipLink() {
  return <a className="workspace-skip" href="#workspace-content" onClick={event => {
    event.preventDefault()
    document.getElementById('workspace-content')?.focus()
  }}>跳到页面内容</a>
}

export function WorkspaceStart({ title }: { title: string }) {
  return <span id="workspace-content" className="workspace-start" role="heading" aria-level={1} tabIndex={-1}>{title}</span>
}
