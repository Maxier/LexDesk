import { Button, Space, Typography, notification } from 'antd'
import { useEffect, useRef, useState, type RefObject } from 'react'

import { checkReload, watchReleases } from './domain/release'

const notice = { top: 80, maxCount: 1, stack: false }
const key = 'workspace-update'
type Props = { writing?: RefObject<boolean> }


function RefreshActions({ writing, close }: Props & { close: () => void }) {
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const busy = () => writing?.current || document.querySelector('.ant-upload-list-item-uploading, .ant-btn-loading:not(.release-notice *)')
  const busyMessage = '操作正在处理中，请完成后再刷新。'

  async function refresh() {
    if (busy()) return setError(busyMessage)
    const controller = new AbortController()
    request.current = controller
    setChecking(true)
    setError('')
    const state = await checkReload(controller.signal)
    setChecking(false)
    if (state === 'offline') return setError('暂时无法检查版本，请稍后重试。')
    if (state === 'current') return close()
    if (controller.signal.aborted) return
    if (busy()) return setError(busyMessage)
    const editing = Array.from(document.querySelectorAll('form, [role="dialog"], [contenteditable="true"]'))
      .some(node => node.getClientRects().length)
    if (editing && !window.confirm('刷新会丢失未保存的内容，确定现在刷新吗？')) return
    window.location.reload()
  }

  return <Space orientation="vertical" align="end">
    {error && <Typography.Text role="alert" type="warning">{error}</Typography.Text>}
    <Space>
      <Button type="text" onClick={() => { request.current?.abort(); close() }}>稍后刷新</Button>
      <Button type="primary" loading={checking} onClick={refresh}>立即刷新</Button>
    </Space>
  </Space>
}

export default function ReleaseNotice({ writing }: Props) {
  const [api, holder] = notification.useNotification(notice)
  useEffect(() => watchReleases(latest => {
    const close = () => api.destroy(key)
    if (!latest) return close()
    api.info({
      key, className:'release-notice', placement:'topRight', duration:0, role:'status',
      title:'工作台已更新', description:'请先保存当前内容，再刷新使用新版本。',
      actions:<RefreshActions key={latest} writing={writing} close={close} />,
    })
  }), [api, writing])
  return holder
}
