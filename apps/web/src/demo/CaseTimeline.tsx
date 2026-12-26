import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, Empty, Input, Select, Space } from 'antd'
import { BankOutlined, CalendarOutlined, CheckOutlined, DownOutlined, FileAddOutlined, FileDoneOutlined,
  FileTextOutlined, FolderOutlined, InfoCircleOutlined, LeftOutlined, RightOutlined, SearchOutlined, UpOutlined, WalletOutlined } from '@ant-design/icons'
import { caseTimelines, timelineNodes, timelineTypes, filterCases, relations, timelineDate, timelineRecord, weekday, type Relation, type TimelineNode } from '../domain/caseTimeline'
import { stamp } from '../domain/format'
import { get } from '../domain/model'
import { OverlayPresence } from '../interaction'
import { Detail } from './Detail'
import { useDemo } from './context'
import './caseTimeline.css'

const icons:Record<string,ReactNode>={
  'file-plus-2':<FileAddOutlined/>,check:<CheckOutlined/>, 'calendar-clock':<CalendarOutlined/>,
  landmark:<BankOutlined/>,wallet:<WalletOutlined/>,'receipt-text':<FileTextOutlined/>,
  'file-check-2':<FileDoneOutlined/>,archive:<FolderOutlined/>,
}
const options=(values:string[],all:string)=>[{value:'',label:all},...values.map(value=>({value,label:value}))]
export default function CaseTimeline(){
  const {s,p}=useDemo()
  const [now,setNow]=useState(()=>stamp().slice(0,16))
  useEffect(()=>{const timer=setInterval(()=>setNow(stamp().slice(0,16)),30000);return()=>clearInterval(timer)},[])
  const lines=useMemo(()=>caseTimelines(s,p,now),[s,p,now])
  const [role,setRole]=useState<Relation>('我申请的')
  const [text,setText]=useState(''),[status,setStatus]=useState(''),[type,setType]=useState('')
  const [selected,setSelected]=useState(''),[active,setActive]=useState('')
  const [drill,setDrill]=useState(false)
  const list=filterCases(lines,role,text,status)
  const matter=list.find(c=>c.id===selected)||list[0]
  const states=Array.from(new Set(lines.filter(c=>c.relations.includes(role)).map(c=>c.status)))
  const events=timelineNodes(matter,type)
  const year=now.slice(0,4)
  function reset(){
    setActive('');setType('');setSelected('');setDrill(false)
  }
  function show(id:string){
    if(matter?.id!==id)setType('')
    setSelected(id);setDrill(true);setActive('')
  }
  const agenda=matter?.next
  return <section className={'case-line'+(drill&&matter?' is-drilled':'')} aria-label="案件时间线">
    <div className="cl-browser">
      <header>
        <div className="cl-between"><h1>案件时间线</h1>
          <Select aria-label="筛选案件状态" value={status} options={options(states,'全部状态')}
            variant="borderless" popupMatchSelectWidth={140} onChange={v=>{reset();setStatus(v)}}/>
        </div>
        <div className="cl-segments" role="group" aria-label="与我的关系">
          {relations.map(r=><button key={r} aria-pressed={r===role} onClick={()=>{
            if(role!==r){reset();setRole(r);setText('');setStatus('')}
          }}>{r}</button>)}
        </div>
        <Input allowClear value={text} aria-label="搜索案件" prefix={<SearchOutlined/>} placeholder="搜索案件、案号或承办律师"
          onChange={e=>{reset();setText(e.target.value)}}/>
      </header>
      <div className="cl-list" key={role+status+text}>
        <h3>最近更新 · {list.length} 件</h3>
        {list.map(c=>{
          const last=c.events[0]||c.next!
          return <button key={c.id} className="cl-case" onClick={()=>show(c.id)} aria-current={c.id===matter.id}>
            <strong>{c.title}</strong>
            <span>{c.number||c.status}</span>
            <span className="cl-between"><span>{last.title}</span><time>{timelineDate(last.date,year)}</time></span>
          </button>
        })}
        {!list.length&&<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text||status?'没有匹配的案件':'暂无'+role.slice(1)+'案件'}>
          {(text||status)&&<Button onClick={()=>{reset();setText('');setStatus('')}}>清空筛选</Button>}</Empty>}
      </div>
    </div>
    {matter?<article className="cl-track" key={matter.id}>
      <button className="cl-back" onClick={()=>setDrill(false)}><LeftOutlined/> 案件列表</button>
      <div className="cl-between"><h2>{matter.title}</h2>
        {!matter.limited&&<Button shape="circle" size="large" aria-label="查看案件详情" icon={<InfoCircleOutlined/>} onClick={()=>setActive('case')}/>}
      </div>
      <div className="cl-meta">
        {matter.number&&<span>{matter.number}</span>}{matter.lawyer&&<span>{matter.lawyer}</span>}
        <span className="cl-state">{matter.status}</span>
      </div>
      {agenda&&<button className="cl-next" onClick={()=>setActive(agenda.key)}>
        <span className="cl-day"><small>{weekday(agenda.date)}</small>{Number(agenda.date.slice(8))}</span>
        <span><small>下一安排</small><b>{agenda.title}</b></span>
        <time>{timelineDate(agenda.date,year)}　{agenda.time}</time><RightOutlined/>
      </button>}
      <div className="cl-between cl-section"><h3>办理历程</h3>
        <Select aria-label="筛选事项类型" value={type} variant="borderless" popupMatchSelectWidth={150}
          options={options(timelineTypes(matter),'业务与审批')} onChange={setType}/>
      </div>
      {events.map((e,i)=>{
        const same=events[i-1]?.date===e.date
        return <button key={e.key} className="cl-entry" aria-pressed={e.key===active} onClick={()=>setActive(e.key)}
          aria-label={[e.date,e.time,e.title,e.amount,e.subtitle,'查看详情'].filter(Boolean).join(' ')}>
          <span className="cl-date">{!same&&<>
            {e.date.slice(0,4)!==year&&<small>{e.date.slice(0,4)}年</small>}
            <b>{Number(e.date.slice(8))}</b>{Number(e.date.slice(5,7))}月<small>{weekday(e.date)}</small>
          </>}</span>
          <span className="cl-rail"><span className="cl-dot" data-kind={e.category}>{icons[e.icon]||<FileTextOutlined/>}</span></span>
          <time>{e.time}</time>
          <span className="cl-copy"><strong>{e.title}</strong><small>{e.subtitle}</small></span>
          <span className="cl-extra">{e.amount?<b>{e.amount}</b>:e.file?<span title={e.file}><FileTextOutlined/> {e.file}</span>:null}</span>
          <RightOutlined/>
        </button>
      })}
      {!events.length&&<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无办理记录"/>}
    </article>:<div className="cl-placeholder">选择案件后查看办理历程</div>}
    {matter&&<OverlayPresence key={'detail:'+matter.id} value={active||undefined}>{(key,motion)=>{
      const index=events.findIndex(item=>item.key===key)
      const node:TimelineNode|undefined=agenda?.key===key?agenda:events[index]
      const row=key==='case'&&!matter.limited?get(s,matter.id):node&&get(s,node.rowId)
      if(!row)return null
      const close=()=>setActive('')
      const footer=<Space>
        {index>=0&&events.length>1&&<>
          <Button disabled={!index} onClick={()=>setActive(events[index-1].key)} icon={<UpOutlined/>}>上一条</Button>
          <Button disabled={index===events.length-1} onClick={()=>setActive(events[index+1].key)} icon={<DownOutlined/>}>下一条</Button>
        </>}
        <Button type="primary" onClick={close}>返回时间线</Button>
      </Space>
      return <Detail key={key} {...motion} row={timelineRecord(row,key)} close={close} timeline={{node,footer}}/>
    }}</OverlayPresence>}
  </section>
}
