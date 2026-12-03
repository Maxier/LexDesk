import { DatePicker, type DatePickerProps } from 'antd'
import dayjs from 'dayjs'

const dateFormat = 'YYYY-MM-DD'

type DateFieldProps = Pick<DatePickerProps, 'id' | 'disabled' | 'onFocus' | 'onBlur' | 'ref'> & {
  value?: string
  onChange?: (value: string) => void
}

export function DateField({ value, onChange, ...fieldProps }: DateFieldProps) {
  const date = value ? dayjs(value) : null
  return <DatePicker
    {...fieldProps}
    format={dateFormat}
    value={date?.format(dateFormat) === value ? date : null}
    onChange={selected => onChange?.(selected?.format(dateFormat) ?? '')}
  />
}
