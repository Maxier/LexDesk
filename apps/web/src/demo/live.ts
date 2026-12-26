import type { CommandProgress } from '../domain/progress'
import type { Store } from './catalog'
import type { Command } from '../domain/workspace'
import type { SubmissionPlan } from '../domain/approvalPlan'

export interface LiveView {
  firmName: string
  store: Store
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}
export async function request(path: string, init: RequestInit = {}) {
  const response = await fetch('/api/oa/' + path, { ...init, cache: 'no-store' })
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}))
    throw new ApiError(
      detail.message || (response.status === 401 ? '登录已过期，请重新登录' : '服务暂不可用，请重试'),
      response.status,
    )
  }
  return response
}
export async function csrf() {
  const response = await fetch('/api/auth/csrf', { cache: 'no-store' })
  if (!response.ok) throw Error('获取请求凭据失败')
  return (await response.json()).token as string
}
export async function fetchWorkspace(signal?: AbortSignal): Promise<LiveView> {
  return (await request('workspace', { signal })).json()
}
export async function postCommand(module: string, requestId: string, command: Command) {
  const response=await request(module + '/commands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': await csrf() },
    body: JSON.stringify({ requestId, command }),
  })
  return response.status===202 ? await response.json() as CommandProgress : undefined
}
export async function commandProgress(module:string,id:string):Promise<CommandProgress> {
  return (await request(module+'/commands/'+encodeURIComponent(id))).json()
}
export async function previewApproval(module:string, command:Command):Promise<SubmissionPlan | null> {
  const response = await request(module+'/commands/approval-preview',{
    method:'POST', headers:{'Content-Type':'application/json','X-CSRF-TOKEN':await csrf()},
    body:JSON.stringify(command),
  })
  return (await response.json()).plan
}
export async function uploadFile(file: File): Promise<string> {
  if (file.size > 512 * 1024 * 1024) throw Error('附件大小不能超过 512 MB')
  const data = new FormData()
  data.append('file', file)
  return (
    await (
      await request('attachments', {
        method: 'POST',
        headers: { 'X-CSRF-TOKEN': await csrf() },
        body: data,
      })
    ).json()
  ).key
}
export interface ImportRow {
  rowNo: number; entryType: string; originalNo: string; title: string; amount: string
  caseReference: string; expected: string; error: string; recordId?: string
  caseFields?: Record<string,string>
}
export interface ImportBatch {
  id: string; fileName: string; committedAt: string | null; rows: ImportRow[]
}
export interface ImportBatchSummary {
  id: string; fileName: string; committedAt: string | null; createdAt: string; rowCount: number; errorCount: number
}
export async function recentImports(): Promise<ImportBatchSummary[]> {
  return (await request('settings/import-batches')).json()
}
export async function getImportBatch(id: string): Promise<ImportBatch> {
  return (await request('settings/import-batches/' + id)).json()
}
export async function previewLedger(file: File, casesOnly = false): Promise<ImportBatch> {
  const data = new FormData()
  data.append('file', file)
  return (await request('settings/import-batches' + (casesOnly ? '?casesOnly=true' : ''), {
    method: 'POST', headers: { 'X-CSRF-TOKEN': await csrf() }, body: data,
  })).json()
}
export async function confirmLedger(id: string): Promise<ImportBatch> {
  return (await request('settings/import-batches/' + id + '/confirm', {
    method: 'POST', headers: { 'X-CSRF-TOKEN': await csrf() },
  })).json()
}
export async function loanFiles(id: string): Promise<{ attachmentId: string; fileName: string; documentTitle: string }[]> {
  return (await request('archives/loans/' + encodeURIComponent(id) + '/files')).json()
}
export async function downloadFile(key: string, loan?: string) {
  const prefix = loan ? 'archives/loans/' + encodeURIComponent(loan) + '/files/' : 'attachments/'
  return (await request(prefix + encodeURIComponent(key.split('~').at(-1)!))).blob()
}

export async function fetchReport(
  page: string,
  range: string[],
  team: string,
  type: string,
): Promise<Record<string, import('../domain/reports').Line[]>> {
  const params = new URLSearchParams({ from: range[0], to: range[1], team, type })
  return (await request('reports/pages/' + page + '?' + params)).json()
}
