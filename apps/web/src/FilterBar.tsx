import { useId, useState, type ReactNode } from 'react'
import { FilterOutlined } from '@ant-design/icons'
import { Button } from 'antd'

/** Search stays visible. Narrow panels disclose the remaining fields on demand. */
export function FilterBar({ search, activeCount, children }: {
  search: ReactNode
  activeCount: number
  children: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const fieldsId = useId()
  return <div className="list-filter-region">
    <div className="settings-filters">
      {search}
      <Button className="filter-disclosure" icon={<FilterOutlined aria-hidden="true" />} aria-expanded={expanded}
        aria-controls={fieldsId} onClick={() => setExpanded(value => !value)}>
        {expanded ? '收起筛选' : '筛选'}{activeCount > 0 && `（${activeCount}）`}
      </Button>
      <div id={fieldsId} className="filter-fields" data-open={expanded}>{children}</div>
    </div>
  </div>
}
