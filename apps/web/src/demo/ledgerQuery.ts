import { useState, useEffect } from 'react'
import { groups, pages, type Data, type Row, type Store } from './catalog'
import { ApiError, request } from './live'
import type { contractSummary } from '../domain/ledger'

function route(page: string) {
  const module = groups.find((group) => group.pages.some((item) => item.key === page))
  if (!module) throw Error('未找到台账页面')
  return module.id + '/pages/' + page
}

export async function exportLedger(page: string, criteria: Data, format = 'list') {
  const query = new URLSearchParams({ ...criteria, format })
  const file = await (await request(route(page) + '/export?' + query)).blob()
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = pages[page] + (format === 'summary' ? '汇总' : '') + '.xlsx'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function useLedgerPage(live: boolean, page: string, criteria: Data, store: Store) {
  const query = new URLSearchParams(criteria).toString()
  const key = page + '?' + query
  const [cursor, setCursor] = useState({ key, page: 1, size: 8 })
  const current = cursor.key === key ? cursor.page : 1
  const requestKey = JSON.stringify([key, current, cursor.size])
  const [result, setResult] = useState<{requestKey?: string; forbidden?: boolean; fund?:string;fundBalances?:Record<string,{held:number;paid:number;reserved:number;available:number}>; rows:Row[]; total:number; loading:boolean; error:string; current:number; summary?:ReturnType<typeof contractSummary>}>(
    { rows: [], total: 0, loading: true, error: '', current: 1 })
  useEffect(() => {
    if (!live) return
    const controller = new AbortController()
    setResult((r) => ({ ...r, loading: true, error: '' }))
    const timer = setTimeout(async () => {
      try {
        const response = await request(
          route(page) + '/list?' + query + '&current=' + current + '&pageSize=' + cursor.size,
          { signal: controller.signal },
        )
        const updated = await response.json()
        if (!controller.signal.aborted) setResult({ ...updated, requestKey, loading: false, error: '' })
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({
            rows: [], total: 0, current: 1, loading: false,
            forbidden: error instanceof ApiError && error.status === 403,
            error: (error as Error).message,
          })
        }
      }
    }, 120)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [live, page, query, current, cursor.size, store, requestKey])
  return {
    ...result,
    checkingAccess: live && !result.requestKey && result.loading,
    ready: !live || (result.requestKey === requestKey && !result.loading),
    pageSize: cursor.size,
    paginate: (page: number, size: number) => setCursor({ key, page, size }),
  }
}
