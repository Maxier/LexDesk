import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../apps/web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../apps/', import.meta.url)), configFile:false,
  server:{ middlewareMode:true,watch:null,hmr:false,ws:false }, logLevel:'error',
})
after(() => vite.close())
const { seed } = await vite.ssrLoadModule('/web/src/demo/seed.ts')
const { specs } = await vite.ssrLoadModule('/web/src/domain/catalog.ts')
const { execute, view } = await vite.ssrLoadModule('/web/src/domain/workspace.ts')
const { dictionaries, dictionaryOptions, formField } = await vite.ssrLoadModule('/web/src/domain/dictionaries.ts')
const { bindChoices } = await vite.ssrLoadModule('/web/src/domain/formDictionaries.ts')
const { choices, draftValues } = await vite.ssrLoadModule('/mobile/src/office.ts')
const entry = (value, enabled=true) => ({value,enabled})
function command(code,title,items,create=false) {
  return { type:'dictionary', action:create?'新增字典':'维护字典',values:{code,title,items:JSON.stringify(items)} }
}

test('系统字典受配置权限保护，禁止重复、空字典和改变业务枚举', () => {
  const s = seed()
  const cmd = command('expenses.type','费用类别',[entry('交通费')])
  assert.throws(() => execute(s,'p2','settings',cmd),/无权/)
  assert.throws(() => execute(s,'p1','finance',cmd),/无权/)
  assert.throws(() => execute(s,'p1','settings',command('expenses.type','费用类别',[entry('差旅'),entry(' 差旅')])),/重名/)
  assert.throws(() => execute(s,'p1','settings',command('expenses.type','费用类别',[entry('差旅',false)])),/启用/)
  assert.throws(() => execute(s,'p1','settings',command('intake.type','案件类型',[entry('任意类型')])),/业务规则/)
  const original = dictionaries(s).find(d=>d.code==='intake.type')
  execute(s,'p1','settings',command(original.code,original.title,original.items.slice().reverse()))
  const imported = specs.imports.fields.find(f=>f.key==='caseType')
  assert.deepEqual(formField(s,'imports',imported).options, original.items.map(i=>i.value).reverse())
  const role = s.rows.find(r=>r.id==='director')
  role.data.pageOps=JSON.stringify({dictionaries:[]})
  assert.throws(() => execute(s,'p1','settings',cmd),/配置权限/)
})

test('费用类别保存后 PC、手机、服务端使用同一列表，历史原值与其他律所隔离', () => {
  const s=seed(), field=specs.expenses.fields.find(f=>f.key==='type')
  const prior = s.rows.find(r=>r.kind==='expenses')
  const old = prior.data.type
  execute(s,'p1','settings',command('expenses.type','费用类别',[entry('交通费'),entry(old,false),entry('鉴定费')]))
  const userView=view(s,'p2',[]), p=userView.rows.find(r=>r.id==='p2')
  const result=['交通费','鉴定费']
  assert.deepEqual(formField(userView,'expenses',field).options,result)
  assert.deepEqual(choices(userView,p,field,{},'expenses').map(i=>i.value),result)
  assert.equal(draftValues(userView,p,'expenses').type,'交通费')
  assert.equal(prior.data.type,old)
  assert.ok(formField(userView,'expenses',field,prior).options.includes(old))
  assert.ok(!dictionaryOptions(seed(),'expenses.type').includes('交通费'))
  const values={title:'出差报销',team:'t1',type:old,amount:'500',materials:'凭据.pdf'}
  assert.throws(()=>execute(s,'p1','finance',{type:'save',kind:'expenses',values}),/选项/)
  execute(s,'p1','finance',{type:'save',kind:'expenses',values:{...values,type:'交通费'}})
  assert.equal(s.rows.find(r=>r.title==='出差报销').data.type,'交通费')
})

test('设计器绑定嵌套下拉和多选，动态校验新申请且补正使用原快照', () => {
  const s=seed()
  const update=(items,create=false)=>execute(s,'p1','settings',command('supply','用品类别',items,create))
  update([entry('纸张'),entry('墨盒')],true)
  const designer=bindChoices({options:{},rule:[
    {type:'fcRow',children:[{type:'select',field:'a',title:'主用品'}]},
    {type:'input',control:[{rule:[{type:'checkbox',field:'b',title:'附加用品'}]}]},
  ]},{a:'supply',b:'supply',removed:'supply'})
  assert.deepEqual(designer.dictionaryBindings,{a:'supply',b:'supply'})
  s.launches=[{business:'自定义申请',flowId:'x',releaseId:'y',teams:[''],designer,
    formVersion:1,fields:['a','b'].map(key=>({key,label:key,kind:'fc:select',required:true}))}]
  const submit=(answers,id)=>execute(s,'p2','approval',{type:'launch',kind:'y',id,values:{$title:'领用'},
    form:{releaseId:'y',answers}})
  const answers={a:'纸张',b:['墨盒']}
  assert.throws(()=>submit({...answers,b:['假选项']}),/字典选项/)
  submit(answers)
  const task=s.rows.find(r=>r.kind==='tasks' && r.title==='领用')
  const source=s.rows.find(r=>r.id===task.data.source)
  task.status=source.status='待补正'
  update([entry('纸张',false),entry('墨盒')])
  assert.deepEqual(view(s,'p2',[]).launches[0].designer.rule[0].children[0].options,[{label:'墨盒',value:'墨盒'}])
  assert.throws(()=>submit(answers),/字典选项/)
  submit(answers,task.id)
  task.status='已撤回'
  assert.throws(()=>submit(answers,task.id),/当前申请无法补交/)
  source.status='已撤回'
  submit(answers,task.id)
  assert.deepEqual(s.rows.filter(r=>r.kind==='tasks' && r.data.source===source.id).map(r=>r.id),[task.id])
  assert.deepEqual(JSON.parse(task.data.snapshot).definition.fields[0].options,['纸张','墨盒'])
})
