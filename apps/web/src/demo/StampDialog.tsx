import { RecordDrawer, RecordSections } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import { Alert, Button, InputNumber, Select, Slider, Space } from 'antd'
import { useEffect, useState, type PointerEvent } from 'react'
import type { Row } from './catalog'
import { ApiError, csrf, request } from './live'
import { loadSeals, sealImage, type SealEntry } from './sealLibraryApi'
import { useDemo } from './context'
import type { OverlayMotion } from '../interaction'

export default function StampDialog({row,close,...motion}:{row:Row;close:()=>void} & OverlayMotion) {
  const {commit,live} = useDemo()
  const [page,setPage] = useState(1), [pages,setPages] = useState(1)
  const [paper,setPaper] = useState(''), [entries,setEntries] = useState<SealEntry[]>([])
  const [selected,setSelected] = useState<string>(), [reload,setReload] = useState(0)
  const [loadingSeals,setLoadingSeals] = useState(true), [libraryError,setLibraryError] = useState('')
  const entry = entries.find(item=>item.id===selected)
  const seal = entry ? sealImage(entry,row.id) : ''
  const [pageRatio,setPageRatio] = useState(0), [imageRatio,setImageRatio] = useState(0)
  const [width,setWidth] = useState(18), [point,setPoint] = useState({x:0.68,y:0.68})
  const [busy,setBusy] = useState(false), [error,setError] = useState('')
  const base = 'letters/seals/'+encodeURIComponent(row.id)
  useEffect(()=>{
    const controller = new AbortController()
    let url = ''
    setPaper(''); setPageRatio(0); setError('')
    if (live) request(base+'/preview?page='+page,{signal:controller.signal}).then(async res=>{
      const blob = await res.blob()
      if (controller.signal.aborted) return
      url = URL.createObjectURL(blob); setPaper(url); setPages(Number(res.headers.get('X-Page-Count')))
    }).catch(e=>{if (!controller.signal.aborted) setError(e.message)})
    return ()=>{controller.abort(); if (url) URL.revokeObjectURL(url)}
  },[base,page,live])
  useEffect(()=>{
    if (!live) return
    const controller = new AbortController()
    setLoadingSeals(true); setLibraryError(''); setEntries([]); setSelected(undefined); setImageRatio(0)
    loadSeals(row.id,controller.signal).then(items=>{
      if (controller.signal.aborted) return
      setEntries(items)
      if (items.length === 1) setSelected(items[0].id)
    }).catch(e=>{if (!controller.signal.aborted) setLibraryError(e.message)})
      .finally(()=>{if (!controller.signal.aborted) setLoadingSeals(false)})
    return ()=>controller.abort()
  },[live,row.id,reload])
  const w = width/100, h = w*pageRatio*imageRatio
  const left = Math.max(0,Math.min(1-w,point.x-w/2)), top = Math.max(0,Math.min(1-h,point.y-h/2))
  function place(e:PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    setPoint({x:(e.clientX-rect.left)/rect.width,y:(e.clientY-rect.top)/rect.height})
  }
  async function submit() {
    if (!entry || !paper || !imageRatio || !pageRatio || h>1) return
    setBusy(true); setError('')
    try {
      const result = await request(base+'/stamp',{method:'POST',headers:{'X-CSRF-TOKEN':await csrf(),'Content-Type':'application/json'},
        body:JSON.stringify({sealId:entry.id,revision:entry.revision,position:{page,left,top,width:w}})})
      const {key} = await result.json()
      if (await commit(()=>{},'已生成盖章件并登记签发',{type:'action',id:row.id,action:'登记签发',
        values:{stampedFile:key,stampSource:row.data.materials}})) close()
    } catch(e) {
      setError((e as Error).message)
      if (e instanceof ApiError && (e.status===409 || e.status===404)) setReload(n=>n+1)
    } finally {setBusy(false)}
  }
  return <RecordDrawer {...motion} title="合同图片盖章" onClose={busy ? undefined : close} mask={{closable:!busy}}
    footer={<Space><Button onClick={close} disabled={busy}>取消</Button>
      <Button type="primary" loading={busy} onClick={submit} disabled={!entry || !paper || !imageRatio || !pageRatio || h>1}>生成盖章件并签发</Button></Space>}>
    <RecordHeader title={row.title} status={row.status} id={row.id} date={row.date}/>
    <RecordSections sections={[{title:'用印设置',content:<>
    <Space wrap style={{marginBottom:12}}>
      <label>使用印章　<Select aria-label="选择印章" placeholder="请选择印章" style={{width:200}} value={selected}
        loading={loadingSeals} disabled={loadingSeals || !entries.length || busy} showSearch={{optionFilterProp:'label'}}
        options={entries.map(item=>({value:item.id,label:item.name}))}
        onChange={id=>{setSelected(id);setImageRatio(0);setError('')}}/></label>
      <label>合同页 <InputNumber aria-label="合同页码" min={1} max={pages} precision={0} value={page} onChange={n=>{if(n) setPage(n)}}/> / {pages}</label>
      <span>印章宽度</span><Slider aria-label="印章宽度" style={{width:100}} min={3} max={60} value={width} onChange={setWidth}/>
    </Space>
    {error && <Alert type="error" showIcon title={error} action={live && <Button size="small" onClick={()=>{setError('');setReload(n=>n+1)}}>刷新印章</Button>}/>}
    {live && !loadingSeals && (libraryError || !entries.length) &&
      <Alert type={libraryError?'error':'info'} showIcon title={libraryError || '没有符合申请类别的可用印章，请联系印章管理员。'}
        action={<Button size="small" onClick={()=>setReload(n=>n+1)}>刷新印章</Button>}/>}

    {!live && <Alert type="info" title="请在已登录的业务工作台使用合同原件盖章"/>}
    {live && <p>{row.data.materials.split('~')[0]} · 点击或拖动印章选择位置</p>}
    </>},{title:'合同预览',content:
    <div style={{background:'#f3f5f8',padding:12}}>
      {paper ? <div role="group" aria-label="合同盖章位置" tabIndex={0} onKeyDown={e=>{
        const keys:Record<string,[number,number]>={ArrowLeft:[-.01,0],ArrowRight:[.01,0],ArrowUp:[0,-.01],ArrowDown:[0,.01]}
        if (keys[e.key]) {e.preventDefault();const [x,y]=keys[e.key];setPoint({x:left+w/2+x,y:top+h/2+y})}
      }} style={{position:'relative',lineHeight:0,touchAction:'none',cursor:'crosshair'}}
        onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);place(e)}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) place(e)}}>
        <img src={paper} alt={'合同第 '+page+' 页'} draggable={false} style={{width:'100%'}} onLoad={e=>setPageRatio(e.currentTarget.naturalWidth/e.currentTarget.naturalHeight)}/>
        {seal && <img key={seal} src={seal} alt="印章位置预览" draggable={false} onLoad={e=>setImageRatio(e.currentTarget.naturalHeight/e.currentTarget.naturalWidth)}
          onError={()=>{setImageRatio(0);setError('无法读取印章图片，请刷新印章列表')}} style={{position:'absolute',pointerEvents:'none',left:left*100+'%',top:top*100+'%',width:width+'%'}}/>}
      </div> : live && !error && '正在读取合同页面…'}
    </div>
    }]}/>
  </RecordDrawer>
}
