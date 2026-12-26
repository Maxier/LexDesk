import { useEffect, useState } from 'react'
import { CheckCircleFilled, RightOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Progress, Space, Tag } from 'antd'
import { useDemo } from '../demo/context'
import { loadSeals } from '../demo/sealLibraryApi'
import { access, activeRule, allowed, of, rule } from '../domain/model'
import type { Data } from '../domain/catalog'
import { intakeScopes, isNumberRule, isSpecialNumber, parseNumberConfig } from '../domain/numbering'
import { buttons } from '../domain/operations'
import { day, money } from '../domain/format'
import { ruleExample } from '../domain/firmIdentity'
import { numbers, fees, setupProgress } from '../domain/firmSetup'

type Section = 'profile' | 'guide' | 'rules'
type Props = { navigate: (section:Section, focus?:string) => void }

export function FirmGuide({navigate,permissions}: Props & {permissions?: string[]}) {
  const {s,p,live,go} = useDemo()
  const menus = access(s,p).menus
  const {checks,missing,teamOnly,members,done,total} = setupProgress(s,menus.has('flows'))
  const editFlows = !live || permissions?.includes('flows.edit')
  const publishFlows = !live || permissions?.includes('flows.publish')
  const flowStatus = !menus.has('flows') ? '当前账号无法查看全所的流程状态。' :
    (missing.length?'尚未启用 · '+missing.join('、')+'。':'')+
    (teamOnly.length?'仅指定团队启用 · '+teamOnly.join('、')+'，无团队的申请暂不能提交。':'')+
    (!missing.length && !teamOnly.length?'已全所启用受案、开函、用章流程。':'')
  const seeSeals = live && menus.has('sealLibrary')
  const [sealInfo,setSealInfo] = useState('正在检查已启用的印章…')
  const [hasSeal,setHasSeal] = useState(false)
  useEffect(()=>{
    if (!seeSeals) return
    const controller=new AbortController()
    loadSeals(undefined,controller.signal).then(list=>{
      const enabled=list.filter(row=>row.enabled)
      setHasSeal(!!enabled.length)
      setSealInfo(enabled.length
        ? '已启用 '+enabled.length+' 枚印章。'+(enabled.some(row=>row.opinionDefault)?'已指定意见书用章。':'如需自动盖章，请指定意见书用章。')
        : '尚未启用印章。只办理线下用印时可跳过。')
    }).catch(()=>{ if (!controller.signal.aborted) setSealInfo('无法读取印章状态，请进入印章维护核对。') })
    return ()=>controller.abort()
  },[seeSeals])
  const targets = (page:string,label:string) => menus.has(page)
    ? <Button onClick={()=>go(page,{fromSetup:'1'})}>{label}</Button> : null
  const templates=Object.keys(s.firmProfile?.templates || {}).length
  const steps = [
    {title:'律所基本资料', ready:checks[0], text:checks[0] ? s.firmProfile!.name : '填写真实全称，核对简称、地区、送达地址和法律帮助默认法院。',
      action:<Button type={checks[0]?'default':'primary'} onClick={()=>navigate('profile','name')}>填写资料</Button>},
    {title:'业务编号', ready:checks[1], text:'受案与公函默认前缀为“'+(s.firmProfile?.numberPrefix||'律')+'”，可按类型单独设置。'+
      (checks[1]?'其他案号、函号与档号已有全所规则。':'待配置全所规则 · '+numbers.filter(([type])=>!rule(s,type).trim()).map(([type])=>type).join('、')),
      action:<Button onClick={()=>navigate('rules','firm-numbers')}>管理编号</Button>},
    {title:'公函模板', ready:true, text:'民事、刑事、法律帮助三种格式可直接使用。当前使用 '+(3-templates)+' 份内置模板、'+templates+' 份自定义模板。',
      action:<Button onClick={()=>navigate('profile','firm-templates')}>查看模板</Button>},
    {title:'印章管理', ready:hasSeal, optional:true, text:seeSeals ? sealInfo : '需要图片盖章时，请有印章维护权限的管理员上传并启用印章。',
      action:seeSeals && targets('sealLibrary','印章维护')},
    {title:'首函押金与收费标准', ready:checks[3], text:checks[3] ? '首函押金 '+money(rule(s,'首函押金'))+' 元，已配置全所收费标准。'
      : '请核对首函押金和受案收费依据。免收押金时，将金额设为 0 并发布。',
      action:<Button onClick={()=>navigate('rules','firm-fees')}>配置收费</Button>},
    {title:'人员、角色与审批流程', ready:checks[4],
      text:'具有有效角色的账号 '+members+' 个。'+(members<2?'请添加其他经办或审批人员。':'')+
        flowStatus+(editFlows && publishFlows && menus.has('flows')?'请核对审批人，其他流程按需启用。':'请由有相应权限的流程管理员核对并发布。'),
      action:<Space wrap>{targets('people','人员管理')}{targets('roles','角色管理')}
        {(editFlows || publishFlows) && targets('flows',editFlows?'流程配置':'查看流程')}</Space>},
  ]
  return <Card className="firm-guide settings-panel">
    <div className="firm-guide-head">
      <div><h2>{done===total?'基础配置已就绪':'完成律所启用设置'}</h2>
        <p>按实际配置自动更新进度。印章可选，随时可从律所基础信息继续。</p></div>
      <div className="firm-progress"><strong>已就绪 {done} / {total}</strong>
        <Progress percent={Math.round(done/total*100)} showInfo={false} /></div>
    </div>
    {steps.map(({title,text,ready,action,optional},i)=>
      <div key={title} className="firm-guide-step">
        {ready ? <CheckCircleFilled className="firm-ready" aria-label="已就绪"/> : <span className="firm-step-index">{i+1}</span>}
        <div><h3>{title} {optional && <Tag>可选</Tag>}</h3><p>{text}</p></div>
        <div className="firm-step-actions">{action}</div>
      </div>)}
    <div className="firm-guide-end"><Button type="link" onClick={()=>go('home')}>返回工作台 <RightOutlined/></Button></div>
  </Card>
}

