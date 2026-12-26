import { assignableTeams } from '../domain/model'
import { RecordDrawer, RecordSections } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import { DateField } from '../DateField'
import { useEffect, useState } from 'react'
import { Button, Form, Input, Select, Space } from 'antd'
import type { Data, Row } from './catalog'
import { join, list } from './catalog'
import { get, label, of, canSee, access, partyLinks } from './model'
import { day } from '../domain/format'
import { projectCommand, projectRows, projectTemplates, projectMembers } from '../domain/projects'
import { optionsFor, UploadField } from './fields'
import { useDemo } from './context'
import { dictionaryOptions } from '../domain/dictionaries'

export interface ProjectDialog { action:string; target?:Row; project?:Row; caseId?:string }
type Option = {value:string;label:string}
type Field = {key:string;name:string;type?:'date'|'long'|'multiple'|'files';options?:Option[];optional?:boolean}
const opts=(values:string[])=>values.map(value=>({value,label:value}))
const options=(rows:Row[])=>rows.map(r=>({value:r.id,label:r.title}))
const field=(key:string,name:string,extra:Partial<Field>={}):Field=>({key,name,...extra})

export function ProjectForm({dialog:d,close,onCreated}:{dialog:ProjectDialog;close:()=>void;onCreated:(caseId:string)=>void}) {
  const {s,p,commit}=useDemo(), [form]=Form.useForm(), [busy,setBusy]=useState(false)
  const project=d.project, target=d.target, action=d.action
  const cases=of(s,'intake').filter(r=>r.data.caseNo && r.status==='办理中' && canSee(s,p,r) && !of(s,'projects').some(x=>x.caseId===r.id))
  const people=of(s,'people').filter(r=>r.status==='启用')
  const members=project?people.filter(r=>projectMembers(project).includes(r.id)):people
  const stages=project?projectRows(s,project.id,'projectStages').filter(r=>r.status!=='已完成').sort((a,b)=>+a.data.sequence-+b.data.sequence):[]
  const select=(key:string,name:string,values:string[],optional=false)=>field(key,name,{options:opts(values),optional})
  const choose=(key:string,name:string,rows:Row[],optional=false)=>field(key,name,{options:options(rows),optional})
  const title=field('title','名称'),content=field('content','说明',{type:'long'}),note=field('note','办理说明',{type:'long'})
  const due=field('due','截止日期',{type:'date'}),assignee=choose('assignee','负责人',members)
  const team=choose('team','主办团队（留空为个人办理）',assignableTeams(s,p,'projects'),true)
  const roster=[choose('lead','项目负责人',people),choose('reviewer','项目复核人',people,true),
    field('members','协办成员（可跨团队）',{type:'multiple',options:options(people),optional:true}),select('secret','保密级别',['普通','密件'])]
  const taskFields=[title,choose('stageId','所属阶段',stages),assignee,choose('reviewer','任务复核人',members,true),due,select('priority','优先级',['普通','紧急']),{...content,optional:true}]
  const fields:Record<string,Field[]>={
    建立项目:[choose('caseId','关联已受理案件',cases,true),title,select('type','阶段模板',Object.keys(projectTemplates)),field('client','客户／委托方'),field('scope','委托范围',{type:'long'}),team,...roster,field('start','开始日期',{type:'date'}),{...due,optional:true},field('budget','费用预算（元）')],
    编辑立项资料:[title,field('client','客户／委托方'),field('scope','委托范围',{type:'long'}),field('start','开始日期',{type:'date'}),{...due,optional:true},field('budget','费用预算（元）')],
    维护成员:roster,新增阶段:[title,assignee,due],编辑阶段:[title,assignee,due],分派任务:taskFields,调整任务:taskFields,
    等待补件:[{...note,name:'待补材料'}],退回任务:[{...note,name:'退回原因'}],取消任务:[{...note,name:'取消原因'}],
    登记工时:[choose('taskId','项目任务',project?projectRows(s,project.id,'projectWork').filter(r=>r.status!=='已取消' && [r.data.assignee,r.data.reviewer].includes(p.id)):[]),
      field('worked','工作日期',{type:'date'}),field('hours','工时（小时）'),content],
    新增材料:[title,select('category','材料类别',dictionaryOptions(s,'projectDocs.category')),choose('stageId','所属阶段',stages,true),select('required','结项前必须收齐',['是','否'])],
    上传版本:[select('edition','版本类型',['初稿','复核稿','定稿']),field('materials','版本文件',{type:'files'}),
      ...(project?.caseId && access(s,p).menus.has('files')?[select('file','同时存入案件电子卷宗',['否','是'])]:[]),{...note,name:'版本说明',optional:true}],
    登记交付:[field('recipient','接收人／单位'),field('delivered','交付日期',{type:'date'})],
    记录沟通:[title,field('contact','沟通对象'),content],登记风险:[title,content,assignee,due],关闭风险:[{...note,name:'处置结果'}],
    申请变更:[title,{...content,name:'变更原因及影响'},field('newScope','变更后委托范围',{type:'long'}),field('newDue','变更后截止日',{type:'date'}),field('newBudget','变更后预算（元）')],
    登记合同:[title,field('amount','合同应收（元）'),field('installment','合同期次'),{...due,name:'计划收款日'}],
    新增报销:[title,select('type','费用类别',dictionaryOptions(s,'expenses.type')),field('amount','报销金额（元）'),field('materials','费用票据',{type:'files'})],
    重提变更:[note],申请结项:[{...note,name:'结项说明及未结款项安排'}],项目归档:[field('location','归档位置／编号'),choose('handover','移交人',members),{...note,optional:true}],
  }
  function caseDefaults(id:string) {
    const c=get(s,id)
    if(c) form.setFieldsValue({title:c.title,client:partyLinks(c,'client').map(link=>link.id?'@client:'+link.id:link.name),scope:c.data.subject,team:c.team,lead:c.data.lawyer || p.id,
      members:list(c.data.assistants),secret:c.data.secret==='密案'?'密件':'普通'})
  }
  useEffect(()=>{
    const defaults:Record<string,unknown>={type:action==='新增报销'?dictionaryOptions(s,'expenses.type')[0]:'专项服务',start:day(),worked:day(),delivered:day(),assignee:project?.data.lead || p.id,
      lead:p.id,team:'',secret:'普通',priority:'普通',required:'是',category:dictionaryOptions(s,'projectDocs.category')[0],edition:'初稿',file:'否',budget:'0',handover:p.id,
      reviewer:action==='分派任务' && project?.data.reviewer!==project?.data.lead?project?.data.reviewer:undefined,stageId:stages[0]?.id,newDue:project?.data.due,newBudget:project?.data.budget,newScope:project?.data.scope}
    if(action==='编辑立项资料' && project) Object.assign(defaults,{...project.data,title:project.title,client:partyLinks(project,'client').map(link=>link.id?'@client:'+link.id:link.name)})
    if(action==='维护成员' && project) Object.assign(defaults,{...project.data,members:list(project.data.members)})
    if((action==='编辑阶段' || action==='调整任务') && target) Object.assign(defaults,target.data,{title:target.title})
    if(action==='登记工时' && target?.kind==='projectWork') defaults.taskId=target.id
    if(d.caseId) defaults.caseId=d.caseId
    form.setFieldsValue(defaults);if(d.caseId)caseDefaults(d.caseId)
  },[]) // Each action mounts a new form.
  const inputs=fields[action] || []
  async function finish(values:Record<string,unknown>){
    if(busy)return
    const data:Data=Object.fromEntries(inputs.map(f=>[f.key,Array.isArray(values[f.key])?join(values[f.key] as string[]):String(values[f.key] || '').trim()]))
    const id=target?.id || project?.id
    setBusy(true)
    try {
      if(await commit((store,user)=>{projectCommand(store,user,action,data,id)},action+'成功',{type:'project',action,id,values:data})){
        close();if(action==='建立项目')onCreated(data.caseId)
      }
    } finally {setBusy(false)}
  }
  const subject = ['编辑立项资料','维护成员'].includes(action) ? project : target
  const editedTitle = Form.useWatch('title',form)
  const groupKeys = [
    {title:'项目团队',keys:['team','lead','reviewer','members','secret']},
    {title:'计划与预算',keys:['start','due','budget']},
  ]
  const groups = ['建立项目','编辑立项资料'].includes(action) ? [
    {title:'立项信息',items:inputs.filter(f=>!groupKeys.some(g=>g.keys.includes(f.key)))},
    ...groupKeys.map(g=>({title:g.title,items:inputs.filter(f=>g.keys.includes(f.key))})),
  ].filter(g=>g.items.length) : [{title:action==='维护成员'?'项目团队':'办理信息',items:inputs}]
  return <RecordDrawer open title={action} onClose={busy?undefined:close} footer={<Space style={{display:'flex',justifyContent:'flex-end'}}>
    <Button onClick={close} disabled={busy}>取消</Button><Button type="primary" loading={busy} onClick={()=>form.submit()}>{action}</Button></Space>}>
    <Form layout="horizontal" colon={false} scrollToFirstError={{block:'center',focus:true}} form={form} onFinish={finish} onValuesChange={v=>{if(typeof v.caseId==='string')caseDefaults(v.caseId)}}>
      <RecordHeader title={editedTitle || target?.title || project?.title || '项目资料'}
        status={subject?.status || (inputs.some(f=>f.key==='title') ? '未保存' : undefined)} id={subject?.id}
        ownerLabel={project ? '立项人':'登记人'} owner={project ? label(s,project.owner) : p.title}/>
      <RecordSections sections={groups.map(g=>({title:g.title,content:<div className="record-form-grid">{g.items.map(f=><Form.Item key={f.key} name={f.key} label={f.name} className={f.type==='long' || f.type==='files' || f.type==='multiple'?'field-wide':''}
        rules={[{required:!f.optional,message:'请填写'+f.name}]}>{f.type==='files'?<UploadField/>:
          f.key==='client'?<Select mode="tags" showSearch optionFilterProp="label" tokenSeparators={['、','，']} options={optionsFor(s,p,{key:'client',label:'客户',type:'party'})}/>:
          f.options?<Select allowClear={f.optional} mode={f.type==='multiple'?'multiple':undefined} showSearch optionFilterProp="label" options={f.options}/>:
          f.type==='date'?<DateField/>:
          f.type==='long'?<Input.TextArea rows={3} maxLength={8000}/>:<Input maxLength={500}/>}</Form.Item>)}</div>}))}/>
    </Form>
  </RecordDrawer>
}
