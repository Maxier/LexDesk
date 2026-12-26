# Windows PowerShell 5.1 and PowerShell 7. Run on the existing single-firm Docker Compose host.
param(
    [string]$DeploymentDir = 'E:\oa\LexDesk-20261202-linux-amd64-offline\LexDesk-20261202',
    [string]$Account = ''
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath (Join-Path $DeploymentDir 'compose.yaml') -PathType Leaf)) {
    throw '找不到部署目录中的 compose.yaml，请用 -DeploymentDir 指定原部署目录。'
}
$Account = $Account.Trim()
$hasAccount = if ($Account) { 'true' } else { 'false' }
$sql = @'
\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '12s';
SET LOCAL lock_timeout = '2s';
\echo 【1】系统管理员、行政经办与主任当前授权
SELECT r.title AS "角色",r.id AS "标识",r.status AS "状态",
  CASE WHEN 'intake'=ANY(string_to_array(r.menus,'、')) THEN '有' ELSE '无' END AS "受案页面",
  CASE WHEN r.status='启用' AND 'intake'=ANY(string_to_array(r.menus,'、'))
    AND '编辑'=ANY(string_to_array(r.actions,'、'))
    AND coalesce(r."pageOps"->'intake' ? '编辑',true) THEN '可以' ELSE '不可' END AS "发起受案",
  (SELECT count(*) FROM oa_document_history h WHERE h.firm_id=r.firm_id AND h.record_id=r.id) AS "历史条数"
FROM oa_business_role r WHERE r.id IN ('system','admin','director') OR r.title='系统管理员' ORDER BY r.id;

\echo 【2】系统管理员与行政经办的受案授权历史，按记录顺序从新到旧
WITH events AS (
  SELECT h.*,r.title FROM oa_document_history h JOIN oa_business_role r
    ON (r.firm_id,r.id)=(h.firm_id,h.record_id)
  WHERE r.id IN ('system','admin') OR r.title='系统管理员'
), states AS (
 SELECT e.firm_id,e.record_id,e.title,e.position,e.occurred_at,e.actor_name,e.action,v.phase,
   CASE WHEN v.item->>'menus' IS NULL THEN '无快照'
     WHEN v.item->>'status' IN ('停用','已删除') THEN v.item->>'status'
     WHEN NOT ('intake'=ANY(string_to_array(v.item->>'menus','、'))) THEN '无页面'
     WHEN v.item->>'actions' IS NULL THEN '有页面，操作未知'
     WHEN '编辑'=ANY(string_to_array(v.item->>'actions','、'))
       AND coalesce((nullif(v.item->>'pageOps','')::jsonb->'intake') ? '编辑',true) THEN '可发起'
     ELSE '有页面，无编辑' END AS permission
 FROM events e CROSS JOIN LATERAL (VALUES (0,e.before_values),(1,e.after_values)) AS v(phase,item)
)
SELECT title AS "角色",occurred_at AS "记录时间",actor_name AS "操作人",action AS "操作",
 max(permission) FILTER(WHERE phase=0) AS "修改前",max(permission) FILTER(WHERE phase=1) AS "修改后"
FROM states GROUP BY firm_id,record_id,title,position,occurred_at,actor_name,action ORDER BY record_id,position DESC;

\if :has_account
\echo 【3】指定账号当前生效的业务角色
WITH target AS (SELECT * FROM app_user WHERE username=:'account' AND deleted_at IS NULL)
SELECT CASE WHEN NOT u.enabled THEN '账号停用' ELSE '启用' END AS "账号状态",
 coalesce(r.title,'无启用角色') AS "角色",
 CASE WHEN NOT u.enabled THEN '不可登录'
 WHEN NOT coalesce('intake'=ANY(string_to_array(r.menus,'、')),false) THEN '无页面'
 WHEN '编辑'=ANY(string_to_array(r.actions,'、')) AND coalesce(r."pageOps"->'intake' ? '编辑',true) THEN '可发起'
 ELSE '有页面，无编辑' END AS "受案权限"
