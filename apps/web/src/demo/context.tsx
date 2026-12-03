import { createContext, useContext } from 'react'
import type { Data, Row, Store } from './catalog'
import type { Command } from '../domain/workspace'
export interface Demo {
  s: Store
  p: Row
  page: string
  query: URLSearchParams
  go: (page: string, params?: Data) => void
  open: (row: Row) => void
  edit: (kind: string, row?: Row, defaults?: Data) => void
  act: (row: Row, action: string) => void
  firmName: string
  live: boolean
  refresh: () => Promise<void>
  commit: (fn: (draft: Store, person: Row) => void, success: string, command: Command) => Promise<boolean>
}
export const DemoContext = createContext<Demo>(null!)
export const useDemo = () => useContext(DemoContext)
export function download(name: string, contents: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + contents], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 500)
}
export function csv(name: string, rows: string[][]) {
  download(
    name + '.csv',
    rows
      .map((cells) =>
        cells
          .map(
            (v) =>
              '"' +
              String(v ?? '')
                .replace(/^[=+@-]/, '\u2019$&')
                .replace(/"/g, '""') +
              '"',
          )
          .join(','),
      )
      .join('\r\n'),
    'text/csv;charset=utf-8',
  )
}
