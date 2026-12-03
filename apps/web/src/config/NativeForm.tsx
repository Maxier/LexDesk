import { useEffect, useRef, useState, type RefObject } from 'react'
import { Alert, Form, Select } from 'antd'
import { StudioFrame, type FormSection, type StudioApi } from './StudioFrame'
import type { NativeDesign, Answers } from '../domain/applicationForm'

interface Props {
  design:NativeDesign
  readonly?:boolean
  value?:Answers
  onChange?:(value:Answers)=>void
  control?:RefObject<StudioApi | null>
}
export function NativeForm({design,readonly,value,onChange,control}:Props) {
  const own = useRef<StudioApi | null>(null)
  const api = control ?? own
  const previous = useRef<string | undefined>(undefined)
  const [error,setError] = useState('')
  const [sections,setSections] = useState<FormSection[]>([])
  const [active,setActive] = useState(0)
  const index = useRef<HTMLElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const jumpTarget = useRef<{section:number; scrollTop:number} | null>(null)
  useEffect(() => {
    const nav = index.current
    const body = nav?.closest('.ant-drawer-body, .ant-modal-wrap')
    const frame = host.current
    if (!nav || !body || !frame) return
    const sync = () => {
      const target = jumpTarget.current
      if (target && target.section < sections.length && Math.abs(body.scrollTop-target.scrollTop) < 2) {
        setActive(target.section)
        return
      }
      jumpTarget.current = null
      const top = body.getBoundingClientRect().top + nav.offsetHeight - frame.getBoundingClientRect().top + 10
      let next = 0
      for (let i = 1; i < sections.length && sections[i].top <= top; i++) next = i
      if (body.scrollTop > 0 && body.scrollTop + body.clientHeight >= body.scrollHeight - 2) next = sections.length - 1
      setActive(next)
    }
    sync()
    body.addEventListener('scroll',sync,{passive:true})
    return () => body.removeEventListener('scroll',sync)
  },[sections])
  function jump(i:number) {
    const nav = index.current
    const body = nav?.closest('.ant-drawer-body, .ant-modal-wrap')
    if (!nav || !body || !host.current || !sections[i]) return
    body.scrollTop += host.current.getBoundingClientRect().top + sections[i].top - body.getBoundingClientRect().top - nav.offsetHeight - 8
    jumpTarget.current = {section:i,scrollTop:body.scrollTop}
    setActive(i)
    api.current?.focusSection(i)
  }
  useEffect(() => {
    if (value && api.current && previous.current !== JSON.stringify(value)) api.current.set(value)
  }, [value,api])
  return <>
    {error && <Alert type="error" title={error} />}
    {sections.length > 1 && <nav className="form-section-index" aria-label="表单目录" ref={index}>
      <div className="form-section-links">{sections.map((section,i) =>
        <button type="button" key={i} aria-current={active === i ? 'location' : undefined} onClick={() => jump(i)}>{section.title}</button>
      )}</div>
      <div className="form-section-picker"><span>表单目录</span>
        <Select aria-label="跳转到表单分组" value={active} onChange={jump} variant="borderless"
          options={sections.map((section,i) => ({value:i,label:section.title}))}/>
      </div>
    </nav>}
    <div ref={host}><StudioFrame api={api} mode="form" design={design} value={value} readonly={readonly} onError={setError}
      onSections={setSections}
      onValues={data => { previous.current = JSON.stringify(data); onChange?.(data) }} />
    </div>
  </>
}
export function NativeFormItem({design,name}:{design:NativeDesign; name:string}) {
  const api = useRef<StudioApi | null>(null)
  const form = Form.useFormInstance()
  return <Form.Item name={name} validateTrigger={[]} rules={[{validator:async () => {
    if (!api.current) throw Error('请等待表单加载完成')
    const answers = await api.current.validate()
    if (JSON.stringify(form.getFieldValue(name)) !== JSON.stringify(answers)) form.setFieldValue(name,answers)
  }}]}>
    <NativeForm design={design} control={api} />
  </Form.Item>
}
