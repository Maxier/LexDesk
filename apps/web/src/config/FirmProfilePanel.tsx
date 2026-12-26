import { useEffect, useState } from 'react'
import { BankOutlined, FileWordOutlined, NumberOutlined, SaveOutlined, UploadOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Form, Input, Select, Space, Tabs, Upload } from 'antd'
import { FirmGuide, FirmRules } from './FirmSetup'
import { hasFirmName, ruleExample } from '../domain/firmIdentity'
import { activeRule } from '../domain/model'
import { useDemo } from '../demo/context'
import { ApiError, csrf, request } from '../demo/live'
import type { FirmProfile } from '../domain/catalog'
import { day } from '../domain/format'
import { aidLetter, civilLetter, criminalLetter } from '../domain/officeLetter'
import { calculatorRegion, regionLabels } from '../tools/calculators'
import './firmProfile.css'

type Fields = Required<Omit<FirmProfile, 'templates' | 'revision'>>
const templates = { civil: civilLetter, criminal: criminalLetter, aid: aidLetter }
type Changes = Partial<Record<keyof typeof templates, File | 'reset'>>
const provinces = [
  '北京市', '天津市', '河北省', '山西省', '内蒙古自治区', '辽宁省', '吉林省', '黑龙江省', '上海市', '江苏省',
  '浙江省', '安徽省', '福建省', '江西省', '山东省', '河南省', '湖北省', '湖南省', '广东省', '广西壮族自治区',
  '海南省', '重庆市', '四川省', '贵州省', '云南省', '西藏自治区', '陕西省', '甘肃省', '青海省', '宁夏回族自治区',
  '新疆维吾尔自治区', '台湾省', '香港特别行政区', '澳门特别行政区',
]
const regions = [
  { value: 'auto', label: '按所在省市自动匹配' },
  { value: 'general', label: '通用' },
  { value: 'hubei', label: '湖北' },
  { value: 'yichang', label: '湖北 · 宜昌' },
]
const endpoint = 'settings/firm-profile'

