import { randomUUID } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { businessDiagram, withDepositReview } from '../apps/web/src/config/businessDiagram.ts'
const base = new URL(process.argv[2])
if (!['127.0.0.1','localhost'].includes(base.hostname)) throw Error('试点初始化仅限本机开发服务')
let input = ''
for await (const chunk of process.stdin) input += chunk
const credentials = JSON.parse(input.trim().replace(/^\uFEFF/, ''))
const cookies = new Map()
async function api(path, method='GET', body) {
  const headers = {'Content-Type':'application/json'}
  if (method !== 'GET') headers['X-CSRF-TOKEN'] = (await api('/api/auth/csrf')).token
  headers.Cookie = [...cookies].map(([k,v])=>k+'='+v).join('; ')
  const res = await fetch(new URL(path,base),{method,headers,body:body && JSON.stringify(body)})
  for (const cookie of res.headers.getSetCookie()) {
    const pair=cookie.split(';')[0], i=pair.indexOf('=')
    cookies.set(pair.slice(0,i),pair.slice(i+1))
  }
  if(!res.ok) throw Error(path+' '+res.status+' '+await res.text())
  return res.status===204 ? undefined : res.json()
}
await api('/api/auth/login','POST',{username:'admin',password:credentials.admin})
const identity = await api('/api/auth/me')
if(process.argv.includes('--matter-only')){
  if(base.origin!=='http://127.0.0.1:5177')throw Error('仅支持本机 5177 开发环境')
  await configureMatters()
  process.exitCode=0
} else {
const marker = new URL('../.local/pilot-workflows-'+identity.id+'.json',import.meta.url)
let done
try {done=JSON.parse(await readFile(marker,'utf8'))} catch (e) {if(e.code!=='ENOENT') throw e; done={}}
async function remember(key) {
  done[key]=true
  await writeFile(new URL(marker.href+'.tmp'),JSON.stringify(done))
  await rename(new URL(marker.href+'.tmp'),marker)
}
const workspace=()=>api('/api/oa/workspace')
let w=await workspace()
const departments=w.store.rows.filter(r=>r.kind==='departments' && r.status==='启用')
const teams=['民商事团队','刑事团队'].map(name=>departments.find(r=>r.title===name)?.id)
const jobs=[
  ['pilot.office','试点行政经办','admin',teams],['pilot.archive','试点档案员','archivist',teams],
  ['pilot.finance','试点财务经办','finance',teams],
  ['pilot.lead.civil','民商事团队审批人','lead',[teams[0]]],['pilot.lead.criminal','刑事团队审批人','lead',[teams[1]]],
]
for (const [account,name,code,ids] of jobs) {
  if(done[account] || ids.some(x=>!x)) continue
  w=await workspace()
  const role=w.store.rows.find(r=>r.kind==='roles' && r.id===code)
  if(!role || role.status!=='启用') continue
  const members=(role.data.members||'').split('、').filter(Boolean)
  const eligible=w.store.rows.filter(r=>r.kind==='people' && r.status==='启用' && members.includes(r.id))
  if(ids.every(id=>eligible.some(r=>r.data.teams?.split('、').includes(id)))) {await remember(account);continue}
  const directory=await api('/api/config/people')
  let person=directory.people.find(p=>p.username===account)
  if(!person) {
    const id=randomUUID()
    await api('/api/config/people/'+id,'PUT',{username:account,displayName:name,enabled:true,revision:0,departmentIds:ids,password:credentials[account]})
    person={id}
  } else if (person.displayName!==name || !person.enabled) continue
  w=await workspace()
  const {scope,menus,actions,duty,pageOps,members:existing}=w.store.rows.find(r=>r.id===code).data
  await api('/api/oa/settings/commands','POST',{revision:w.revision,requestId:randomUUID(),command:{type:'save',kind:'roles',id:code,
    values:{title:role.title,status:'启用',scope,menus,actions,duty,pageOps,members:[...new Set([...(existing||'').split('、').filter(Boolean),person.id])].join('、')}}})
  await remember(account)
}
w=await workspace()
const catalog=await api('/api/config/flows')
for (const r of w.store.rows.filter(r=>r.kind==='flows' && r.status==='已发布' && !['受案','开函','合同审查意见书','解除合同'].includes(r.data.process))) {
  const key='flow-'+r.id
  if(done[key] || catalog.flows.some(f=>f.originId===r.id && f.id!==done[key+'-id']) ||
      w.store.flowRoutes.some(f=>f.business===r.data.process && f.team===(r.data.teams||''))) continue
  const existing=catalog.flows.find(f=>f.originId===r.id)
  const id=existing?.id || done[key+'-id'] || randomUUID()
  done[key+'-id']=id
  await writeFile(marker,JSON.stringify(done))
  const graph=businessDiagram(r,catalog.roles)
  const rev=existing || await api('/api/config/flows/'+id,'PUT',{revision:0,name:r.title,graph})
  if (!existing || (existing.dirty && existing.revision===1))
    await api('/api/config/flows/'+id+'/publish','POST',{revision:rev.revision,activate:true})
  await remember(key)
}
await configureMatters()
console.log('试点审批岗位与流程已核对。')
}

