import { NativeFormItem } from './NativeForm'
import { DateField } from '../DateField'
import { Fragment, type ReactNode } from 'react'
import { Col, Row, Form, Input, Select } from 'antd'
import type { FormField, FormLayout, NativeDesign } from '../domain/applicationForm'

interface LayoutProps {
  designer?: NativeDesign | null
  fields: FormField[]
  layout?: FormLayout | null
}

export function LayoutFields({ fields, layout, render }: LayoutProps & { render: (field: FormField) => ReactNode }) {
  const lookup = new Map(fields.map(field => [field.key, field]))
  function draw(items: FormLayout): ReactNode {
    return items.map((item, index) => {
      if (typeof item === 'string') {
        const field = lookup.get(item)
        return field && <Fragment key={item}>{render(field)}</Fragment>
      }
      return <Row key={'row-' + index} gutter={16} className="application-form-row">
        {item.columns.map((column, i) => <Col xs={24} sm={column.span} key={i}>{draw(column.items)}</Col>)}
      </Row>
    })
  }
  return <>{draw(layout ?? fields.map(field => field.key))}</>
}

export function FormFields({ fields, layout, group, designer }: LayoutProps & { group?: string }) {
  if (designer) return <NativeFormItem name={group ?? '$native'} design={designer} />
  return <LayoutFields fields={fields} layout={layout} render={f => (
    <Form.Item
      key={f.key}
      name={group ? [group, f.key] : f.key}
      label={f.label}
      rules={[
        { required: f.required, whitespace: true, message: '请填写' + f.label },
        ...(f.kind === 'amount'
          ? [{ pattern: /^\d{1,12}(\.\d{1,2})?$/, message: '请输入非负金额，最多两位小数' }]
          : []),
        ...(f.kind === 'number'
          ? [{ pattern: /^-?\d{1,15}(\.\d{1,8})?$/, message: '请输入有效数值' }]
          : []),
      ]}
    >
      {f.kind === 'select' || f.kind === 'category' ? (
        <Select
          allowClear
          placeholder="请选择"
          options={f.options?.map((value) => ({ value, label: value }))}
        />
      ) : f.kind === 'textarea' ? (
        <Input.TextArea maxLength={8000} autoSize={{ minRows: 3, maxRows: 8 }} />
      ) : f.kind === 'date' ? (
        <DateField />
      ) : (
        <Input
          inputMode={['number', 'amount'].includes(f.kind) ? 'decimal' : undefined}
          maxLength={500}
        />
      )}
    </Form.Item>
  )} />
}
