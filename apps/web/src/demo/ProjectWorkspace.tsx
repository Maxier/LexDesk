import { RecordDrawer, RecordSections, recordTabClassNames, type RecordSection } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import { useEffect, useRef, useState } from 'react'
import { PlusOutlined, SearchOutlined } from '@ant-design/icons'
import { App, Alert, Button, Card, Descriptions, Empty, Input, Select, Space, Table, Tabs, Tag, Timeline, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import { useDemo } from './context'
import { list, type Row } from './catalog'
import { access, allowed, canSee, get, label, mayRemove, of } from './model'
import { day, money } from '../domain/format'
import { closeIssues, pendingApproval, projectCommand, projectManager, projectMembers, projectMoney, projectRows, projectSummary, projectTemplates, waitingApproval } from '../domain/projects'
import { Attachment, displayFile } from './fields'
import { exportLedger } from './ledgerQuery'
import { ProjectForm, type ProjectDialog } from './ProjectForms'
import { ProjectTaskViews } from './ProjectTaskViews'
import './projects.css'

const statusTag=(status:string)=><Tag color={['进行中','处理中','待复核','审批中'].includes(status)?'processing':['已完成','已收集','已交付','已归档','已通过','已生效'].includes(status)?'success':['待客户补件','待处理','待立项'].includes(status)?'warning':'default'}>{status}</Tag>
const opts=(items:string[])=>items.map(value=>({value,label:value}))
const actionsWithFields=['建立项目','编辑立项资料','维护成员','新增阶段','编辑阶段','分派任务','调整任务','等待补件','取消任务','退回任务','登记工时','新增材料','上传版本','登记交付','记录沟通','登记风险','关闭风险','申请变更','重提变更','登记合同','新增报销','申请结项','项目归档']
const currency=(n:number)=>'¥'+money(n/100)
function GridTable({rows,columns}:{rows:Row[];columns:TableColumnsType<Row>}) {
  return <Table<Row> size="middle" rowKey="id" dataSource={rows} columns={columns} scroll={{x:'max-content'}} pagination={rows.length>10?{pageSize:10,showSizeChanger:false}:false}
    locale={{emptyText:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无记录"/>}}/>
}
export default function ProjectWorkspace(){
  const {s,p,page,go,query,open,commit,live,act}=useDemo(),{modal,message}=App.useApp()
  const [dialog,setDialog]=useState<ProjectDialog>(),[detail,setDetail]=useState<string>(),[tab,setTab]=useState('概览')
  const formTrigger=useRef<(() => void) | undefined>(undefined)
  const [word,setWord]=useState(''),[range,setRange]=useState('全部项目'),[type,setType]=useState<string>(),[status,setStatus]=useState<string>()
  const [groupBy,setGroupBy]=useState('主办团队'),[statFilter,setStatFilter]=useState(''),[taskFilter,setTaskFilter]=useState('待处理')
  const id=query.get('id') || '',caseId=query.get('caseId') || '', menus=access(s,p).menus
  const projects=of(s,'projects').filter(r=>canSee(s,p,r)), project=projects.find(r=>r.id===id)
  const canEdit=allowed(s,p,'projects','编辑'), taskEdit=canEdit || allowed(s,p,'projectTasks','编辑')
  useEffect(()=>{setTab('概览');setDetail(undefined);if(caseId && canEdit) setDialog({action:'建立项目',caseId})},[id,caseId])
  const fullFinance=menus.has('contracts') && menus.has('receipts') && menus.has('expenses')
  const finance=(r:Row)=>projectMoney({...s,rows:s.rows.filter(x=>!['contracts','expenses','receipts'].includes(x.kind) || (menus.has(x.kind) && canSee(s,p,x)))},r)
  const rows=(kind:string)=>project?projectRows(s,project.id,kind):[]
  const manager=!!project && canEdit && projectManager(project,p),member=!!project && canEdit && projectMembers(project).includes(p.id),active=project?.status==='进行中'
  const openProject=(id:string)=>go(page,{id})
  const closeForm=()=>{
    setDialog(undefined)
    if(caseId)go(page)
    if(formTrigger.current)requestAnimationFrame(formTrigger.current)
    formTrigger.current=undefined
  }
  function run(action:string,target?:Row,context=project,restoreFocus?:()=>void){
    if(actionsWithFields.includes(action)){formTrigger.current=restoreFocus;setDialog({action,target,project:context});return}
    const recordId=target?.id || context?.id
    modal.confirm({title:action+'？',content:(target?.title || context?.title || '')+(action==='删除' && target?.kind==='projects'?'（含项目内的阶段、任务、材料、工时和沟通记录）':''),okText:action==='删除'?'确认删除':'确认',okButtonProps:{danger:action==='删除'},cancelText:'取消',afterClose:restoreFocus,onOk:async()=>{
      const ok=await commit((store,user)=>{projectCommand(store,user,action,{},recordId)},action+'成功',{type:'project',action,id:recordId})
      if(!ok)throw Error('操作未完成')
    }})
  }
  const button=(name:string,target?:Row,context=project)=><Button type="link" size="small" key={name} danger={name==='删除'} onClick={()=>run(name,target,context)}>{name}</Button>
  const deleteAction=(r:Row,pr=project)=>pr && canEdit && (projectManager(pr,p) ||
    (projectMembers(pr).includes(p.id) && r.owner===p.id && ['projectDocs','projectTimes','projectNotes'].includes(r.kind))) && button('删除',r,pr)
  const add=(action:string)=><Button icon={<PlusOutlined/>} onClick={()=>run(action)}>{action}</Button>
  const nameCol:TableColumnsType<Row>[number]={title:'名称',key:'title',render:(_,r)=><Button type="link" size="small" onClick={()=>setDetail(r.id)}>{r.title}</Button>}
  const field=(title:string,key:string,person=false):TableColumnsType<Row>[number]=>({title,key,render:(_,r)=>r.data[key]?(person?label(s,r.data[key]):r.data[key]):'—'})
  const stateCol:TableColumnsType<Row>[number]={title:'状态',key:'status',render:(_,r)=>statusTag(r.status)}
  function taskActions(r:Row):string[]{
    const pr=get(s,r.data.projectId);if(!pr || !taskEdit || !projectMembers(pr).includes(p.id))return []
    const remove=canEdit && projectManager(pr,p)?['删除']:[]
    if(pr.status!=='进行中' || (waitingApproval(s,pr) && pendingApproval(s,pr)?.data.type==='项目结项'))return remove
    const names:string[]=[]
    if(r.data.assignee===p.id && get(s,r.data.stageId)?.status==='进行中'){
      if(['待办理','待客户补件'].includes(r.status))names.push('开始任务')
      if(['待办理','办理中','待客户补件'].includes(r.status))names.push('提交任务')
      if(r.status==='办理中')names.push('等待补件')
    }
    if(r.data.reviewer===p.id && r.status==='待复核')names.push('通过复核','退回任务')
    if([r.data.assignee,r.data.reviewer].includes(p.id) && r.status!=='已取消')names.push('登记工时')
    if(canEdit && projectManager(pr,p) && !['已完成','已取消','待复核'].includes(r.status))names.push('调整任务','取消任务')
    return [...names,...remove]
  }
  const taskCols:TableColumnsType<Row>=[nameCol,field('所属阶段','stageId',true),field('办理人','assignee',true),field('复核人','reviewer',true),field('截止日期','due'),field('优先级','priority'),stateCol,{title:'操作',render:(_,r)=><Space size={1} wrap>{taskActions(r).map(n=>button(n,r,get(s,r.data.projectId)))}</Space>}]
  function taskViews(tasks:Row[],personal=false){
    const filtered=personal && taskFilter!=='全部'?tasks.filter(r=>['已完成','已取消'].includes(r.status)===(taskFilter==='已结束')):tasks
    const columns:TableColumnsType<Row>=personal?[{title:'所属项目',render:(_,r)=><Button type="link" onClick={()=>openProject(r.data.projectId)}>{label(s,r.data.projectId)}</Button>},...taskCols]:taskCols
    return <ProjectTaskViews tasks={tasks} actions={taskActions} run={(name,r,restoreFocus)=>run(name,r,get(s,r.data.projectId),restoreFocus)}
      open={setDetail} label={id=>label(s,id)} showProject={personal} list={<GridTable rows={filtered} columns={columns}/>}
      filter={personal && <Select aria-label="任务状态筛选" value={taskFilter} options={opts(['待处理','已结束','全部'])} onChange={setTaskFilter}/>}/>
  }
  function approvalState(r:Row){
    const approval=pendingApproval(s,r)
    if(!approval)return '—'
    return <Button type="link" size="small" onClick={()=>open(approval)}>{approval.data.type} · {approval.status}</Button>
  }
  const projectCols:TableColumnsType<Row>=[
    {title:'项目名称',render:(_,r)=><button className="project-link" onClick={()=>openProject(r.id)}>{r.title}<small>{r.id}</small></button>},
    field('客户','client'),field('项目类型','type'),field('负责人','lead',true),{title:'主办团队',render:(_,r)=>label(s,r.team)},field('计划截止','due'),stateCol,{title:'操作',render:(_,r)=>deleteAction(r,r) || '—'}]
  const visible=projects.filter(r=>(!type || type===r.data.type) && (!status || status===r.status) &&
    (range==='全部项目' || (range==='我参与的'?projectMembers(r).includes(p.id):list(p.data.teams).includes(r.team))) &&
    [r.title,r.id,r.data.client,label(s,r.data.lead)].join(' ').toLowerCase().includes(word.toLowerCase()))
  const selected=detail?get(s,detail):undefined
  function detailDrawer(r:Row){
    const names:Record<string,string>={scope:'委托范围',priority:'优先级',content:'说明',stageId:'所属阶段',assignee:'办理人',reviewer:'复核人',due:'期限',completed:'完成日',category:'类别',required:'必需',edition:'版本类型',note:'说明',recipient:'接收方',delivered:'交付日',contact:'沟通对象',resolution:'处置结果',originalScope:'原委托范围',originalDue:'原截止日',originalBudget:'原预算',newScope:'新委托范围',newDue:'新截止日',newBudget:'新预算',worked:'工作日期',hours:'工时',location:'归档位置',handover:'移交人'}
    const items = Object.entries(names).filter(([k])=>r.data[k])
    const sections: RecordSection[] = [{title:'基本资料',content:<dl className="drawer-fields">
      <div><dt>所属项目</dt><dd>{label(s,r.data.projectId)}</dd></div>
      {items.map(([k,name])=><div key={k} className={['content','scope','note','resolution','newScope','originalScope'].includes(k)?'field-wide':undefined}>
        <dt>{name}</dt><dd>{['assignee','reviewer','stageId','handover'].includes(k)?label(s,r.data[k]):r.data[k]}</dd></div>)}
      {r.data.approvalId && <div><dt>关联审批</dt><dd>{approvalState(r)}</dd></div>}
    </dl>}]
    if (r.kind==='projectDocs') sections.push({title:'文件版本',content:
      projectRows(s,r.data.projectId,'projectVersions').filter(v=>v.data.docId===r.id).sort((a,b)=>+b.data.version-+a.data.version).map(v=><div className="project-version" key={v.id}>
        <strong>V{v.data.version}　{v.data.edition}</strong><span>{label(s,v.owner)} · {v.date}　{v.data.note}</span>
        <Space wrap>{list(v.data.materials).map(file=><Attachment id={file} title={displayFile(file)} key={file}/>)}{get(s,v.data.fileId) && <Button type="link" onClick={()=>open(get(s,v.data.fileId)!)}>查看卷宗材料</Button>}</Space></div>)})
    sections.push({title:'办理记录',content:r.history.length ? <Timeline items={[...r.history].reverse().map(h=>({title:h.action,content:h.by+' · '+h.at+(h.note?'　'+h.note:'')}))}/> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无办理记录"/>})
    return <RecordDrawer title="项目记录详情" open onClose={()=>setDetail(undefined)}>
      <RecordHeader title={r.title} status={r.status} id={r.id} owner={label(s,r.owner)} date={r.date}/>
      <RecordSections sections={sections}/>
    </RecordDrawer>
  }
  function exportButton(){
    return live && allowed(s,p,page,'导出') && <Button onClick={()=>void exportLedger(page,{word,type:type || '',status:status || '',scope:range,group:groupBy}).catch(e=>message.error(e.message))}>导出</Button>
  }
  function stats(){
    const statsRows=projectSummary(s,p,groupBy)
    return <Card title="项目统计" extra={<Space>{exportButton()}<Select value={groupBy} options={opts(['主办团队','客户','项目类型'])} onChange={v=>{setGroupBy(v);setStatFilter('')}}/></Space>}>
      <Table rowKey="key" dataSource={statsRows} pagination={false} scroll={{x:'max-content'}} columns={[
        {title:groupBy,dataIndex:'key',render:k=><Button type="link" onClick={()=>setStatFilter(k)}>{k}</Button>},{title:'项目数',dataIndex:'count'},{title:'已结项',dataIndex:'closed'},
        {title:'平均结项周期（天）',render:(_,r)=>r.closed?(r.days/r.closed).toFixed(1):'—'},{title:'累计工时',render:(_,r)=>r.hours.toFixed(2)},
        ...(fullFinance?[{title:'可见已收律师费',render:(_:unknown,r:{received:number})=>currency(r.received)}]:[])]}/>
      {statFilter && <><h3>{statFilter}</h3><GridTable rows={projects.filter(r=>(groupBy==='项目类型'?r.data.type:groupBy==='客户'?r.data.client:label(s,r.team))===statFilter)} columns={projectCols}/></>}
    </Card>
  }
  function projectDetail(pr:Row){
    const stages=rows('projectStages').sort((a,b)=>+a.data.sequence-+b.data.sequence), tasks=rows('projectWork'), docs=rows('projectDocs'), notes=rows('projectNotes'), times=rows('projectTimes'), f=finance(pr)
    const current=stages.find(r=>r.status==='进行中')
    const req=pendingApproval(s,pr), pending=waitingApproval(s,pr)
    const issues=closeIssues(s,pr)
    const work=(controls:React.ReactNode,content:React.ReactNode)=><>{controls && <div className="project-actions">{controls}</div>}{content}</>
    const links=(links:Row[])=>links.length?links.map(r=><Button type="link" key={r.id} onClick={()=>open(r)}>{r.title}</Button>):'—'
    const financeLinks=(records:Row[])=>records.length ? records.map(r=><Space key={r.id} size={0}>
      <Button type="link" onClick={()=>open(r)}>{r.title}</Button>
      {mayRemove(s,p,r) && <Button type="link" danger size="small" onClick={()=>act(r,'删除')}>删除</Button>}
    </Space>) : '—'
    const metrics=[['当前阶段',current?.title || pr.status],['任务完成',tasks.filter(r=>r.status==='已完成').length+' / '+tasks.filter(r=>r.status!=='已取消').length],['已登记工时',times.reduce((n,r)=>n+Number(r.data.hours),0).toFixed(2)+' h'],['计划截止',pr.data.due || '待定']]
    const tabs=[
      {label:'概览',key:'概览',children:<><Descriptions bordered size="small" column={{xs:1,sm:2}} items={[
        {key:'client',label:'客户',children:pr.data.client},{key:'type',label:'项目类型',children:pr.data.type},{key:'team',label:'主办团队',children:label(s,pr.team)},
        {key:'lead',label:'负责人',children:label(s,pr.data.lead)},{key:'reviewer',label:'项目复核人',children:label(s,pr.data.reviewer)},{key:'members',label:'协办成员',children:list(pr.data.members).map(id=>label(s,id)).join('、') || '—'},
        {key:'start',label:'开始日期',children:pr.data.start},{key:'secret',label:'保密级别',children:pr.data.secret},{key:'case',label:'关联案件',children:pr.caseId?(get(s,pr.caseId)?links([get(s,pr.caseId)!]):'关联案件受限'):'独立项目'},
        {key:'scope',label:'委托范围',children:pr.data.scope,span:'filled'}]}/>
        <h3>审批记录</h3><GridTable rows={rows('office')} columns={[{title:'事项',render:(_,r)=><Button type="link" onClick={()=>open(r)}>{r.title}</Button>},field('审批类型','type'),{title:'发起日',dataIndex:'date'},stateCol]}/></>},
      {label:'阶段与任务',key:'阶段与任务',children:<>{work(manager && active && add('新增阶段'),<GridTable rows={stages} columns={[nameCol,field('负责人','assignee',true),field('里程碑日期','due'),stateCol,{title:'操作',render:(_,r)=><Space>{manager && active && r.status!=='已完成' && button('编辑阶段',r)}{active && member && (manager || r.data.assignee===p.id) && r.status==='进行中' && button('完成阶段',r)}{deleteAction(r)}</Space>}]}/>)}
        <h3>项目任务</h3>{work(manager && active && add('分派任务'),taskViews(tasks))}</>},
      {label:'材料与交付',key:'材料与交付',children:work(member && active && add('新增材料'),<GridTable rows={docs} columns={[nameCol,field('类别','category'),field('必需','required'),field('当前版本','version'),stateCol,
        {title:'签发审批',render:(_,r)=>approvalState(r)},field('接收人','recipient'),field('交付日','delivered'),{title:'操作',render:(_,r)=><Space>{member && active && !waitingApproval(s,r) && r.status!=='已交付' && button('上传版本',r)}
          {manager && active && r.data.category==='交付成果' && get(s,r.data.currentVersion)?.data.edition==='定稿' && r.status!=='已交付' && (!waitingApproval(s,r)?button('申请签发',r):pendingApproval(s,r)?.status==='已通过' && button('登记交付',r))}{deleteAction(r)}</Space>}]}/>)},
      {label:'沟通与风险',key:'沟通与风险',children:work(member && active && <Space wrap>{add('记录沟通')}{add('登记风险')}{manager && add('申请变更')}</Space>,<GridTable rows={notes} columns={[nameCol,field('类别','category'),field('说明','content'),field('责任人','assignee',true),field('期限','due'),stateCol,{title:'关联审批',render:(_,r)=>approvalState(r)},
        {title:'操作',render:(_,r)=><Space>{active && member && r.status==='待处理' && (manager || r.data.assignee===p.id) && button('关闭风险',r)}{active && manager && r.status==='待确认' && (pendingApproval(s,r)?.status==='已通过'?button('执行变更',r):!waitingApproval(s,r) && <>{button('重提变更',r)}{button('取消变更',r)}</>)}{deleteAction(r)}</Space>}]}/>)},
      {label:'工时与收支',key:'工时与收支',children:<>{work(member && active && add('登记工时'),<GridTable rows={times} columns={[field('任务','taskId',true),{title:'登记人',render:(_,r)=>label(s,r.owner)},field('日期','worked'),field('小时','hours'),field('工作内容','content'),{title:'操作',render:(_,r)=>deleteAction(r)}]}/>)}
        <h3>项目收支</h3><Descriptions bordered size="small" items={[{key:'budget',label:'费用预算',children:'¥'+money(pr.data.budget)},
          ...(fullFinance ? Object.entries({合同应收:f.due,已收律师费:f.received,未收律师费:f.outstanding,已付报销:f.paid,剩余费用预算:Math.round(Number(pr.data.budget)*100)-f.paid}).map(([k,v])=>({key:k,label:k,children:currency(v)})):[])]}/>
        {fullFinance && <Typography.Text type="secondary">金额按当前账号可查看的合同、核销记录和报销单汇总。</Typography.Text>}
        <div className="project-actions">{manager && active && allowed(s,p,'contracts','编辑') && add('登记合同')}{manager && active && allowed(s,p,'expenses','编辑') && add('新增报销')}</div>
        {menus.has('contracts') && <p>合同期次　{financeLinks(f.contracts)}</p>}{menus.has('receipts') && <p>到账核销　{links([...new Map(f.receipts.map(x=>[x.r.id,x.r])).values()])}</p>}
        {menus.has('expenses') && <p>费用报销　{financeLinks(f.expenses)}</p>}</>},
      {label:'结项归档',key:'结项归档',children:<>{active && <Alert showIcon type={issues.length?'warning':'success'} title={issues.length?'结项前待处理':'阶段、任务、风险和交付检查已通过'} description={issues.join('，')}/>}
        <Descriptions column={1} items={[{key:'closure',label:'结项说明',children:pr.data.closureNote || '—'},{key:'end',label:'结项日期',children:pr.data.closed || '—'},
          {key:'archive',label:'项目档案',children:get(s,pr.data.archiveId)?.data.location || '—'},{key:'case',label:'案件归档验收',children:links(pr.caseId?of(s,'archives').filter(r=>r.caseId===pr.caseId && canSee(s,p,r)):[])}]}/>
        {pr.status==='已归档' && <><h3>归档版本目录</h3><GridTable rows={rows('projectVersions')} columns={[{title:'材料版本',dataIndex:'title'},field('版次','edition'),{title:'文件',render:(_,r)=>list(r.data.materials).map(id=><Attachment key={id} id={id} title={displayFile(id)}/>)}]}/></>}
        <Space>{manager && active && !issues.length && (!pending?button('申请结项',pr):req?.data.type==='项目结项' && req.status==='已通过' && button('确认结项',pr))}
          {manager && pr.status==='已结项' && button('项目归档',pr)}{pr.caseId && menus.has('archives') && <Button onClick={()=>go('archives')}>案件归档验收</Button>}</Space></>},
    ]
    const controls = (<Space wrap>{manager && pr.status==='待立项' && !pending && button('编辑立项资料',pr)}{manager && pr.status!=='已归档' && <Button onClick={()=>run('维护成员',pr)}>维护成员</Button>}
      {manager && pr.status==='待立项' && (!pending?(live && !s.flowRoutes?.some(r=>r.business==='项目审批' && (!r.team || r.team===pr.team)) ? <span>待立项草稿 · 本团队发布项目审批流程后可提交</span> : <Button type="primary" onClick={()=>run('提交立项',pr)}>提交立项</Button>):req?.status==='已通过' && <Button type="primary" onClick={()=>run('确认立项',pr)}>确认立项</Button>)}
      {req && approvalState(pr)}</Space>)
    const availableTabs = menus.has('projects') ? tabs : tabs.filter(t=>t.key==='概览' || (t.key==='阶段与任务' && menus.has('projectTasks')) || (t.key==='工时与收支' && menus.has('projectStats')))
    return <RecordDrawer title="项目详情" open onClose={()=>go(page)} footer={(manager && pr.status!=='已归档' || req) ? controls : undefined}>
      <RecordHeader title={pr.title} status={pr.status} id={pr.id} owner={label(s,pr.data.lead)} ownerLabel="负责人" date={pr.date}/>
      <Tabs activeKey={tab} onChange={setTab} classNames={recordTabClassNames} items={availableTabs.map(item=>({...item,children:<>
        {item.key==='概览' && <div className="project-metrics">{metrics.map(([k,v])=><div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>}
        <section className="drawer-section project-detail-section">{item.children}</section></>}))}/>
    </RecordDrawer>
  }
  return <div className="project-workspace">{id && !project ? <Empty description="项目不可用"><Button onClick={()=>go(page)}>返回列表</Button></Empty> :

    page==='projectStats'?stats():page==='projectTasks'?<Card>
      {taskViews(of(s,'projectWork').filter(r=>projects.some(x=>x.id===r.data.projectId) && [r.data.assignee,r.data.reviewer].includes(p.id)),true)}</Card>:
    <Card title={'项目台账 · '+visible.length} extra={<Space>{exportButton()}{canEdit && <Button icon={<PlusOutlined/>} type="primary" onClick={()=>run('建立项目')}>建立项目</Button>}</Space>}>
      <Space wrap className="project-filters"><Input allowClear prefix={<SearchOutlined/>} placeholder="项目名称、编号、客户或负责人" value={word} onChange={e=>setWord(e.target.value)}/>
        <Select value={range} options={opts(['全部项目','我参与的','我的团队'])} onChange={setRange}/>
        <Select allowClear placeholder="项目类型" value={type} options={opts(Object.keys(projectTemplates))} onChange={setType}/>
        <Select allowClear placeholder="项目状态" value={status} options={opts(['待立项','进行中','已结项','已归档'])} onChange={setStatus}/></Space>
      <GridTable rows={visible} columns={projectCols}/></Card>}
    {id && project && projectDetail(project)}
    {dialog && <ProjectForm key={dialog.action+(dialog.target?.id || '')} dialog={dialog} close={closeForm} onCreated={()=>go('projects')}/>}
    {selected && detailDrawer(selected)}</div>
}