export default function FirmProfilePanel({permissions}: {permissions?: string[]}) {
  const { s, live, firmName, refresh, commit, query, go } = useDemo()
  const section = query.get('section') || 'profile'
  const focus = query.get('focus')
  function navigate(next:string, target?:string) {
    if (busy) return
    if (base !== undefined) {
      void message.warning('请先保存或取消律所资料的修改')
      return
    }
    go('firmProfile',{section:next,...(target ? {focus:target} : {})})
  }
  useEffect(()=>{
    const id=requestAnimationFrame(()=>{
      const target=focus && document.getElementById(focus)
      if (target && target.closest('.firm-settings')) {
        target.scrollIntoView({ block:'center' })
        target.focus({preventScroll:true})
      } else document.querySelector('.firm-settings')?.scrollIntoView({block:'nearest'})
    })
    return ()=>cancelAnimationFrame(id)
  },[section,focus])
  const { message } = App.useApp()
  const [form] = Form.useForm<Fields>()
  const profile = s.firmProfile
  const revision = profile?.revision ?? 0
  const initial: Fields = {
    name: hasFirmName(profile?.name || firmName) ? (profile?.name || firmName) : '', shortName: profile?.shortName || '',
    province: profile?.province || '', city: profile?.city || '',
    address: profile?.address || '', aidCourt: profile?.aidCourt || '',
    numberPrefix: profile?.numberPrefix || '律', calculatorRegion: profile?.calculatorRegion || 'auto',
  }
  // The workspace may refresh on window focus while an administrator is editing.
  const [base, setBase] = useState<number>()
  const [changes, setChanges] = useState<Changes>({})
  const [busy, setBusy] = useState<'save' | 'refresh'>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<'conflict' | 'saved'>()
  const conflict = notice === 'conflict' || (base !== undefined && base !== revision)
  const locked = !!busy || conflict || !!notice
  const year = day().slice(0, 4)
  const civil = activeRule(s,'案号','民事受案',true)?.data
  const criminal = activeRule(s,'函号','刑事公函',true)?.data
  const prefix = (Form.useWatch('numberPrefix', form) ?? initial.numberPrefix).trim()
  const province = Form.useWatch('province', form) ?? initial.province
  const city = Form.useWatch('city', form) ?? initial.city
  const selected = Form.useWatch('calculatorRegion', form) ?? initial.calculatorRegion
  const region = calculatorRegion({ province, city, calculatorRegion: selected })

  useEffect(() => {
    if (base === undefined) form.resetFields()
  }, [base, revision, form])

  function discard() {
    setBase(undefined)
    setChanges({})
    setNotice(undefined)
    setError('')
  }
  async function reload() {
    if (busy) return
    setBusy('refresh')
    try {
      if (live) await refresh()
      discard()
    } catch {
      setError('刷新失败，请检查网络后重试。')
    } finally {
      setBusy(undefined)
    }
  }
  function changeTemplate(key: keyof typeof templates, next?: File | 'reset') {
    const updated = { ...changes }
    if (next) updated[key] = next
    else delete updated[key]
    setChanges(updated)
    setBase(Object.keys(updated).length || form.isFieldsTouched() ? revision : undefined)
    setError('')
  }
  async function save(values: Fields) {
    if (locked || (base === undefined && revision !== 0)) return
    const expected = base ?? 0
    const fields = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, (value || '').trim()]),
    ) as Fields
    setBusy('save')
    setError('')
    try {
      if (!live) {
        const ok = await commit(draft => {
          if ((draft.firmProfile?.revision ?? 0) !== expected) throw Error('律所资料已更新，请刷新后再修改')
          draft.firmProfile = { ...draft.firmProfile, ...fields, revision: expected + 1 }
        }, '已保存律所基础信息', { type: 'save', kind: 'firmProfile' })
        if (ok) discard()
        return
      }
      const body = new FormData()
      body.append('revision', String(expected))
      for (const [key, value] of Object.entries(fields)) body.append(key, value)
      for (const [key, file] of Object.entries(changes)) {
        if (file === 'reset') body.append('reset', key)
        else if (file) body.append(key, file)
      }
      await request(endpoint, { method: 'POST', headers: { 'X-CSRF-TOKEN': await csrf() }, body })
      try {
        await refresh()
      } catch {
        setNotice('saved')
        return
      }
      discard()
      void message.success('已保存律所基础信息')
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setNotice('conflict')
      else setError((e as Error).message || '保存失败，请重试。')
    } finally {
      setBusy(undefined)
    }
  }

  return <div className="firm-settings">
    <Tabs activeKey={section} onChange={navigate} items={[
      {key:'profile',label:'律所资料与模板'},
      {key:'rules',label:'编号与收费'},
      {key:'guide',label:'首次使用引导'},
    ]}/>
    {section==='guide' && <FirmGuide navigate={navigate} permissions={permissions}/>}
    {section==='rules' && <FirmRules navigate={navigate}/>}
    <div hidden={section==='guide' || section==='rules'}>
    <Form form={form} className="firm-profile" layout="vertical" initialValues={initial}
    onFinish={save} scrollToFirstError disabled={locked}
    onValuesChange={() => { setBase(revision); setError('') }}>
    <div className="firm-profile-grid">
      <Card className="settings-panel" title={<Space><BankOutlined />律所资料</Space>}>
        {!initial.name && <Alert showIcon type="warning" title="请先填写真实的律所全称，再提交模板开函。"/>}
        <Form.Item name="name" label="律所全称" rules={[
          { required: true, whitespace: true, message: '请填写律所全称' },
          { validator:(_,value)=>!value?.trim() || hasFirmName(value) ? Promise.resolve() : Promise.reject(Error('请填写实际律所全称')) },
        ]}>
          <Input maxLength={80} placeholder="用于工作台和公函抬头、落款" />
        </Form.Item>
        <Form.Item name="shortName" label="律所简称">
          <Input maxLength={32} placeholder="选填，显示在工作台导航栏" />
        </Form.Item>
        <div className="firm-profile-area">
          <Form.Item name="province" label="所在省份" normalize={value => value || ''}
            getValueProps={value => ({ value: value || undefined })}>
            <Select allowClear showSearch placeholder="选择省份"
              options={provinces.map(value => ({ value, label: value }))} />
          </Form.Item>
          <Form.Item name="city" label="所在城市">
            <Input maxLength={32} placeholder="输入城市名称" />
          </Form.Item>
        </div>
        <Form.Item name="calculatorRegion" label="办案计算标准" extra={
          <span>当前采用{regionLabels[region]}标准。{region === 'general'
            ? '地方项目可在「业务规则与模板」中配置。'
            : '含工伤、交通赔偿' + (region === 'yichang' ? '和宜昌仲裁费。' : '。')}</span>}>
          <Select options={regions} />
        </Form.Item>
        <Form.Item name="address" label="送达地址">
          <Input maxLength={200} placeholder="选填，自动填入公函" />
        </Form.Item>
        <Form.Item name="aidCourt" label="法律帮助默认法院"
          rules={[{ pattern: /法院/, message: '请填写包含“法院”的单位全称' }]}>
          <Input allowClear maxLength={200} placeholder="选填，开函时可以修改" />
        </Form.Item>
      </Card>

      <div className="firm-profile-stack">
        <Card className="settings-panel" title={<Space><NumberOutlined />编号规则</Space>}>
          <Form.Item name="numberPrefix" label="编号前缀" rules={[
            { required: true, message: '请填写编号前缀' },
            { pattern: /^[\u4e00-\u9fffA-Za-z0-9]{1,24}$/, message: '请输入 1 至 24 个汉字、英文字母或数字' },
          ]}>
            <Input maxLength={24} placeholder="未单独设置编号规则时使用" />
          </Form.Item>
          <div className="firm-profile-preview" aria-live="polite">
            <span>民事受案</span><span>{civil
              ? ruleExample('案号',civil.value,year,'民事受案',civil.parameters)
              : <>（{year}）<b>{prefix || '…'}</b>民代字第001号</>}</span>
            <span>刑事公函</span><span>{criminal
              ? ruleExample('函号',criminal.value,year,'刑事公函',criminal.parameters)
              : <><b>{prefix || '…'}</b>刑字（{year}）第001号</>}</span>
          </div>
          <p className="firm-rule-note">示例按起始流水号展示。已在「编号与收费」单独设置并生效的类型，沿用各自的规则，不受此处前缀影响。</p>
        </Card>

        <Card id="firm-templates" className="settings-panel" title={<Space><FileWordOutlined />公函模板</Space>}>
          <p className="firm-profile-note">{live ? '请上传 .docx 模板，每份不超过 5 MB。保存后统一生效。' : '演示模式使用内置模板，正式登录后可下载和替换。'}</p>
          {(Object.keys(templates) as (keyof typeof templates)[]).map(key => {
            const current = profile?.templates?.[key]
            const pending = changes[key]
            const url = '/api/oa/' + endpoint + '/templates/' + key
            return <div className="firm-profile-template" key={key}>
              <div className="firm-profile-filename">
                <strong>{templates[key]}</strong>
                {pending ? <span className="pending">{pending === 'reset' ? '待恢复内置模板' : '待上传 · ' + pending.name}</span>
                  : current && live ? <a href={url} title={current} download>{current}</a>
                  : <span>内置模板</span>}
              </div>
              {live && <Space size={4} wrap>
                <Button type="link" size="small" href={url + '?standard=true'} download>下载范本</Button>
                {pending ? <Button size="small" type="text" onClick={() => changeTemplate(key)}>撤销</Button>
                  : current && <Button size="small" type="text" onClick={() => changeTemplate(key, 'reset')}>恢复内置</Button>}
                <Upload accept=".docx" showUploadList={false} disabled={locked}
                  beforeUpload={file => {
                    if (!/\.docx$/i.test(file.name) || file.name.length < 6 || file.size === 0 || file.size > 5 * 1024 * 1024)
                      void message.error('请选择不超过 5 MB 的非空 .docx 文件')
                    else if (file.name.length > 150) void message.error('文件名不能超过 150 个字符')
                    else changeTemplate(key, file)
                    return Upload.LIST_IGNORE
                  }}>
                  <Button size="small" icon={<UploadOutlined />} aria-label={'上传' + templates[key]}>{current || pending ? '替换' : '上传'}</Button>
                </Upload>
              </Space>}
            </div>
          })}
          <details className="firm-profile-help">
            <summary>模板占位符说明</summary>
            <p>请在正文中保留下列必填占位符，系统会在审批通过时填充。请勿添加外部链接、宏或嵌入对象。</p>
            <div>{Object.entries({ firmName: '律所全称', number: '公函编号', recipient: '收件单位', body: '正文', date: '日期', phone: '律师电话' })
              .map(([key, label]) => <span key={key}>{label} <code>{'{{' + key + '}}'}</code></span>)}</div>
            <p>送达地址 <code>{'{{address}}'}</code> 和第二位律师电话 <code>{'{{phone2}}'}</code> 选填，请各自独立成段。没有对应内容时会移除该段。</p>
          </details>
        </Card>
      </div>
    </div>
    {error && <Alert type="error" showIcon title={error} />}
    {(notice || conflict) && <Alert type="warning" showIcon
      title={notice === 'saved' ? '已保存，但工作台未能刷新。请重新加载，无需再次提交。' : '其他人已更新律所资料。请先核对未保存的内容，再载入最新配置。'}
      action={<Button disabled={!!busy} loading={busy === 'refresh'} onClick={reload}>
        {notice === 'saved' ? '重新加载' : '放弃更改并刷新'}
      </Button>} />}
    <div className="firm-profile-footer">
      <span>变更仅影响新生成的编号和公函，已签发的文书保持原样。</span>
      <Space>
        <Button disabled={locked || base === undefined} onClick={discard}>取消更改</Button>
        <Button disabled={locked || (base === undefined && revision !== 0)} loading={busy === 'save'} type="primary" htmlType="submit" icon={<SaveOutlined />}>保存设置</Button>
      </Space>
    </div>
    </Form>
    </div>
  </div>
}