// Only seed empty bindings and upgrade the factory pilot letter diagram. Preserve edited templates.
async function configureMatters(){
  const {store}=await api('/api/oa/workspace')
  const catalog=await api('/api/config/flows')
  const roles=catalog.roles.filter(r=>r.enabled)
  const role=key=>{
    const result=roles.find(r=>r.businessKey===key)
    if(!result)throw Error('试点角色未启用 '+key)
    return result.id
  }
  const approval=(id,label,code,x,backup)=>({id,label,kind:'approval',roleIds:[role(code)],x,y:110,
    approvalMode:'any',excludeApplicant:true,candidateScope:'firm',fallbackRoleId:backup?role(backup):null})
  const presets=[
    ['受案',[approval('review','受案与利冲审核','reviewer',220,'director')]],
    ['开函',[approval('issue','行政确认开函','admin',220)]],
    ['解除合同',[approval('finance','核对收款与退款','finance',220),approval('final','解除合同终审','director',440,'reviewer')]],
    ['合同审查意见书',[approval('review','核查利冲与盖章位置','opinionReviewer',220,'director')]],
    ['用章',[approval('review','利冲复核与用印审核','admin',220)]],
    ['归档',[approval('review','归档材料审核','archivist',220)]]
  ]
  for(const [business,steps] of presets){
    const active=store.flowRoutes.find(f=>f.business===business && !f.team)
    const existing=catalog.flows.find(f=>f.business===business && !f.teams && f.activeVersion)
    let id=randomUUID(),revision=0,name=business+'审批（试点）',graph
    if(active){
      if(business!=='开函'||active.depositBranch)continue
      if(!existing||existing.dirty||existing.originId!=='flow1'||existing.published!==active.version){
        console.warn('保留已有开函配置，请手工添加押金核验分支')
        continue
      }
      const old=await api('/api/config/flows/'+existing.id)
      if(old.dirty||old.graph.nodes.length!==3||old.graph.nodes.find(n=>n.kind==='approval')?.roleIds?.[0]!==role('admin')){
        console.warn('保留自定义开函配置')
        continue
      }
      id=old.id;revision=old.revision;name=old.name;graph=old.graph
    }else{
      const nodes=[{id:'start',kind:'start',label:'提交'+business,x:0,y:110},...steps,
        {id:'end',kind:'end',label:'审批完成',x:220*(steps.length+1),y:110}]
      graph={business,teams:'',allowReturn:true,allowWithdraw:true,nodes,
        edges:nodes.slice(1).map((n,i)=>({source:nodes[i].id,target:n.id,branch:''}))}
    }
    if(business==='开函')graph=withDepositReview(graph,roles)
    const url='/api/config/flows/'+id
    const preview=async letterDeposit=>api('/api/config/flows/preview','POST',{graph,amount:0,letterDeposit})
    if(business==='开函'){
      for(const state of ['待核押','已交','免交']){
        const result=await preview(state)
        if(result.steps.some(step=>step.id==='depositFinance')!==(state==='待核押'))throw Error('开函分支预演不符')
      }
    }else await preview()
    const saved=await api(url,'PUT',{revision,name,graph})
    const version=await api(url+'/publish','POST',{revision:saved.revision,activate:true})
    console.log(business,'已启用版本',version.version)
  }
}
