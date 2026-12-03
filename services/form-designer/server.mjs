import http from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import pg from 'pg'

const pool = new pg.Pool({ connectionTimeoutMillis: 3000 })
const token = process.env.FORM_TOKEN
if (!token || token.length < 32) throw new Error('FORM_TOKEN is required')
const digest = value => createHash('sha256').update(value).digest()
const credential = digest('Bearer ' + token)
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const routes = new RegExp('^/firms/(' + uuid + ')/forms(?:/(' + uuid + ')(?:/(publish|versions/([1-9][0-9]*)))?)?$','i')
const fault = (status,message) => Object.assign(new Error(message),{status})
async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 2 * 1024 * 1024) throw fault(413,'表单过大')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()) }
  catch { throw fault(400,'请求格式有误') }
}

function validateLayout(layout, keys) {
  if (layout == null) return
  const remaining = new Set(keys)
  let count = 0
  const invalid = () => { throw fault(400,'请检查栅格布局和字段位置') }
  function visit(items, depth) {
    if (!Array.isArray(items) || depth > 8) invalid()
    for (const item of items) {
      if (++count > 400) invalid()
      if (typeof item === 'string') {
        if (!remaining.delete(item)) invalid()
        continue
      }
      if (!item || !Array.isArray(item.columns) || !item.columns.length || item.columns.length > 24) invalid()
      for (const column of item.columns) {
        if (!column || !Number.isInteger(column.span) || column.span < 1 || column.span > 24) invalid()
        visit(column.items, depth + 1)
      }
    }
  }
  visit(layout, 0)
  if (remaining.size) invalid()
}

function validateDraft(name,fields,layout,supportedFields) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80) throw fault(400,'表单名称须为 1 至 80 个字符')
  if (!Array.isArray(fields) || fields.length > 80) throw fault(400,'表单最多支持 80 个字段')
  const keys = new Set()
  const routingFields = new Set()
  for (const field of fields) {
    if (!field || typeof field.key !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(field.key)
      || ['constructor','prototype','toString'].includes(field.key) || keys.has(field.key)
      || typeof field.label !== 'string' || !field.label.trim() || field.label.length > 80
      || typeof field.required !== 'boolean' || !supportedFields.has(field.kind)) throw fault(400,'请检查字段名称、类型和唯一标识')
    keys.add(field.key)
    if (field.kind === 'select' || field.kind === 'category') {
      const options = field.options
      if (!Array.isArray(options) || !options.length || options.length > 100 ||
        options.some(o => typeof o !== 'string' || !o.trim() || o.length > 100) || new Set(options).size !== options.length)
        throw fault(400,'「'+field.label+'」需要填写不重复的选项')
    }
    if (field.kind === 'category' || field.kind === 'amount') {
      if (routingFields.has(field.kind)) throw fault(400,'同一表单只支持一个流程金额和一个流程类别')
      routingFields.add(field.kind)
    }
  }
  validateLayout(layout,keys)
}

// Index top-level answer keys for SQL and workflow routing. The native document is authoritative.
function nativeFields(design) {
  if (!Array.isArray(design?.rule) || !design.options || typeof design.options !== 'object' || Array.isArray(design.options))
    throw fault(400,'FormCreate 规则或表单配置无效')
  const fields = new Map()
  const routed = new Set()
  function visit(rules, conditional = false) {
    for (const rule of rules) {
      if (!rule || typeof rule !== 'object') continue
      const key = rule.field
      if (key) {
        if (typeof key !== 'string' || ['__proto__','constructor','prototype'].includes(key)) throw fault(400,'字段标识无效')
        const tag = rule._fc_drag_tag ?? rule.type
        const kind = ['ld_amount','ld_category'].includes(tag) ? tag.slice(3) : 'fc:' + tag
        if (fields.has(key)) throw fault(400,'字段标识重复：' + key)
        if (kind === 'amount' || kind === 'category') {
          if (routed.has(kind)) throw fault(400,'同一表单只支持一个流程金额和一个流程类别')
          routed.add(kind)
        }
        fields.set(key, {key, kind, label: typeof rule.title === 'string' ? rule.title : key,
          required: !conditional && !rule.hidden && rule.display !== false && !!rule.$required,
          ...(kind === 'category' && Array.isArray(rule.options) && {options:rule.options.map(o => String(o.value))})})
      }
      if (Array.isArray(rule.children)) visit(rule.children,conditional || !!rule.hidden || rule.display === false)
      for (const branch of Array.isArray(rule.control) ? rule.control : []) {
        if (Array.isArray(branch.rule)) visit(branch.rule,true)
      }
    }
  }
  visit(design.rule)
  return [...fields.values()]
}

