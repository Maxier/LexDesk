import { Tag } from 'antd'

export function Status({ value }: { value: string }) {
  const red = ['已拒绝', '付款待核', '已逾期', '流程异常'],
    orange = ['待补正', '待核实', '待归档', '待付款', '待签发', '待开票', '待核销', '待认领'],
    green = [
      '已通过',
      '已签发',
      '已归档',
      '已退款',
      '已开票',
      '已核销',
      '启用',
      '已发布',
      '已生效',
      '已付款',
      '有效',
      '已确认',
    ]
  const color = red.includes(value)
    ? 'red'
    : orange.includes(value)
      ? 'orange'
      : green.includes(value)
        ? 'green'
        : ['草稿', '已取消', '已撤回', '停用', '已作废', '已删除'].includes(value)
          ? undefined
          : 'blue'
  return (
    <Tag color={color} variant="filled">
      {value || '—'}
    </Tag>
  )
}
export { fieldName, valueOf, display, columnsFor } from '../domain/ledger'
export { buttons, noticeRows, markRead } from '../domain/operations'
export const readonlyPages = [
  'directory',
  'issued',
  'cases',
  'conflicts',
  'archived',
  'pending',
  'handled',
  'initiated',
  'exceptions',
  'audit',
]