export function FirmRules({navigate}:Props) {
  const {s,p,edit,act,go}=useDemo()
  const year=day().slice(0,4)
  const prefix=s.firmProfile?.numberPrefix || '律'
  const canWrite=allowed(s,p,'rules','配置') && allowed(s,p,'rules','编辑')
  const all=of(s,'rules')
  function item([type,help]:string[], scope='全所') {
    const special = isSpecialNumber(type,scope)
    const title = special ? scope : type
    const current = activeRule(s,type,scope,true)?.data
    const scoped=all.filter(r=>r.data.type===type && (r.data.applies || '全所')===scope)
    const drafts=scoped.filter(r=>r.status==='草稿')
    const future=scoped.filter(r=>r.status==='已生效' && r.data.effective>day())
    const example=(data:Data)=>type==='首函押金' ? money(data.value)+' 元'
      : ruleExample(type,data.value,(data.effective>day()?data.effective.slice(0,4):year),scope,data.parameters)
    const defaults = {type,title:title+'规则',value:current?.value || (special?prefix:''),applies:scope,
      parameters:current?.parameters || '',effective:day()}
    const config = current && isNumberRule(type) ? parseNumberConfig(type,scope,current.parameters) : undefined
    return <div key={title} className="firm-rule-row" data-rule={title}>
      <div className="firm-rule-main">
        <div className="firm-rule-info"><h3>{!special && type==='案号' ? '其他案件' : !special && type==='函号' ? '普通函件与用印' : title}</h3><p>{help}</p>
          <div className="firm-current">
            <span>{current ? example(current) : special ? example(defaults) : '尚未设置全所规则'}</span>
            {special && !current && <span className="firm-rule-meta">沿用律所前缀</span>}
            {config && <span className="firm-rule-meta">流水号至少 {config.width} 位 · {config.reset==='yearly'?'每年重置':'跨年连续'}</span>}
          </div>
        </div>
        {canWrite && !drafts.length && <Button onClick={()=>edit('rules',undefined,defaults)}>
          {current?'新增版本':'设置'+title}</Button>}
      </div>
      {future.map(r=><p key={r.id}>{r.data.effective} 生效 · {example(r.data)}</p>)}
      {drafts.map(r=>{
        const ops=buttons(s,p,r,'rules')
        return <div key={r.id} className="firm-draft">
          <span><Tag color="gold">草稿</Tag>{example(r.data)} · {r.data.effective} 生效</span>
          <Space wrap>{ops.includes('编辑') && <Button size="small" onClick={()=>edit('rules',r)}>编辑草稿</Button>}
            {ops.includes('发布版本') && <Button type="primary" size="small" onClick={()=>act(r,'发布版本')}>发布版本</Button>}</Space>
        </div>
      })}
    </div>
  }
  return <div className="firm-rules">
    <Alert showIcon type="info" title={canWrite?'保存后请发布版本，规则从生效日起使用。预览按起始流水号展示，实际取号会跳过全所已用号码。':'当前账号可查看配置，请由具有业务规则配置权限的管理员发布规则。'}/>
    <Card id="firm-numbers" className="settings-panel" title="案号" extra={<Button type="link" onClick={()=>navigate('profile','numberPrefix')}>默认前缀 · {prefix}</Button>}>
      {intakeScopes.map(scope=>item(['案号','受案时取号，审批通过后沿用为所内案号。'],scope))}
      {item(numbers[0])}
    </Card>
    <Card className="settings-panel" title="函号">
      {item(['函号','自动生成民事公函时取号。'],'民事公函')}
      {item(['函号','刑事公函与法律帮助公函共用此号段。'],'刑事公函')}
      {item(numbers[1])}
      <p className="firm-rule-note">介绍信、调查专用证明、合同审查意见书分别使用独立编号，如介〔{year}〕0001号、证〔{year}〕0001号、审意〔{year}〕0001号。</p>
    </Card>
    <Card className="settings-panel" title="卷宗编号">{item(numbers[2])}</Card>
    <Card id="firm-fees" className="settings-panel" title="收费规则">{fees.map(row=>item(row))}</Card>
    {access(s,p).menus.has('rules') && <div className="firm-guide-end">
      <Button onClick={()=>go('rules',{fromSetup:'1'})}>管理分类型规则及历史版本 <RightOutlined/></Button>
    </div>}
  </div>
}
