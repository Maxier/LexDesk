import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { before, test } from 'node:test'

// Use the same disposable database as scripts/test-config.ps1 -Concurrency.
assert.equal(process.env.LEXDESK_URL, 'http://127.0.0.7:5177')
const database = /^Host=127\.0\.0\.1;Port=15439;Database=(lexdesk_test_[a-f0-9]{32});/.exec(
  process.env.ConnectionStrings__LexDesk ?? '',
)?.[1]
assert.ok(database, 'Only the isolated concurrency database can run numbering tests')
const container = execFileSync('docker', [
  'compose','--env-file','.local/postgres.env','-f','infra/compose.yaml','ps','-q','database',
], { encoding:'utf8', windowsHide:true }).trim()
assert.match(container, /^[a-f0-9]{12,64}$/)

function sql(text) {
  return new Promise((resolve, reject) => {
    const child = execFile('docker', [
      'exec','-i',container,'psql','-XqAt','-v','ON_ERROR_STOP=1','-U','lexdesk','-d',database,
    ], { windowsHide:true, timeout:45000 }, (error, stdout) => {
      if (error) return reject(error)
      resolve(stdout.trim().split(/\r?\n/).filter(Boolean))
    })
    child.stdin.on('error', reject)
    child.stdin.end("SET statement_timeout='25s';\n" + text + '\n')
  })
}

before(async () => {
  await sql('CREATE TABLE IF NOT EXISTS test_number_gate (batch uuid, pid int, PRIMARY KEY(batch,pid));')
})

async function createFirm() {
  const id = randomUUID()
  await sql(`INSERT INTO law_firm(id,name) VALUES('${id}','编号测试律所');
             INSERT INTO oa_workspace(firm_id) VALUES('${id}');`)
  return id
}

// Each backend first commits its arrival. No backend may allocate until all ten are connected.
async function race(request) {
  const batch = randomUUID()
  const results = await Promise.allSettled(Array.from({ length:10 }, (_,i) => sql(`
    INSERT INTO test_number_gate VALUES ('${batch}', pg_backend_pid());
    DO $$ BEGIN
      WHILE (SELECT count(*) FROM test_number_gate WHERE batch='${batch}') < 10 LOOP
        PERFORM pg_sleep(0.02);
      END LOOP;
    END $$;
    ${request(i)}
  `)))
  return results.map(result => {
    if (result.status === 'rejected') throw result.reason
    assert.equal(result.value.length, 1)
    return result.value[0]
  })
}

const style = {
  code:'综', yearFormat:'YY', width:4, start:17, reset:'yearly',
  pattern:'{律所前缀}〔{年份}〕{业务代字}第{流水号}号',
}
const issue = (firm,category,id,year=2026,prefix='甲律',config=style) =>
  `SELECT oa_issue_number('${firm}','${category}',${year},'${prefix}','${JSON.stringify(config)}','${id}');`
const tenNumbers = Array.from({ length:10 }, (_,i) => '甲律〔26〕综第00'+(17+i)+'号')

test('十个连接并发使用相同格式，案号、档号、函号跨号段和号段内均不重复', async () => {
  const firm = await createFirm()
  const categories = ['case','archive','letter:民','letter:刑','intake:民代']
  const values = await race(i => issue(firm,categories[i % categories.length],'doc-'+i))
  assert.deepEqual(values.sort(), tenNumbers)
  assert.deepEqual(await sql(`SELECT count(DISTINCT number),count(DISTINCT record_id)
    FROM oa_reserved_number WHERE firm_id='${firm}';`), ['10|10'])
})

test('十个连接同时重试同一单据，号码相同且只占用一次', async () => {
  const firm = await createFirm()
  const values = await race(() => issue(firm,'case','same'))
  assert.deepEqual(values, Array(10).fill('甲律〔26〕综第0017号'))
  assert.deepEqual(await sql(issue(firm,'case','other')), ['甲律〔26〕综第0018号'])
})

test('事务回滚不耗号，前缀修改不重置，年度重置与连续编号独立，超出位宽不截断', async () => {
  const firm = await createFirm()
  const continuous = { ...style, width:2, start:99, yearFormat:'YYYY', reset:'continuous' }
  const values = await sql(`
    BEGIN;
    ${issue(firm,'case','aborted')}
    ROLLBACK;
    ${issue(firm,'case','first')}
    ${issue(firm,'case','second',2026,'乙律')}
    ${issue(firm,'case','third',2027,'乙律')}
    ${issue(firm,'archive','archive1',2026,'归档',continuous)}
    ${issue(firm,'archive','archive2',2027,'归档',continuous)}
  `)
  assert.deepEqual(values, [
    '甲律〔26〕综第0017号','甲律〔26〕综第0017号','乙律〔26〕综第0018号','乙律〔27〕综第0017号',
    '归档〔2026〕综第99号','归档〔2027〕综第100号',
  ])
})

// Exercise the actual INSERT ... ON CONFLICT DO UPDATE path used by the application.
function write(firm,kind,id,status,data) {
  const row = { kind,id,title:id,status,data,date:'2026-01-01',history:[] }
  return `SELECT oa_write_record('${firm}', $doc$${JSON.stringify(row)}$doc$::jsonb);`
}
const rule = (type,applies) => ({
  type,applies,value:'甲律',effective:'2000-01-01',version:'1',parameters:JSON.stringify(style),
})