FROM target u LEFT JOIN wf_business_members m ON m.firm_id=u.firm_id AND m.user_id=u.id
LEFT JOIN oa_business_role r ON r.firm_id=m.firm_id AND r.id=m.business_key ORDER BY r.title;

\echo 【4】该账号在角色编辑页的成员增减记录
SELECT r.title AS "角色",h.occurred_at AS "记录时间",h.actor_name AS "操作人",
  CASE WHEN u.id::text=ANY(string_to_array(h.after_values->>'members','、')) THEN '加入' ELSE '移出' END AS "成员变化"
FROM oa_document_history h JOIN oa_business_role r ON (r.firm_id,r.id)=(h.firm_id,h.record_id)
JOIN app_user u ON u.firm_id=h.firm_id AND u.username=:'account' AND u.deleted_at IS NULL
WHERE h.before_values ? 'menus' AND h.after_values ? 'menus'
AND (u.id::text=ANY(string_to_array(coalesce(h.before_values->>'members',''),'、')))
 <> (u.id::text=ANY(string_to_array(coalesce(h.after_values->>'members',''),'、')))
ORDER BY h.occurred_at DESC;

\echo 【5】人员管理中的角色变化，角色名称按当前名称显示
WITH changes AS (
 SELECT a.*,v.phase,v.info FROM configuration_audit a
 JOIN app_user u ON (u.firm_id,u.id)=(a.firm_id,a.target_id)
 CROSS JOIN LATERAL (VALUES (0,a.before_values),(1,a.after_values)) v(phase,info)
 WHERE u.username=:'account' AND u.deleted_at IS NULL AND a.action LIKE 'personnel.%'
 AND EXISTS(SELECT FROM unnest(ARRAY['直接分配的业务角色','取消的默认业务角色','审批与配置角色']) k
   WHERE (a.before_values->>k) IS DISTINCT FROM (a.after_values->>k))
)
SELECT to_char(c.recorded_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS') AS "北京时间",
 c.actor_name AS "操作人",CASE WHEN c.phase=0 THEN '修改前' ELSE '修改后' END AS "阶段",
 (SELECT string_agg(r.title,'、' ORDER BY r.id) FROM oa_business_role r WHERE r.firm_id=c.firm_id AND r.id=ANY(string_to_array(c.info->>'直接分配的业务角色','、'))) AS "直接角色",
 (SELECT string_agg(r.title,'、' ORDER BY r.id) FROM oa_business_role r WHERE r.firm_id=c.firm_id AND r.id=ANY(string_to_array(c.info->>'取消的默认业务角色','、'))) AS "排除角色",
 (SELECT string_agg(fr.name,'、' ORDER BY fr.id) FROM firm_role fr WHERE fr.firm_id=c.firm_id AND fr.id::text=ANY(string_to_array(c.info->>'审批与配置角色','、'))) AS "配置角色"
FROM changes c ORDER BY c.id DESC,c.phase;
\endif
ROLLBACK;
'@
$previousConsoleEncoding = [Console]::OutputEncoding
$previousPipeEncoding = $OutputEncoding
Push-Location -LiteralPath $DeploymentDir
try {
    $OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $sql | docker compose exec -T -e PGCLIENTENCODING=UTF8 database psql -Xq -U lexdesk -d lexdesk -P pager=off -v "account=$Account" -v "has_account=$hasAccount"
    if ($LASTEXITCODE -ne 0) { throw '核查未完成，请检查部署路径、Docker 服务和数据库版本。' }
    Write-Host '只读核查完成。历史为空或缺少快照时，不能据此判断过去是否授权，请对照升级前备份。'
} finally {
    [Console]::OutputEncoding = $previousConsoleEncoding
    $OutputEncoding = $previousPipeEncoding
    Pop-Location
}
