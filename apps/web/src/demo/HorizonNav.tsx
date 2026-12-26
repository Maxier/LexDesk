import { useState, type ReactNode } from 'react'
import { CalendarOutlined, DownOutlined, HistoryOutlined, HomeOutlined, InboxOutlined, ToolOutlined } from '@ant-design/icons'
import { Dropdown, Tooltip } from 'antd'

type Route = {
  path: string
  name: string
  icon: ReactNode
  children: { path: string; name: string }[]
}

const personal = [
  ['/work/home', '工作台', HomeOutlined],
  ['/work/calendar', '我的日程', CalendarOutlined],
  ['/work/caseTimeline', '案件时间线', HistoryOutlined],
  ['/work/messages', '消息中心', InboxOutlined],
  ['/work/tools', '办公工具', ToolOutlined],
] as const

export function HorizonNav({ routes, current, compact, unread, onNavigate }: {
  routes: Route[]
  current: string
  compact: boolean
  unread: number
  onNavigate: () => void
}) {
  const activeGroup = routes.find(route => route.children.some(child => child.path === current))?.path
  const [expanded, setExpanded] = useState<string>()
  const open = expanded ?? activeGroup
  const work = routes.find(r => r.path === '/work')
  const sections = [
    { title: '业务管理', items: routes.filter(r => !['/work', '/reports', '/settings'].includes(r.path)) },
    { title: '运营管理', items: routes.filter(r => ['/reports', '/settings'].includes(r.path)) },
  ]
  function link(path: string, title: string, icon?: ReactNode) {
    return <a className="hz-nav-link" href={'#' + path} aria-label={title}
      aria-current={path === current ? 'page' : undefined}
      onClick={() => { setExpanded(undefined); onNavigate() }}>
      {icon}<span>{title}</span>
      {path === '/work/messages' && unread > 0 && <small>{unread > 99 ? '99+' : unread}</small>}
    </a>
  }
  return <nav className={'hz-nav' + (compact ? ' is-compact' : '')} aria-label="主导航">
    {work && <section>
      <h2>个人工作区</h2>
      {personal.filter(([url]) => work.children.some(item => item.path === url)).map(([url, title, Icon]) =>
        <Tooltip key={url} title={compact ? title : null} placement="right">{link(url, title, <Icon />)}</Tooltip>)}
    </section>}
    {sections.filter(section => section.items.length).map(section =>
      <section key={section.title}>
        <h2>{section.title}</h2>
        {section.items.map(route => {
          const selected = activeGroup === route.path
          const visible = open === route.path
          const trigger = <button type="button" className="hz-nav-link" data-active={selected}
            aria-label={route.name} aria-expanded={compact ? undefined : visible}
            onClick={compact ? undefined : () => setExpanded(visible ? '' : route.path)}>
            {route.icon}<span>{route.name}</span><DownOutlined />
          </button>
          return compact
            ? <Dropdown key={route.path} placement="bottomLeft" trigger={['click']} menu={{
                items: route.children.map(r => ({ key: r.path, label: link(r.path, r.name) })),
                selectedKeys: [current],
              }}>{trigger}</Dropdown>
            : <div key={route.path}>{trigger}
                {visible && <div className="hz-nav-children">
                  {route.children.map(item => <div key={item.path}>{link(item.path, item.name)}</div>)}
                </div>}
              </div>
        })}
      </section>)}
  </nav>
}
