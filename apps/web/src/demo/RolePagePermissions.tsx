import { UndoOutlined } from '@ant-design/icons'
import { Button, Checkbox, Empty, Form, Segmented, Select, Tooltip } from 'antd'
import { useState } from 'react'
import { actions, groups } from './catalog'

export default function RolePagePermissions({ value = [], onChange, id, editing }: {
  value?: string[]; onChange?: (pages: string[]) => void; id?: string; editing: boolean
}) {
  const form = Form.useFormInstance()
  const operations: string[] = Form.useWatch('actions', form) || []
  const overrides: Record<string, string[]> = JSON.parse(Form.useWatch('pageOps', form) || '{}')
  const [moduleId, setModuleId] = useState('all')
  const [view, setView] = useState<'all' | 'granted'>(editing ? 'granted' : 'all')
  const selected = new Set(value)
  const allModules = moduleId === 'all'
  const scopedGroups = allModules ? groups : groups.filter(group => group.id === moduleId)
  const scopedPages = scopedGroups.flatMap(group => group.pages)
  const grantedCount = scopedPages.filter(page => selected.has(page.key)).length
  const visibleGroups = scopedGroups.map(group => ({
    ...group,
    pages: view === 'all' ? group.pages : group.pages.filter(page => selected.has(page.key)),
  })).filter(group => group.pages.length > 0)

  function changePages(keys: string[], enable: boolean) {
    const next = new Set(selected)
    for (const key of keys) {
      if (enable) next.add(key)
      else next.delete(key)
    }
    onChange?.([...next])
  }

  function setOverride(page: string, allowed?: string[]) {
    const next = { ...overrides }
    if (allowed) next[page] = allowed
    else delete next[page]
    form.setFieldValue('pageOps', JSON.stringify(next))
  }

  return <div className="role-permission-editor" id={id} tabIndex={-1}>
    <div className="permission-toolbar">
      <Select aria-label="筛选业务模块" value={moduleId} onChange={setModuleId}
        options={[{value:'all', label:'全部模块'}, ...groups.map(group => ({ value: group.id, label: group.name }))]}/>
      <Segmented<'all' | 'granted'> aria-label="页面授权筛选" value={view} onChange={setView} options={[
        {value:'all', label:'全部页面（' + scopedPages.length + '）'},
        {value:'granted', label:'已授权（' + grantedCount + '）'},
      ]}/>
    </div>
    <div className="permission-scroll">
      <table className="permission-table" aria-label="页面与操作授权">
        <thead><tr>
          {allModules && <th scope="col" className="permission-module">模块</th>}
          <th scope="col" className="permission-page">{!allModules && view === 'all' && <Checkbox aria-label="选择本模块全部页面"
            checked={grantedCount === scopedPages.length} indeterminate={grantedCount > 0 && grantedCount < scopedPages.length}
            onChange={e => changePages(scopedPages.map(page => page.key), e.target.checked)}/>} 页面</th>
          {actions.map(action => <th scope="col" key={action}>{action}</th>)}
        </tr></thead>
        {visibleGroups.map(group => <tbody key={group.id} aria-label={group.name}>{group.pages.map((page, index) => {
          const enabled = selected.has(page.key)
          const allowed = overrides[page.key] ?? operations
          return <tr key={page.key}>
            {allModules && index === 0 && <th scope="rowgroup" className="permission-module" rowSpan={group.pages.length}>{group.name}</th>}
            <th scope="row" className="permission-page">
              {allModules && index === 0 && <small className="permission-mobile-module">{group.name}</small>}
              <Checkbox checked={enabled} onChange={e => changePages([page.key], e.target.checked)}>{page.title}</Checkbox>
              {enabled && overrides[page.key] && <Tooltip title="恢复角色默认操作">
                <Button size="small" type="text" icon={<UndoOutlined/>} aria-label={'恢复' + page.title + '的默认操作'}
                  onClick={() => setOverride(page.key)}/>
              </Tooltip>}
            </th>
            {actions.map(action => <td key={action}>
              <Checkbox aria-label={page.title + ' · ' + action} disabled={!enabled || !operations.includes(action)}
                checked={enabled && operations.includes(action) && allowed.includes(action)}
                onChange={e => setOverride(page.key, e.target.checked
                  ? [...allowed, action] : allowed.filter(op => op !== action))}/>
            </td>)}
          </tr>
        })}</tbody>)}
      </table>
      {visibleGroups.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前范围内暂无已授权页面">
        <Button size="small" onClick={() => setView('all')}>查看全部页面</Button>
      </Empty>}
    </div>
  </div>
}
