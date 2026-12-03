import { Button, Empty, Select, Space, Table, Tag } from 'antd'
import { useState } from 'react'
import type { Row } from './catalog'
import { useDemo } from './context'
import { allowed, archiveCategories, archiveRequired, canSee, of } from './model'
import { RecordDrawer } from './RecordLayout'

type Entry = { id?:string; title:string; version:string; category:string }

export function ArchiveDirectory({matter,request,onNavigate}: {
  matter:Row; request?:Row; onNavigate?:()=>void
}) {
  const {s,p,open,edit} = useDemo()
  const archive = request || of(s,'archives').find(r=>r.caseId===matter.id && ['已归档','审批中','流转中'].includes(r.status) && canSee(s,p,r))
  const files = of(s,'files').filter(r=>r.caseId===matter.id && canSee(s,p,r))
    .sort((a,b)=>Number(a.data.order || 0)-Number(b.data.order || 0) || a.id.localeCompare(b.id))
  const byId = new Map(files.map(r=>[r.id,r]))
  const frozen = archive?.data.frozen
  const entries: Entry[] = frozen ? (JSON.parse(frozen) as string[][]).map(([title,version,category,id])=>{
    const matches = id ? [] : files.filter(f=>f.title===title && f.data.version===version)
    const file = id ? byId.get(id) : matches.length===1 ? matches[0] : undefined
    return {title,version,category:category || file?.data.category || '历史未分类材料',id:file?.id}
  }) : files.map(r=>({id:r.id,title:r.title,category:r.data.category || '未分类',version:r.data.version}))
  const required = archiveRequired(s,matter.id,archive)
  const names = [...new Set([...archiveCategories(s,matter.id,archive),...entries.map(e=>e.category)])]
  const grouped = names.map(name=>({name,required:required.includes(name),files:entries.filter(e=>e.category===name)}))
  const mayAdd = !frozen && matter.status!=='已归档' && allowed(s,p,'files','编辑')
  return <Table size="small" pagination={false} rowKey="name" dataSource={grouped}
    columns={[
      {title:'材料分类',dataIndex:'name',render:(name:string,row)=><Space wrap>{name}
        <Tag color={row.required && !row.files.length?'orange':undefined}>{row.required ? (row.files.length?'必交':'缺件') : '选收'}</Tag>
      </Space>},
      {title:frozen?'验收时的材料版本':'已入卷材料',render:(_,row)=>row.files.length ? <Space wrap>
        {row.files.map((file,i)=>{
          const record = file.id && byId.get(file.id)
          const name = file.title + (file.version?' · V'+file.version:'')
          return record ? <Button key={record.id} size="small" type="link" onClick={()=>{onNavigate?.();open(record)}}>{name}</Button>
            : <span key={i}>{name}</span>
        })}
      </Space> : '—'},
      ...(mayAdd ? [{title:'操作',width:76,render:(_:unknown,row:{name:string})=><Button type="link" size="small"
        onClick={()=>{onNavigate?.();edit('files',undefined,{caseId:matter.id,category:row.name})}}>入卷</Button>}] : []),
    ]}/>
}

export function ArchiveDirectoryPicker({close,initialCase}:{close:()=>void; initialCase?:string}) {
  const {s,p} = useDemo()
  const cases = of(s,'intake').filter(r=>r.data.caseNo && canSee(s,p,r))
  const [id,setId] = useState(initialCase || (cases.length===1 ? cases[0].id : undefined))
  const matter = cases.find(c=>c.id===id)
  return <RecordDrawer open title="分类归档目录" onClose={close}>
    <Space direction="vertical" size="middle" style={{width:'100%',padding:16}}>
      <Select showSearch optionFilterProp="label" aria-label="选择归档案件" placeholder="按案号或名称选择案件"
        style={{width:'100%'}} value={id} onChange={setId}
        options={cases.map(c=>({value:c.id,label:[c.data.caseNo,c.title,c.data.type].filter(Boolean).join(' · ')}))}/>
      {matter ? <ArchiveDirectory matter={matter} onNavigate={close}/> : <Empty description={cases.length?'请选择案件查看目录':'暂无可查看的案件'}/>}
    </Space>
  </RecordDrawer>
}
