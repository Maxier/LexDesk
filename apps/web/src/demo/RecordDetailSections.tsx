import type { ReactNode } from 'react'
import { list, specs, type Row } from './catalog'
import { useDemo } from './context'
import { Attachment } from './fields'
import { display, fieldName } from './presentation'

export function DetailSection({ title, children }: { title:string; children:ReactNode }) {
  return <section className="drawer-section"><h3>{title}</h3>{children}</section>
}

export function RecordFields({ row, keys, phoneLink = false }: { row:Row; keys:string[]; phoneLink?:boolean }) {
  const { s } = useDemo()
  const fields = specs[row.kind]?.fields || []
  return <dl className="drawer-fields">{keys.map(key => {
    const text = display(s,row,key)
    const type = fields.find(f => f.key === key)?.type
    const wide = type === 'textarea' || type === 'upload' || text.length > 45
    return <div key={key} className={wide ? 'field-wide' : undefined}>
      <dt>{fieldName(row.kind,key)}</dt>
      <dd>{type === 'upload' ? <div className="drawer-files">{list(row.data[key]).map(id =>
        <Attachment key={id} id={id} title={row.title}/>)}</div> :
        phoneLink && key === 'phone' ? <a href={'tel:' + row.data.phone}>{text}</a> : text}</dd>
    </div>
  })}</dl>
}