async function mutate(firm,id,operation,body) {
  if (!body || Array.isArray(body) || typeof body !== 'object') throw fault(400,'请求格式有误')
  const { revision, actor, name, layout, designer } = body
  const fields = designer == null ? body.fields : nativeFields(designer)
  if (!Number.isInteger(revision) || revision < 0 || !new RegExp('^'+uuid+'$','i').test(actor)) throw fault(400,'版本号或操作人无效')
  const request = JSON.stringify({ operation, actor, revision, name, fields, ...(layout != null && {layout}), ...(designer != null && {designer}) })
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[firm+'/'+id])
    const prior = await db.query('SELECT request=$4::jsonb AS matches,result FROM form_command WHERE firm_id=$1 AND form_id=$2 AND revision=$3',[firm,id,revision,request])
    let result
    if (prior.rowCount) {
      if (!prior.rows[0].matches) throw fault(409,'表单已被修改，请刷新')
      result = prior.rows[0].result
    } else {
      if (operation === 'delete') {
        const retired = await db.query('UPDATE wf_form SET deleted_at=now(),deleted_by=$4,revision=revision+1 WHERE firm_id=$1 AND id=$2 AND revision=$3 AND deleted_at IS NULL RETURNING revision',[firm,id,revision,actor])
        if (!retired.rowCount) throw fault(409,'表单版本已变更，请刷新')
        result = retired.rows[0]
      } else if (operation === 'publish') {
        const published = await db.query(`
          WITH f AS (UPDATE wf_form SET published=published+1, revision=revision+1, dirty=false
            WHERE firm_id=$1 AND id=$2 AND deleted_at IS NULL AND revision=$3 AND dirty AND (jsonb_array_length(fields)>0 OR jsonb_array_length(designer->'rule')>0) RETURNING *)
          INSERT INTO wf_form_version(firm_id,form_id,version,name,fields,layout,designer,published_by)
          SELECT firm_id,id,published,name,fields,layout,designer,$4 FROM f RETURNING version,name`,[firm,id,revision,actor])
        if (!published.rowCount) {
          const empty = await db.query("SELECT 1 FROM wf_form WHERE firm_id=$1 AND id=$2 AND deleted_at IS NULL AND revision=$3 AND dirty AND fields='[]'",[firm,id,revision])
          throw empty.rowCount ? fault(400,'请至少添加一个字段后再发布') : fault(409,'表单版本已变更，请刷新')
        }
        result = { ...published.rows[0], revision:revision+1 }
      } else {
        const components = await db.query("SELECT code FROM wf_form_component WHERE palette_group <> 'layout' AND code NOT LIKE 'fc:%'")
        validateDraft(name,designer ? [] : fields,layout,new Set(components.rows.map(c => c.code)))
        const sql = revision === 0
          ? 'INSERT INTO wf_form(firm_id,id,name,fields,layout,designer) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING'
          : 'UPDATE wf_form SET name=$3,fields=$4,layout=$5,designer=$6,dirty=true,revision=revision+1 WHERE firm_id=$1 AND id=$2 AND revision=$7 AND deleted_at IS NULL AND (designer IS NULL OR $6::jsonb IS NOT NULL)'
        const args = [firm,id,name,JSON.stringify(fields),layout == null ? null : JSON.stringify(layout),designer == null ? null : JSON.stringify(designer)]
        if (revision) args.push(revision)
        if (!(await db.query(sql,args)).rowCount) throw fault(409,'表单版本已变更，请刷新')
        result = { revision:revision+1 }
      }
      await db.query('INSERT INTO form_command VALUES($1,$2,$3,$4,$5)',[firm,id,revision,request,JSON.stringify(result)])
    }
    await db.query('COMMIT')
    return result
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally { db.release() }
}

