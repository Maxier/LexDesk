import { useRef, useState, type ReactNode } from 'react'
import { AppstoreOutlined, CalendarOutlined, MoreOutlined, UnorderedListOutlined } from '@ant-design/icons'
import { Button, Dropdown, Segmented } from 'antd'
import type { Row } from './catalog'

type Props = {
  tasks: Row[]
  list: ReactNode
  filter?: ReactNode
  actions: (task: Row) => string[]
  run: (action: string, task: Row, restoreFocus?: () => void) => void
  open: (id: string) => void
  label: (id: string) => string
  showProject?: boolean
}

const lanes = ['待办理', '办理中', '待客户补件', '待复核', '已完成']
const dragType = 'application/x-lexdesk-project-task'

function destination(action: string, task: Row) {
  switch (action) {
    case '开始任务': case '退回任务': return '办理中'
    case '等待补件': return '待客户补件'
    case '提交任务': return task.data.reviewer ? '待复核' : '已完成'
    case '通过复核': return '已完成'
    default: return undefined
  }
}

export function ProjectTaskViews({ tasks, list, filter, actions, run, open, label, showProject }: Props) {
  const [view, setView] = useState<'列表' | '看板'>('列表')
  const [dragId, setDragId] = useState('')
  const [over, setOver] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const dragged = dragId ? tasks.find(task => task.id === dragId) : undefined
  const transitions = dragged ? actions(dragged) : []
  const statuses = [...new Set([...lanes, ...tasks.map(task => task.status)])]

  function finishDrag() {
    setDragId('')
    setOver('')
  }

  function restoreTaskFocus(id: string) {
    const tile = root.current?.querySelector<HTMLElement>('[data-task-id="' + CSS.escape(id) + '"] .task-title')
    const toggle = root.current?.querySelector<HTMLInputElement>('.task-view-controls input:checked')
    const control = tile ?? toggle
    control?.focus({preventScroll:true})
  }

  return <div className="project-task-views" ref={root}>
    <div className="task-view-controls">
      <Segmented aria-label="任务显示方式" value={view} onChange={setView}
        options={[{ value: '列表', label: '列表', icon: <UnorderedListOutlined/> }, { value: '看板', label: '看板', icon: <AppstoreOutlined/> }]}/>
      {view === '列表' && filter}
      {view === '看板' && tasks.some(task => actions(task).some(name => destination(name, task))) &&
        <small className="task-board-guide">拖动卡片变更状态，也可从卡片菜单办理。</small>}
    </div>
    {view === '列表' ? list : <div className="task-board" aria-label="任务看板">
      {statuses.map(status => {
        const items = tasks.filter(task => task.status === status)
        const action = dragged && transitions.find(name => destination(name, dragged) === status)
        return <section key={status} aria-label={status} className="task-lane"
          data-available={action ? 'true' : undefined} data-over={action && over === status ? 'true' : undefined}
          onDragOver={event => {
            if (!action || !event.dataTransfer.types.includes(dragType)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            setOver(status)
          }}
          onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(current => current === status ? '' : current)
          }}
          onDrop={event => {
            if (!dragged || !action || event.dataTransfer.getData(dragType) !== dragged.id) return
            event.preventDefault()
            finishDrag()
            run(action, dragged)
          }}>
          <header><h4>{status}</h4><span>{items.length}</span></header>
          {items.map(task => {
            const available = actions(task)
            const movable = available.some(name => destination(name, task))
            const person = task.status === '待复核' ? task.data.reviewer : task.data.assignee
            return <article key={task.id} className="task-tile" data-task-id={task.id} data-dragging={dragId === task.id || undefined}
              aria-label={task.title} draggable={movable}
              onDragStart={event => {
                if (!movable) { event.preventDefault(); return }
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData(dragType, task.id)
                setDragId(task.id)
              }} onDragEnd={finishDrag}>
              <div className="task-tile-heading">
                <button type="button" className="task-title" onClick={() => open(task.id)}>{task.title}</button>
                {!!available.length && <Dropdown trigger={['click']} autoFocus menu={{
                  items: available.map(name => ({key: name, label: name, danger: name === '删除' || name === '取消任务'})),
                  onClick: ({key, domEvent}) => {
                    // The command may focus a confirmation button during this keydown.
                    const keyboard = 'key' in domEvent
                    if (keyboard) domEvent.preventDefault()
                    run(key, task, keyboard ? () => restoreTaskFocus(task.id) : undefined)
                  },
                }}><Button type="text" shape="circle" size="small" icon={<MoreOutlined/>} aria-label={task.title + '的操作'}/></Dropdown>}
              </div>
              {showProject && <div className="task-project">{label(task.data.projectId)}</div>}
              <div className="task-byline"><span>{task.status === '待复核' ? '复核' : '办理'} · {label(person)}</span>
                {task.data.priority === '紧急' && <strong>紧急</strong>}</div>
              {task.data.due && <time dateTime={task.data.due}><CalendarOutlined/> {task.data.due}</time>}
            </article>
          })}
          {action ? <div className="task-drop-hint">{over === status ? '松开以' : '拖到此处可'}{action}</div> :
            !items.length && <div className="task-lane-empty">暂无任务</div>}
        </section>
      })}
    </div>}
  </div>
}
