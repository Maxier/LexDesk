// Initial installation only. Keep an existing firm's accounts and grants intact.
const { Client, escapeLiteral } = require('pg')
const { randomUUID, randomBytes, pbkdf2Sync } = require('node:crypto')

async function configure(database, work) {
  const db = new Client({ database })
  await db.connect()
  try { await work(db) } finally { await db.end() }
}

async function initialize() {
  await configure('lexdesk', async db => {
    await db.query('BEGIN')
    await db.query('SELECT pg_advisory_xact_lock(1280853060)')
    if (!(await db.query("SELECT FROM pg_roles WHERE rolname='lexdesk_app'")).rowCount)
      await db.query('CREATE ROLE lexdesk_app LOGIN PASSWORD ' + escapeLiteral(process.env.APP_PASSWORD))
    await db.query('GRANT USAGE ON SCHEMA public TO lexdesk_app; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lexdesk_app; GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lexdesk_app')
    if (!(await db.query('SELECT FROM law_firm LIMIT 1')).rowCount) {
      const firm = randomUUID(), admin = randomUUID(), team = randomUUID(), role = randomUUID()
      // ASP.NET Identity V3: version, HMAC-SHA512, iteration count, salt length, salt, subkey.
      const salt = randomBytes(16), header = Buffer.alloc(13)
      header[0] = 1
      header.writeUInt32BE(2, 1)
      header.writeUInt32BE(210000, 5)
      header.writeUInt32BE(salt.length, 9)
      const hash = Buffer.concat([header, salt, pbkdf2Sync(process.env.ADMIN_PASSWORD, salt, 210000, 32, 'sha512')]).toString('base64')
      await db.query("INSERT INTO law_firm(id,name) VALUES($1,'律所')",[firm])
      await db.query("INSERT INTO team(id,firm_id,name) VALUES($1,$2,'所务管理')",[team,firm])
      await db.query("INSERT INTO app_user(id,firm_id,username,display_name,password_hash,security_stamp) VALUES($1,$2,'admin','系统管理员',$3,$4)",[admin,firm,hash,randomUUID()])
      await db.query("INSERT INTO team_member(firm_id,user_id,team_id) VALUES($1,$2,$3)",[firm,admin,team])
      await db.query("INSERT INTO firm_role(id,firm_id,name,enabled,permissions) VALUES($1,$2,'配置管理员',true,$3)",[role,firm,JSON.stringify(['roles.manage','flows.edit','flows.publish','oa.director'])])
      await db.query("INSERT INTO role_member(firm_id,role_id,user_id) VALUES($1,$2,$3)",[firm,role,admin])
    }
    await db.query('COMMIT')
  })
  for(const name of ['lexdesk_workflow','lexdesk_forms']) await configure(name, async db=>{
    await db.query('GRANT USAGE, CREATE ON SCHEMA public TO lexdesk_app')
    if(name==='lexdesk_forms') {
      await db.query('ALTER TABLE wf_form OWNER TO lexdesk_app; ALTER TABLE wf_form_version OWNER TO lexdesk_app; ALTER TABLE form_command OWNER TO lexdesk_app')
    }
  })
}
initialize().catch(err=>{console.error(err.message);process.exitCode=1})
