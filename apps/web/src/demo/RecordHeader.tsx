import { FileTextOutlined } from '@ant-design/icons'
import { Status } from './presentation'

type Props = {
  title: string
  status?: string
  id?: string
  owner?: string
  ownerLabel?: string
  date?: string
}

export function RecordHeader({ title, status, id, owner, ownerLabel = '登记人', date }: Props) {
  return <div className="record-head">
    <span className="record-icon" aria-hidden="true"><FileTextOutlined /></span>
    <div>
      <div className="record-identity"><h2>{title}</h2>{status && <Status value={status} />}</div>
      {(id || owner || date) && <div className="record-meta">
        {id && <span>编号　{id}</span>}
        {owner && <span>{ownerLabel}　{owner}</span>}
        {date && <span>登记日期　{date}</span>}
      </div>}
    </div>
  </div>
}
