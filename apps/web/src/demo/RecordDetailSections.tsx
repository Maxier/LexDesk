import type { ReactNode } from 'react'
import { list, specs, type Row } from './catalog'
import { useDemo } from './context'
import { Attachment } from './fields'
import { display, fieldName } from './presentation'
import { isNumberRule, parseNumberConfig } from '../domain/numbering'

export function DetailSection({ title, children }: { title:string; children:ReactNode }) {
  return <section className="drawer-section"><h3>{title}</h3>{children}</section>
}

export function RecordFields({ row, keys, phoneLink = false }: { row:Row; keys:string[]; phoneLink?:boolean }) {
  const { s } = useDemo()
  const fields = specs[row.kind]?.fields || []
  return <dl className="drawer-fields">{keys.map(key => {
    const numbered = row.kind==='rules' && isNumberRule(row.data.type)
    const label = numbered && key==='parameters' ? '编号格式'
      : row.kind==='rules' && key==='value' ? numbered ? '编号前缀'
        : row.data.type==='首函押金' ? '首函押金（元）' : row.data.type==='收费标准' ? '收费标准' : undefined
      : undefined
    const text = numbered && key==='parameters'
      ? parseNumberConfig(row.data.type,row.data.applies,row.data.parameters).pattern : display(s,row,key)
    const type = fields.find(f => f.key === key)?.type
    const wide = type === 'textarea' || type === 'upload' || text.length > 45
    return <div key={key} className={wide ? 'field-wide' : undefined}>
      <dt>{label || fieldName(row.kind,key)}</dt>
      <dd>{type === 'upload' ? <div className="drawer-files">{list(row.data[key]).map(id =>
        <Attachment key={id} id={id} title={row.title}/>)}</div> :
        phoneLink && key === 'phone' ? <a href={'tel:' + row.data.phone}>{text}</a> : text}</dd>
    </div>
  })}</dl>
}
