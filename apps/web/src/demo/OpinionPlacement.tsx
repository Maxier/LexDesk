import { useEffect, useState, type PointerEvent } from 'react'
import { Alert, Button, Form, Space, Spin, Typography } from 'antd'
import { matchesPreview, opinionPositionStyle, placeOpinion, readPosition, type OpinionPosition, type OpinionPreview } from '../domain/opinion'
import { csrf, request } from './live'

interface Props {
  source: string
  value?: string
  onChange?: (value:string)=>void
  record?: string
}

export function OpinionField(props: Omit<Props,'source'>) {
  const files = Form.useWatch('materials') as string[] | undefined
  const source = files?.length === 1 ? files[0] : ''
  return source ? <OpinionPlacement key={source} source={source} {...props}/> :
    <Typography.Text type="secondary">上传一份意见书后可预览并定位，默认显示末页。</Typography.Text>
}

export function OpinionPlacement({source, value='', onChange, record}:Props) {
  const saved = readPosition(value,source)
  const [page,setPage] = useState(saved?.page || 0)
  const [attempt,retry] = useState(0)
  const [preview,setPreview] = useState<OpinionPreview>()
  const [pos,setPos] = useState<OpinionPosition>()
  const [error,setError] = useState('')
  useEffect(()=>{
    const ctrl = new AbortController()
    const load = async () => {
      setPreview(undefined)
      setError('')
      const response = await request('letters/opinions/preview', {
        method:'POST', signal:ctrl.signal, body:JSON.stringify({source,page,record}),
        headers:{'Content-Type':'application/json','X-CSRF-TOKEN':await csrf()},
      })
      const p:OpinionPreview = await response.json()
      if (ctrl.signal.aborted) return
      const previous = readPosition(value,source)
      const matches = matchesPreview(previous,p)
      if (record && !matches) throw Error('版面或用章已变更，请退补后由申请人重新确认盖章位置。')
      if (previous && !matches) onChange?.('')
      setPreview(p)
      setPos(matches ? previous : placeOpinion(source,p))
    }
    void load().catch(e=>{ if (!ctrl.signal.aborted) setError(e.message) })
    return ()=>ctrl.abort()
    // Editing the position must not trigger another Word conversion.
  },[source,page,record,attempt])
  if (error) return <Alert type="warning" title={error} action={<Button onClick={()=>retry(n=>n+1)}>重试</Button>}/>
  if (!preview || !pos) return <Space><Spin size="small"/>正在生成预览…</Space>
  const changePage = (next:number) => { onChange?.(''); setPage(next) }
  const move = (event:PointerEvent<HTMLDivElement>) => {
    if (record || !event.isPrimary) return
    const rect=event.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    if (saved) onChange?.('')
    setPos(placeOpinion(source,preview,(event.clientX-rect.left)/rect.width,(event.clientY-rect.top)/rect.height))
  }
  return <div style={{maxWidth:620,margin:'auto'}}>
    <Space wrap style={{marginBottom:10}}>
      {!record && <Button size="small" disabled={preview.page<=1} onClick={()=>changePage(preview.page-1)}>上一页</Button>}
      <span>第 {preview.page} / {preview.pages} 页</span>
      {!record && <Button size="small" disabled={preview.page>=preview.pages} onClick={()=>changePage(preview.page+1)}>下一页</Button>}
      <Typography.Text strong>{preview.sealName}</Typography.Text>
    </Space>
    <div style={{position:'relative',cursor:record?'default':'crosshair',touchAction:record?'auto':'none',outline:'1px solid #a2aabb55'}}
      onPointerDown={e=>{if(!record){e.currentTarget.setPointerCapture(e.pointerId);move(e)}}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) move(e)}}>
      <img draggable={false} style={{width:'100%',display:'block'}} alt="意见书预览" src={'data:image/png;base64,'+preview.image}/>
      <div style={{...opinionPositionStyle(pos),position:'absolute',pointerEvents:'none',boxSizing:'border-box',border:'2px dashed #d12c33',
        borderRadius:'50%',background:'#df252510',color:'#ab2026',display:'grid',placeItems:'center',fontSize:12}}>盖章位置</div>
    </div>
    {!record && <Space wrap style={{marginTop:10}}>
      <Button type={saved?'default':'primary'} disabled={!!saved} onClick={()=>onChange?.(JSON.stringify(pos))}>{saved?'位置已确认':'确认盖章位置'}</Button>
      <Typography.Text type="secondary">点击或拖动调整位置，审核通过后自动盖章。</Typography.Text>
    </Space>}
  </div>
}
