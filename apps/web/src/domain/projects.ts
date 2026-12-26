import { join, list, type Data, type Row, type Store } from './catalog'
import { access, assignableTeams, allocations, allowed, canSee, check, clientData, partyLinks, get, has, history, insert, markDeleted, of, save, signal, submit } from './model'
import { cents, day } from './format'
import { dictionaryOptions } from './dictionaries'

export const projectKinds = ['projects','projectStages','projectWork','projectDocs','projectVersions','projectNotes','projectTimes','projectArchives']
export const projectTemplates: Record<string,string[]> = {
  '尽职调查':['启动与资料清单','尽调核查','报告复核与交付'],
  '争议解决':['案情梳理','证据准备','争议处理','结果交付'],
  '常年顾问':['需求确认','日常服务','服务总结'],
  '专项服务':['项目启动','业务办理','成果交付'],
}
export const projectRows = (s:Store,id:string,kind:string) => of(s,kind).filter(r => r.data.projectId === id)
export const projectMembers = (r:Row) => list(join([r.owner,r.data.lead,r.data.reviewer,...list(r.data.members)]))
export const projectManager = (r:Row,p:Row) => r.owner === p.id || r.data.lead === p.id
export const pendingApproval = (s:Store,r:Row) => get(s,r.data.approvalId)
export const waitingApproval = (s:Store,r:Row) => ['审批中','流转中','已通过'].includes(pendingApproval(s,r)?.status || '') && !r.data.appliedApproval
const finished = (r:Row) => ['已完成','已取消'].includes(r.status)
const dateValue = (value:string,name:string) => {
  check(/^\d{4}-\d{2}-\d{2}$/.test(value || '') && !isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10) === value,name+'无效')
  return value
}
function required(value:string,name:string) { check(!!value?.trim(),'请填写'+name); return value.trim() }
function amount(value:string) { check(/^\d{1,12}(\.\d{1,2})?$/.test(value || ''),'金额须为非负数，最多两位小数'); return value }
function person(s:Store,id:string) { const r=get(s,id); check(r?.kind==='people' && r.status==='启用','请选择启用的人员'); return id }
function choice(v:string,options:string[]) { check(options.includes(v),'选项无效'); return v }

export function projectMoney(s:Store,project:Row) {
  const linked = (r:Row) => r.data.projectId === project.id || (!!project.caseId && r.caseId === project.caseId)
  const contracts = of(s,'contracts').filter(linked), expenses = of(s,'expenses').filter(linked)
  const ids = new Set(contracts.map(r=>r.id))
  const receipts = of(s,'receipts').flatMap(r => allocations(r).filter(a=>ids.has(a.contract)).map(a=>({r,a})))
  const due = contracts.filter(r=>r.data.feeType!=='风险代理' || r.data.trigger).reduce((n,r)=>n+cents(r.data.amount),0)
  const received = receipts.reduce((n,{a})=>n+cents(a.fee),0)
  const paid = expenses.filter(r=>r.status==='已付款').reduce((n,r)=>n+cents(r.data.amount),0)
  return { contracts,receipts,expenses,due,received,outstanding:due-received,paid }
}
export function projectSummary(s:Store, p:Row, by:string) {
  const menus=access(s,p).menus
  const financial=menus.has('contracts') && menus.has('receipts') && menus.has('expenses')
  const source={...s,rows:s.rows.filter(r=>!['contracts','receipts','expenses'].includes(r.kind) || (menus.has(r.kind) && canSee(s,p,r)))}
  const totals=new Map<string,{key:string;count:number;closed:number;hours:number;days:number;received:number}>()
  for(const project of of(s,'projects').filter(r=>canSee(s,p,r))) {
    const key=by==='项目类型'?project.data.type:by==='客户'?project.data.client:get(s,project.team)?.title || project.team
    const row=totals.get(key) || {key,count:0,closed:0,hours:0,days:0,received:0}
    row.count++
    if(project.data.closed){row.closed++;row.days+=Math.max(0,(Date.parse(project.data.closed)-Date.parse(project.data.start))/86400000)}
    row.hours+=projectRows(s,project.id,'projectTimes').reduce((n,r)=>n+Number(r.data.hours),0)
    if(financial)row.received+=projectMoney(source,project).received
    totals.set(key,row)
  }
  return [...totals.values()]
}

