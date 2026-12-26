import { useState } from 'react'
import { ColumnHeightOutlined } from '@ant-design/icons'
import { Button, Dropdown } from 'antd'

const items = [
  { key: 'large', label: '宽松' },
  { key: 'middle', label: '中等' },
  { key: 'small', label: '紧凑' },
] as const
type Density = typeof items[number]['key']
const storageKey = 'lexdesk.tableDensity'
function asDensity(key: string | null): Density {
  return items.find(item => item.key === key)?.key ?? 'middle'
}

/** Apply the reader's preferred row height when opening another ledger. */
export function useTableDensity() {
  const [size, setSize] = useState<Density>(() => {
    try { return asDensity(localStorage.getItem(storageKey)) } catch { return 'middle' }
  })
  const label = '列表密度（' + items.find(item => item.key === size)!.label + '）'
  const control = <Dropdown key="density" trigger={['click']} placement="bottomRight" menu={{
    selectable: true, selectedKeys: [size], items: [...items],
    onClick: ({ key }) => {
      setSize(asDensity(key))
      try { localStorage.setItem(storageKey, key) } catch { /* Only apply in this view. */ }
    },
  }}><Button type="text" aria-label={label} title={label} icon={<ColumnHeightOutlined aria-hidden="true" />} /></Dropdown>
  return { size, control }
}