test('民事受案跳过已占的历史案号，重复保存与软删除不释放受案号', async () => {
  const firm = await createFirm()
  const values = await sql(`
    ${write(firm,'rules','civil','已生效',rule('案号','民事受案'))}
    ${write(firm,'intake','legacy','已归档',{type:'非诉',oldNo:'旧台账',caseNo:'甲律〔26〕综第0017号'})}
    ${write(firm,'intake','first','草稿',{type:'民事'})}
    SELECT "intakeNo" FROM oa_case WHERE firm_id='${firm}' AND id='first';
    ${write(firm,'intake','first','已删除',{type:'民事'})}
    ${write(firm,'intake','second','草稿',{type:'民事'})}
    SELECT "intakeNo" FROM oa_case WHERE firm_id='${firm}' AND id='second';
    ${issue(firm,'archive','third')}
  `)
  assert.deepEqual(values, ['甲律〔26〕综第0018号','甲律〔26〕综第0019号','甲律〔26〕综第0020号'])
})

test('受案草稿改类后不释放旧号，历史档号不得抢占，其他律所独立取号', async () => {
  const firm = await createFirm()
  const other = await createFirm()
  const save = type => write(firm,'intake','draft','草稿',{type})
  const read = `SELECT "intakeNo" FROM oa_case WHERE firm_id='${firm}' AND id='draft';`
  const values = await sql(`
    ${write(firm,'rules','civil','已生效',rule('案号','民事受案'))}
    ${write(firm,'rules','criminal','已生效',rule('案号','刑事受案'))}
    ${save('民事')} ${read}
    ${save('刑事')} ${read}
    ${save('民事')} ${read}
    ${issue(other,'archive','same-number-permitted')}
  `)
  assert.deepEqual(values, [tenNumbers[0],tenNumbers[1],tenNumbers[2],tenNumbers[0]])
  await assert.rejects(sql(write(firm,'archives','import','已归档',{
    importId:'historic',archiveNo:tenNumbers[0],oldNo:tenNumbers[0],
  })),/Number already assigned/)
  assert.deepEqual(await sql(issue(firm,'archive','next')), [tenNumbers[3]])
})

test('普通函件和用印同时签发由数据库取号，签发后重存不改号', async () => {
  const firm = await createFirm()
  const docs = Array.from({length:10}, (_,i) => ({
    id:'doc-'+i, kind:i%2?'letters':'seals', data:{type:i%2?'案件公函':'其他用印'},
  }))
  await sql(write(firm,'rules','letters','已生效',rule('函号','全所')) +
    docs.map(({kind,id,data}) => write(firm,kind,id,'待签发',data)).join('\n'))
  const values = await race(i => {
    const {kind,id,data} = docs[i]
    const table = kind==='letters' ? 'oa_letter_request' : 'oa_seal_request'
    const signed = write(firm,kind,id,'已签发',{...data,issuedDay:'2026-01-01',issuedNo:'客户端占位'})
    return signed + signed + `SELECT "issuedNo" FROM ${table} WHERE firm_id='${firm}' AND id='${id}';`
  })
  assert.deepEqual(values.sort(), tenNumbers)
})

test('模板公函取专用规则，跨年登记签发沿用已生成公函的号码', async () => {
  const firm = await createFirm()
  const civil = rule('函号','民事公函')
  const values = await sql(`
    ${write(firm,'rules','general','已生效',{...rule('函号','全所'),value:'普通'})}
    ${write(firm,'rules','civil','历史版本',civil)}
    ${write(firm,'rules','future','已生效',{...civil,value:'尚未生效',version:'2',effective:'2999-01-01'})}
    SELECT oa_issue_number('${firm}','letter:民',2026,'默认',NULL,'generated');
    ${write(firm,'letters','generated','待签发',{type:'案件公函',letterNo:'甲律〔26〕综第0017号'})}
    ${write(firm,'letters','generated','已签发',{type:'案件公函',issuedDay:'2027-01-01'})}
    SELECT "issuedNo",extra_fields->>'letterNo' FROM oa_letter_request WHERE firm_id='${firm}';
    ${issue(firm,'case','another')}
  `)
  assert.deepEqual(values, [
    '甲律〔26〕综第0017号','甲律〔26〕综第0017号|甲律〔26〕综第0017号','甲律〔26〕综第0018号',
  ])
})

test('人工归档验收使用申请提交时冻结的配置，财务完结保留原档号', async () => {
  const firm = await createFirm()
  const data = {
    archivePrefix:'原档',
    archiveParams:JSON.stringify({...style,reset:'continuous',pattern:'{律所前缀}{业务代字}-{流水号}'}),
  }
  const values = await sql(`
    ${write(firm,'archives','paper','待档案核验',data)}
    ${write(firm,'rules','archive','已生效',rule('档号','全所'))}
    ${write(firm,'archives','paper','待财务完结',data)}
    SELECT "archiveNo" FROM oa_archive_request WHERE firm_id='${firm}';
    ${write(firm,'archives','paper','已归档',{})}
    SELECT "archiveNo" FROM oa_archive_request WHERE firm_id='${firm}';
  `)
  assert.deepEqual(values, ['原档综-0017','原档综-0017'])
})