export function closeIssues(s:Store,project:Row) {
  const rows=(kind:string)=>projectRows(s,project.id,kind)
  const checks: [boolean,string][] = [
    [rows('projectStages').some(r=>r.status!=='已完成'),'仍有未完成的阶段'],
    [rows('projectWork').some(r=>!finished(r)),'仍有未完成的任务'],
    [rows('projectDocs').some(r=>r.data.required==='是' && !r.data.currentVersion),'仍有必需材料未收齐'],
    [rows('projectDocs').some(r=>r.data.category==='交付成果' && r.status!=='已交付'),'仍有成果未交付'],
    [rows('projectNotes').some(r=>r.data.category==='风险' && r.status!=='已关闭'),'仍有未关闭风险'],
    [rows('projectNotes').some(r=>r.data.category==='范围变更' && r.status!=='已生效' && r.status!=='已取消'),'仍有未处理的范围变更'],
  ]
  return checks.filter(([blocked])=>blocked).map(([,msg])=>msg)
}

export function projectCommand(s:Store,p:Row,action:string,v:Data,id?:string) {
  const canManagePage = allowed(s,p,'projects','编辑')
  const taskActions = ['开始任务','等待补件','提交任务','通过复核','退回任务','登记工时']
  check(canManagePage || (taskActions.includes(action) && allowed(s,p,'projectTasks','编辑')),'缺少项目编辑权限')
  check(Object.values(v).every(x=>typeof x==='string' && x.length<=16000),'字段内容过长或格式无效')
  const me = (project:Row) => projectMembers(project).includes(p.id)
  if(action==='建立项目') {
    const c=v.caseId ? get(s,v.caseId) : undefined
    if(v.caseId) {
      check(c?.kind==='intake' && !!c.data.caseNo && c.status==='办理中' && access(s,p).menus.has('cases') && canSee(s,p,c),'请选择有权办理的已立案案件')
      check(!of(s,'projects').some(r=>r.caseId===c!.id),'此案件已建立项目')
    }
    const team=v.team ?? c?.team ?? ''
    check(!team || assignableTeams(s,p,'projects').some(t=>t.id===team),'请选授权团队')
    const type=choice(v.type,Object.keys(projectTemplates)), start=dateValue(v.start,'开始日期'),due=v.due ? dateValue(v.due,'计划截止日') : ''
    check(!due || start<=due,'截止日不能早于开始日')
    const project=insert(s,'projects',required(v.title,'项目名称'),'待立项',p,{
      type,...clientData(s,p,required(v.client,'客户'),c),scope:required(v.scope,'委托范围'), lead:person(s,v.lead),
      reviewer:v.reviewer ? person(s,v.reviewer) : '',members:join(list(v.members).map(id=>person(s,id))),
      secret:c?.data.secret==='密案'?'密件':choice(v.secret || '普通',['普通','密件']),start,due,budget:amount(v.budget || '0')
    },c?.id,team)
    projectTemplates[type].forEach((title,i)=>insert(s,'projectStages',title,'待开始',p,{
      projectId:project.id,sequence:String(i+1),assignee:project.data.lead,due
    },project.caseId,team))
    return project
  }
  const target=get(s,id || '')
  if(!target || target.status==='已删除' || !projectKinds.includes(target.kind)) throw Error('项目记录不存在')
  const project=target.kind==='projects'?target:get(s,target.data.projectId)
  if(!project || project.kind!=='projects' || !canSee(s,p,project)) throw Error('无权访问此项目')
  const manager=projectManager(project,p), participant=me(project)
  check(participant,'仅项目成员可办理')
  const rows=(kind:string)=>projectRows(s,project.id,kind)
  const child=(kind:string,title:string,status:string,data:Data) => insert(s,kind,title,status,p,{...data,projectId:project.id},project.caseId,project.team)
  const need=(kind:string)=>check(target.kind===kind,'记录类型不符')
  const manage=()=>check(manager,'请由项目负责人或立项人办理')
  if (action==='删除') {
    check(canManagePage && (manager || (target.owner===p.id && ['projectDocs','projectTimes','projectNotes'].includes(target.kind))),'没有删除此项目记录的权限')
    const children=s.rows.filter(r=>r.status!=='已删除' && r.data.projectId===project.id)
    if (target.kind==='projects') {
      check(!children.some(r=>['contracts','expenses'].includes(r.kind)),'请先处理项目关联的合同和报销')
      check(!children.some(r=>r.kind==='office' && ['审批中','流转中'].includes(r.status)),'请先完成或撤回项目审批')
      for (const child of children.filter(r=>projectKinds.includes(r.kind))) markDeleted(child,p)
    } else {
      check(['projectStages','projectWork','projectDocs','projectNotes','projectTimes'].includes(target.kind),'该记录不可单独删除')
      check(!children.some(r=>r.data.stageId===target.id || r.data.taskId===target.id),'此记录仍有关联任务、工时或材料，请先处理')
      check(!waitingApproval(s,target),'请先处理关联审批')
      if (target.kind==='projectDocs') {
        const versions=rows('projectVersions').filter(r=>r.data.docId===target.id)
        check(!children.some(r=>r.kind==='office' && versions.some(v=>v.id===r.data.reviewVersion)),'审批记录正在引用此材料版本')
        for (const version of versions) markDeleted(version,p)
      }
      if (target.kind==='projectStages' && target.status==='进行中') {
        const next=rows('projectStages').filter(r=>r.status==='待开始').sort((a,b)=>+a.data.sequence-+b.data.sequence)[0]
        if(next) next.status='进行中'
      }
    }
    markDeleted(target,p)
    return project
  }
  function member(value:string) {check(projectMembers(project!).includes(person(s,value)),'请先将该人员加入项目'); return value}
  function linked(kind:string,ref:string) {const r=get(s,ref); if(!r || r.status==='已删除' || r.kind!==kind || r.data.projectId!==project!.id) throw Error('记录不属于此项目');return r}
  const notify=(r:Row,ids:string[])=>signal(s,r,p,r.title+' · '+r.status,ids.filter(id=>id && id!==p.id))
  function approval(subject:Row,name:string,content:string) {
    check(!waitingApproval(s,subject),'此事项已有待处理审批')
    const prior=pendingApproval(s,subject)
    const previous=prior?.data.type===name && prior.owner===p.id && ['待补正','草稿','已撤回'].includes(prior.status) ? prior : undefined
    const request=previous || insert(s,'office',project!.title+' · '+name,'草稿',p,{
      type:name,day:day(),content,projectId:project!.id,targetId:subject.id,
      reviewVersion: name==='项目成果签发' ? subject.data.currentVersion : '',
    },project!.caseId,project!.team)
    request.data.amount=name==='项目范围变更' ? subject.data.newBudget : project!.data.budget
    request.data.content=content
    request.data.reviewVersion=name==='项目成果签发'?subject.data.currentVersion:''
    subject.data.approvalId=request.id
    delete subject.data.appliedApproval
    submit(s,p,request)
  }
  function accepted() {
    if(!target) throw Error('审批事项不存在')
    const req=pendingApproval(s,target)
    check(req?.kind==='office' && req.data.targetId===target.id && req.data.projectId===project!.id &&
      req.status==='已通过' && !target.data.appliedApproval,'请先取得该事项的审批通过记录')
    target.data.appliedApproval=req!.id
  }
  check(project.status!=='已归档','归档项目已冻结')
  if (project.status==='进行中' && pendingApproval(s,project)?.data.type==='项目结项' && waitingApproval(s,project))
    check(action==='确认结项','结项审批期间项目已锁定，请先完成审批或撤回申请')
  if(action==='编辑立项资料') {
    need('projects');manage();check(project.status==='待立项' && !waitingApproval(s,project),'立项审批期间不可改写资料')
    project.title=required(v.title,'项目名称');const start=dateValue(v.start,'开始日期'),due=v.due ? dateValue(v.due,'计划截止日') : ''
    check(!due || start<=due,'截止日不能早于开始日');Object.assign(project.data,{...clientData(s,p,required(v.client,'客户'),project),scope:required(v.scope,'委托范围'),start,due,budget:amount(v.budget)})
    for(const stage of rows('projectStages'))stage.data.due=due
  } else if(action==='维护成员') {
    need('projects');manage()
    const lead=person(s,v.lead), reviewer=v.reviewer?person(s,v.reviewer):'', members=join(list(v.members).map(id=>person(s,id)))
    const ids=new Set([project.owner,lead,reviewer,...list(members)])
    for(const r of [...rows('projectStages'),...rows('projectWork'),...rows('projectNotes')])
      if(!['已完成','已取消','已关闭','已记录','已生效'].includes(r.status))
        check([r.data.assignee,r.data.reviewer].every(x=>!x || ids.has(x)),'请先移交该成员未完成的事项')
    Object.assign(project.data,{lead,reviewer,members,secret:get(s,project.caseId)?.data.secret==='密案'?'密件':choice(v.secret,['普通','密件'])})
  } else if(action==='提交立项' || action==='确认立项') {
    need('projects');manage();check(project.status==='待立项','项目已经立项')
    if(action==='提交立项') approval(project,'项目立项',project.data.client+' · '+project.data.scope+'，预算 '+project.data.budget+' 元'+(project.data.due?'，截止 '+project.data.due:''))
    else {accepted();project.status='进行中';const first=rows('projectStages').sort((a,b)=>+a.data.sequence-+b.data.sequence)[0];if(first) first.status='进行中'}
  } else if(action==='项目归档') {
    need('projects');manage();check(project.status==='已结项','请先完成结项')
    const location=required(v.location,'档案位置'), handover=member(v.handover)
    const caseArchive=project.caseId?of(s,'archives').find(r=>r.caseId===project.caseId && r.status==='已归档'):undefined
    if(project.caseId) check(caseArchive,'请先在卷宗档案完成关联案件的归档验收')
    const manifest=rows('projectVersions').map(r=>({id:r.id,document:r.data.docId,version:r.data.version,files:r.data.materials || ''}))
    const archive=child('projectArchives',project.title,'已归档',{location,handover,note:v.note || '',manifest:JSON.stringify(manifest),caseArchive:caseArchive?.id || ''})
    project.status='已归档';project.data.archiveId=archive.id
  } else {
    check(project.status==='进行中','请先完成立项，已结项项目仅可归档')
    if(action==='新增阶段' || action==='编辑阶段') {
      manage();const title=required(v.title,'阶段名称'),assignee=member(v.assignee),due=dateValue(v.due,'阶段截止日')
      check(due>=project.data.start,'阶段截止日早于项目开始日')
      if(action==='新增阶段') {need('projects');child('projectStages',title,rows('projectStages').every(r=>r.status==='已完成')?'进行中':'待开始',{
        sequence:String(1+Math.max(0,...rows('projectStages').map(r=>+r.data.sequence))),assignee,due})}
      else {need('projectStages');check(target.status!=='已完成','阶段已完成');target.title=title;Object.assign(target.data,{assignee,due})}
    } else if(action==='完成阶段') {
      need('projectStages');check(manager || target.data.assignee===p.id,'仅阶段负责人可完成');check(target.status==='进行中','请按顺序完成阶段')
      check(rows('projectWork').filter(r=>r.data.stageId===target.id).every(finished),'阶段仍有未完成任务')
      check(rows('projectDocs').filter(r=>r.data.stageId===target.id && r.data.required==='是').every(r=>!!r.data.currentVersion && (r.data.category!=='交付成果' || r.status==='已交付')),'阶段材料或成果尚未交齐')
      target.status='已完成';target.data.completed=day()
      const next=rows('projectStages').filter(r=>r.status==='待开始').sort((a,b)=>+a.data.sequence-+b.data.sequence)[0]
      if(next) {next.status='进行中';notify(next,[next.data.assignee])}
    } else if(action==='分派任务' || action==='调整任务') {
      manage();const stage=linked('projectStages',v.stageId);check(stage.status!=='已完成','阶段已完成')
      const fields={stageId:stage.id,assignee:member(v.assignee),reviewer:v.reviewer?member(v.reviewer):'',due:dateValue(v.due,'任务截止日'),priority:choice(v.priority,['普通','紧急']),content:v.content || ''}
      check(fields.assignee!==fields.reviewer,'办理人和复核人须不同')
      const title=required(v.title,'任务名称')
      if(action==='分派任务'){need('projects');const task=child('projectWork',title,'待办理',fields);notify(task,[fields.assignee])}
      else{need('projectWork');check(!finished(target) && target.status!=='待复核','任务当前不可调整');target.title=title;Object.assign(target.data,fields);notify(target,[fields.assignee])}
    } else if(['开始任务','等待补件','提交任务','通过复核','退回任务','取消任务'].includes(action)) {
      need('projectWork');check(!finished(target),'任务已结束')
      if(action==='取消任务'){manage();required(v.note,'取消原因');target.status='已取消'}
      else if(action==='通过复核' || action==='退回任务'){
        check(target.status==='待复核' && target.data.reviewer===p.id,'无权复核此任务')
        if(action==='退回任务') required(v.note,'退回意见')
        target.status=action==='通过复核'?'已完成':'办理中';notify(target,[target.data.assignee])
      } else {
        check(target.data.assignee===p.id && target.status!=='待复核','请由当前办理人操作')
        check(linked('projectStages',target.data.stageId).status==='进行中','任务所属阶段尚未开始')
        if(action==='等待补件') required(v.note,'待补材料')
        target.status=action==='开始任务'?'办理中':action==='等待补件'?'待客户补件':target.data.reviewer?'待复核':'已完成'
        notify(target,target.status==='待复核'?[target.data.reviewer]:[project.data.lead])
      }
      if(target.status==='已完成') target.data.completed=day()
    } else if(action==='登记工时') {
      const task=linked('projectWork',v.taskId);const date=dateValue(v.worked,'工作日期')
      check(task.status!=='已取消' && [task.data.assignee,task.data.reviewer].includes(p.id),'仅任务办理人和复核人可登记工时')
      check(date>=project.data.start && date<=day(),'工作日期须在项目开始日至今天之间')
      const hours=Number(v.hours);check(/^\d{1,2}(\.\d{1,2})?$/.test(v.hours) && hours>0 &&
        of(s,'projectTimes').filter(r=>r.owner===p.id && r.data.worked===date).reduce((n,r)=>n+Number(r.data.hours),hours)<=24,'每日累计工时须大于零且不超过 24 小时')
      child('projectTimes',task.title,'已登记',{taskId:task.id,worked:date,hours:v.hours,content:required(v.content,'工作内容')})
    } else if(action==='新增材料') {
      need('projects');const stage=v.stageId?linked('projectStages',v.stageId):undefined
      check(stage?.status!=='已完成','阶段已完成');child('projectDocs',required(v.title,'材料名称'),'待收集',{
        category:choice(v.category,dictionaryOptions(s,'projectDocs.category')),stageId:stage?.id || '',required:choice(v.required,['是','否']),version:'0'})
    } else if(action==='上传版本') {
      need('projectDocs');check(!waitingApproval(s,target) && target.status!=='已交付','签发中或已交付的成果不可替换')
      const materials=required(v.materials,'文件'),version=String(Number(target.data.version)+1)
      const edition=choice(v.edition,['初稿','复核稿','定稿'])
      const item=child('projectVersions',target.title+' · V'+version,'已保存',{docId:target.id,version,edition,materials,note:v.note || ''})
      if(v.file==='是'){
        const c=get(s,project.caseId);check(c && canSee(s,p,c) && allowed(s,p,'files','编辑'),'缺少关联案件的入卷权限')
        const file=save(s,p,'files',{title:item.title,caseId:project.caseId,category:target.data.category,carrier:'电子',materials})
        item.data.fileId=file.id
      }
      Object.assign(target.data,{version,currentVersion:item.id,signedVersion:'',approvalId:'',appliedApproval:''});target.status='已收集'
    } else if(action==='申请签发' || action==='登记交付') {
      need('projectDocs');manage();check(target.data.category==='交付成果' && target.status!=='已交付','请选择尚未交付的成果')
      const file=linked('projectVersions',target.data.currentVersion)
      check(file.data.edition==='定稿','签发须选择定稿版本')
      if(action==='申请签发') {approval(target,'项目成果签发',target.title+' · V'+file.data.version+' '+(file.data.note || ''));target.data.signedVersion=file.id}
      else {accepted();check(target.data.signedVersion===file.id,'定稿版本已变更');target.data.recipient=required(v.recipient,'接收方');target.data.delivered=dateValue(v.delivered,'交付日');check(target.data.delivered<=day(),'交付日不能晚于今天');target.status='已交付'}
    } else if(['记录沟通','登记风险','申请变更'].includes(action)) {
      need('projects');const title=required(v.title,'事项名称'),content=required(v.content,'事项说明')
      if(action==='记录沟通') child('projectNotes',title,'已记录',{category:'沟通',content,contact:required(v.contact,'沟通对象')})
      if(action==='登记风险') child('projectNotes',title,'待处理',{category:'风险',content,assignee:member(v.assignee),due:dateValue(v.due,'处理期限')})
      if(action==='申请变更'){
        manage();check(!rows('projectNotes').some(r=>r.data.category==='范围变更' && !['已生效','已取消'].includes(r.status)),'请先处理已有的范围变更')
        const newScope=required(v.newScope,'变更后范围'),newDue=dateValue(v.newDue,'调整后截止日'),newBudget=amount(v.newBudget)
        check(newDue>=project.data.start,'截止日早于开始日')
        const change=child('projectNotes',title,'待确认',{category:'范围变更',content,newScope,newDue,newBudget,
          originalScope:project.data.scope,originalDue:project.data.due,originalBudget:project.data.budget})
        approval(change,'项目范围变更',[title,content,'范围 '+newScope,'截止 '+newDue,'预算 '+newBudget+' 元'].join('；'))
      }
    } else if(action==='关闭风险') {
      need('projectNotes');check(target.data.category==='风险' && target.status==='待处理' && (manager || p.id===target.data.assignee),'无权处理此风险')
      target.data.resolution=required(v.note,'处置结果');target.status='已关闭'
    } else if(action==='重提变更') {
      need('projectNotes');manage();check(target.data.category==='范围变更' && target.status==='待确认','变更状态无效')
      const req=pendingApproval(s,target);check(req && req.status!=='已通过','审批已结束');approval(target,'项目范围变更',req!.data.content+'；补充说明 '+required(v.note,'补充说明'))
    } else if(action==='执行变更' || action==='取消变更') {
      need('projectNotes');manage();check(target.data.category==='范围变更' && target.status==='待确认','请选择待处理的变更')
      if(action==='取消变更'){check(!waitingApproval(s,target),'请先处理审批');target.status='已取消'}
      else {accepted();Object.assign(project.data,{scope:target.data.newScope,due:target.data.newDue,budget:target.data.newBudget});target.status='已生效'}
    } else if(action==='登记合同' || action==='新增报销') {
      need('projects');manage()
      const title=required(v.title,'名称'),sum=amount(v.amount)
      if(action==='登记合同') save(s,p,'contracts',{projectId:project.id,title,caseId:project.caseId,team:project.team,client:join(partyLinks(project,'client').map(link=>link.id?'@client:'+link.id:link.name)),
        feeType:'固定收费',amount:sum,installment:required(v.installment,'期次'),due:dateValue(v.due,'收款日')})
      else {const expense=save(s,p,'expenses',{projectId:project.id,title,caseId:project.caseId,team:project.team,
        type:choice(v.type,dictionaryOptions(s,'expenses.type')),amount:sum,materials:required(v.materials,'票据')});submit(s,p,expense)}
    } else if(action==='申请结项' || action==='确认结项') {
      need('projects');manage();const blockers=closeIssues(s,project);check(!blockers.length,blockers.join('，'))
      if(action==='申请结项') {
        const f=projectMoney(s,project)
        if(f.outstanding>0 || f.expenses.some(r=>!['已付款','已拒绝','已撤回','已冲销'].includes(r.status))) required(v.note,'未结款项处置说明')
        approval(project,'项目结项',required(v.note,'结项说明'));project.data.closureNote=v.note
      } else {accepted();check(pendingApproval(s,project)?.data.type==='项目结项','请先提交结项审批');project.status='已结项';project.data.closed=day()}
    } else throw Error('未知项目操作')
  }
  history(target,p,action,v.note || v.title || '')
  return project
}
