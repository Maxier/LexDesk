import type { Row, Data } from '../domain/catalog'
import type { RoleOption } from './FlowProperties'
import type { Graph, Branch } from './graph'

// Compose the old ordered stages backwards so a skipped stage and an approved
// stage both continue to the next configured step.
export function businessDiagram(row: Row, roles: RoleOption[]): Graph {
  const f = row.data
  const resolve = (code?: string) => code ? roles.find(r => r.businessKey === code)?.id : undefined
  const stages = [{ name: f.process + '审核', role: f.reviewer, threshold: '' }]
  if (f.nextRole) stages.push({ name: '后续复核', role: f.nextRole,
    threshold: f.condition === '金额达到阈值' ? (f.threshold || '0') : '' })
  for (const step of JSON.parse(f.extraStages || '[]') as Data[])
    stages.push({ name: step.name, role: step.role, threshold: step.threshold || '' })

  const graph: Graph = {business:f.process, originId:row.id, teams:f.teams || '',
    allowReturn:f.returns !== '否', allowWithdraw:f.withdraw !== '否',
    nodes:[{id:'start',kind:'start',label:'提交' + f.process,x:0,y:110}],edges:[]}
  const link = (source:string,target:string,branch:Branch='') => graph.edges.push({source,target,branch})
  let next = 'end'
  let x = 0
  stages.forEach((stage,index) => {
    if (stage.threshold) {
      x += 220
      graph.nodes.push({id:'condition'+index,kind:'condition',label:'金额判断',field:'amount',operator:'gte',
        value:stage.threshold,x,y:110})
    }
    x += 220
    const role = resolve(stage.role)
    graph.nodes.push({id:'approval'+index,kind:'approval',label:stage.name,x,y:stage.threshold ? 0 : 110,
      roleIds:role ? [role] : [],fallbackRoleId:resolve(f.fallback),
      candidateScope:f.scope === '同团队' ? 'team' : 'firm', approvalMode:f.mode === '全员会签' ? 'all' : 'any',
      excludeApplicant:true})
  })
  graph.nodes.push({id:'end',kind:'end',label:f.process+'审批完成',x:x+220,y:110})
  for (let i=stages.length-1;i>=0;i--) {
    const approval='approval'+i
    link(approval,next)
    if (stages[i].threshold) {
      const condition='condition'+i
      link(condition,approval,'yes')
      link(condition,next,'no')
      next=condition
    } else next=approval
  }
  link('start',next)
  return f.process==='开函' ? withDepositReview(graph,roles) : graph
}

// Preserve the existing approval chain on both exits. Only an unpaid first letter visits finance.
export function withDepositReview(graph:Graph,roles:RoleOption[]):Graph{
  if(graph.business!=='开函'||graph.nodes.some(n=>n.field==='letterDeposit'))return graph
  const start=graph.nodes.find(n=>n.kind==='start')
  const exit=graph.edges.find(e=>e.source===start?.id)
  const finance=roles.find(r=>r.businessKey==='finance')
  if(!start||!exit||!finance)throw Error('请先检查开函起点与财务岗位')
  if(graph.nodes.some(n=>['depositCheck','depositFinance'].includes(n.id)))throw Error('开函流程存在同名节点，请在流程设计器中核对')
  return {...graph,nodes:[
    ...graph.nodes.map(n=>n===start?n:{...n,x:n.x+440}),
    {id:'depositCheck',kind:'condition',label:'是否需核押',field:'letterDeposit',operator:'eq',value:'待核押',x:start.x+220,y:start.y},
    {id:'depositFinance',kind:'approval',label:'财务核验首函押金',roleIds:[finance.id],approvalMode:'any',candidateScope:'firm',excludeApplicant:true,x:start.x+440,y:start.y+160}
  ],edges:[
    ...graph.edges.filter(e=>e!==exit),
    {source:start.id,target:'depositCheck',branch:''},
    {source:'depositCheck',target:'depositFinance',branch:'yes'},
    {source:'depositCheck',target:exit.target,branch:'no'},
    {source:'depositFinance',target:exit.target,branch:''}
  ]}
}