const server = http.createServer(async (req,res) => {
  res.setHeader('Content-Type','application/json; charset=utf-8')
  res.setHeader('Cache-Control','no-store')
  try {
    if (req.url === '/ready' && req.method === 'GET') {
      await pool.query('SELECT 1 FROM wf_form LIMIT 0')
      return res.end('{"ready":true}')
    }
    if (!timingSafeEqual(credential,digest(req.headers.authorization || ''))) throw fault(401,'缺少服务凭据')
    if (req.method === 'GET' && req.url === '/components') {
      const { rows } = await pool.query(
        'SELECT code,label,palette_group AS "paletteGroup",default_required AS "defaultRequired",default_options AS "defaultOptions" FROM wf_form_component WHERE (code LIKE \'fc:%\' OR palette_group=\'routing\') ORDER BY sort_order,code')
      return res.end(JSON.stringify(rows))
    }
    const route = routes.exec(req.url)
    if (!route) throw fault(404,'地址不存在')
    const [,firm,id,action,version] = route
    let result
    if (req.method === 'GET' && !id) {
      result = (await pool.query(`
        SELECT f.id,f.name,f.revision,f.published,f.dirty,
          coalesce((SELECT jsonb_agg(jsonb_build_object('version',v.version,'name',v.name) ORDER BY version DESC)
            FROM wf_form_version v WHERE (v.firm_id,v.form_id)=(f.firm_id,f.id)),'[]') editions
        FROM wf_form f WHERE firm_id=$1 AND deleted_at IS NULL ORDER BY name,id`,[firm])).rows
    } else if (req.method === 'GET' && id && (!action || version)) {
      const row = version
        ? await pool.query('SELECT name,version,fields,layout,designer,published_at AS "publishedAt",published_by AS "publishedBy" FROM wf_form_version WHERE firm_id=$1 AND form_id=$2 AND version=$3',[firm,id,version])
        : await pool.query('SELECT id,name,revision,published,dirty,fields,layout,designer FROM wf_form WHERE firm_id=$1 AND id=$2 AND deleted_at IS NULL',[firm,id])
      if (!row.rowCount) throw fault(404,'表单或版本不存在')
      result = row.rows[0]
    } else if (id && ((!action && (req.method === 'PUT' || req.method === 'DELETE')) || (action === 'publish' && req.method === 'POST'))) {
      result = await mutate(firm,id,action || (req.method==='DELETE'?'delete':'save'),await readBody(req))
    } else throw fault(405,'操作不支持')
    res.end(JSON.stringify(result))
  } catch (error) {
    if (!error.status) console.error('Form service error',error.code || error.name)
    res.writeHead(error.status || 503)
    res.end(JSON.stringify({message:error.status ? error.message : '表单数据库暂时不可用'}))
  }
})
const componentSchema = await readFile(new URL('./components.sql', import.meta.url), 'utf8')
await pool.query(`BEGIN;
  SELECT pg_advisory_xact_lock(hashtextextended('lexdesk_forms_schema',0));
  ALTER TABLE wf_form ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
  ALTER TABLE wf_form ADD COLUMN IF NOT EXISTS deleted_by uuid;
  ALTER TABLE wf_form ADD COLUMN IF NOT EXISTS layout jsonb;
  ALTER TABLE wf_form_version ADD COLUMN IF NOT EXISTS layout jsonb;
  ALTER TABLE wf_form ADD COLUMN IF NOT EXISTS designer jsonb;
  ALTER TABLE wf_form_version ADD COLUMN IF NOT EXISTS designer jsonb;
  ${componentSchema}
  COMMIT`)
server.listen(8080,'0.0.0.0')
process.on('SIGTERM',() => server.close(() => pool.end()))

