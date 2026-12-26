import { Button, Form, Input, InputNumber, Select, type InputRef } from 'antd'
import { useRef } from 'react'
import { day } from '../domain/format'
import { defaultNumberConfig, formatNumber, numberRuleError, type NumberConfig } from '../domain/numbering'
import './numberRuleEditor.css'

const tokens = ['年份', '律所前缀', '业务代字', '流水号']
const field = (key: keyof NumberConfig) => ['numberConfig', key]

export function NumberRuleEditor({ type, scope }: { type: string; scope: string }) {
  const form = Form.useFormInstance()
  const patternInput = useRef<InputRef>(null)
  const config: NumberConfig = Form.useWatch('numberConfig', form) ?? form.getFieldValue('numberConfig')
    ?? defaultNumberConfig(type, scope)
  const prefix = String(Form.useWatch('value', form) ?? form.getFieldValue('value') ?? '').trim()
  const effective = Form.useWatch('effective', form) || form.getFieldValue('effective')
  const year = (effective > day() ? effective : day()).slice(0, 4)
  const issue = numberRuleError(prefix, config)
  const defaultPattern = defaultNumberConfig(type, scope).pattern
  const patternWithCode = defaultPattern.includes('{业务代字}') ? defaultPattern
    : defaultPattern.replace('{律所前缀}', '{律所前缀}{业务代字}')

  function changePattern(pattern: string, cursor: number) {
    form.setFieldValue(field('pattern'), pattern)
    patternInput.current?.focus()
    requestAnimationFrame(() => patternInput.current?.input?.setSelectionRange(cursor, cursor))
  }
  function insertToken(label: string) {
    const input = patternInput.current?.input
    if (!input) return
    const token = '{' + label + '}'
    const at = input.value.indexOf(token)
    if (at >= 0) {
      // Select an existing token so it can be moved without introducing a duplicate.
      input.focus()
      input.setSelectionRange(at, at + token.length)
      return
    }
    const start = input.selectionStart ?? input.value.length
    changePattern(input.value.slice(0, start) + token + input.value.slice(input.selectionEnd ?? start), start + token.length)
  }
  function restorePattern() {
    const pattern = config.code ? patternWithCode : defaultPattern
    changePattern(pattern, pattern.length)
  }

  return <div className="number-rule-editor field-wide record-form-grid">
    <Form.Item name="value" label="编号前缀" rules={[{ required: true, whitespace: true, message: '请填写编号前缀' }]}>
      <Input maxLength={48} placeholder="填写前缀，如明律" allowClear />
    </Form.Item>
    <Form.Item name={field('code')} label="业务代字">
      <Input maxLength={24} placeholder="选填，如民代" allowClear onChange={event => {
        if (event.target.value && config.pattern === defaultPattern && defaultPattern !== patternWithCode)
          form.setFieldValue(field('pattern'), patternWithCode)
      }} />
    </Form.Item>
    <Form.Item name={field('yearFormat')} label="年份格式">
      <Select options={[{ value: 'YYYY', label: '四位年份（' + year + '）' }, { value: 'YY', label: '两位年份（' + year.slice(-2) + '）' }]} />
    </Form.Item>
    <Form.Item name={field('reset')} label="重置周期">
      <Select options={[{ value: 'yearly', label: '每年重置' }, { value: 'continuous', label: '跨年连续' }]} />
    </Form.Item>
    <Form.Item name={field('width')} label="流水号位数"
      rules={[{ required: true, type: 'integer', min: 1, max: 10, message: '位数须为 1 到 10 的整数' }]}>
      <InputNumber step={1} placeholder="1 到 10" />
    </Form.Item>
    <Form.Item name={field('start')} label="起始流水号"
      rules={[{ required: true, type: 'integer', min: 1, max: 999999999, message: '请填写 1 到 999999999 的整数' }]}>
      <InputNumber step={1} placeholder="从 1 开始" />
    </Form.Item>
    <Form.Item className="field-wide" name={field('pattern')} label="编号格式" required
      dependencies={['value', field('code'), field('yearFormat'), field('reset'), field('width'), field('start')]}
      rules={[{ validator: async () => {
        const error = numberRuleError(form.getFieldValue('value'), form.getFieldValue('numberConfig'))
        if (error) throw Error(error)
      }}]}
      extra={<div className="number-rule-tokens">
        <span>插入或选中</span>
        {tokens.map(label => <Button key={label} size="small" onClick={() => insertToken(label)}>{label}</Button>)}
        <Button size="small" type="link" onClick={restorePattern}>恢复默认格式</Button>
      </div>}>
      <Input ref={patternInput} maxLength={96} placeholder="组合编号字段，可直接输入括号和分隔符" />
    </Form.Item>
    <div className="field-wide number-rule-result">
      <span>编号预览</span>
      <output className="number-rule-preview" aria-live="polite" data-invalid={!!issue}>
        {!prefix ? '填写编号前缀后预览' : issue || formatNumber(prefix, config, year)}
      </output>
      <span>预览使用起始流水号，正式取号会跳过已用编号。</span>
    </div>
  </div>
}

export function FeeRuleEditor({ type }: { type: string }) {
  return type === '首函押金'
    ? <Form.Item className="field-wide" name="value" label="首函押金（元）" extra="首次开函时核验。免收请填 0。"
        rules={[{ required: true, message: '请填写首函押金' },
          { pattern: /^\d{1,12}(\.\d{1,2})?$/, message: '请填写非负金额，整数最多 12 位，小数最多 2 位' }]}>
        <InputNumber stringMode controls={false} step="0.01" placeholder="0.00" suffix="元" style={{ width: '100%' }} />
      </Form.Item>
    : <Form.Item className="field-wide" name="value" label="收费标准" extra="受案时自动带入收费依据。"
        rules={[{ required: true, whitespace: true, message: '请填写收费标准' }]}>
        <Input.TextArea rows={3} placeholder="填写本所收费标准或适用的收费指引名称" />
      </Form.Item>
}
