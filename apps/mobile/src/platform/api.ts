import type { CommandProgress } from '../../../web/src/domain/progress'
import type { ApprovalTrace } from '../../../web/src/domain/approvalPlan'
import { apiBase } from './config'
import type { OpinionPreview } from '../../../web/src/domain/opinion'
import type { Store } from '../../../web/src/domain/catalog'
import type { Command } from '../../../web/src/domain/workspace'

export interface Workspace {
  firmName: string
  store: Store
}

export interface Profile {
  phone: string
  revision: number
  appearance?: string | null
  id: string
  displayName: string
  avatar?: string
  teams: string[]
  permissions: string[]
}

export interface Puzzle {
  challengeId: string
  background: string
  piece: string
  width: number
  height: number
  pieceSize: number
  y: number
}

interface ErrorBody {
  code?: string
  message?: string
  puzzleRequired?: boolean
}

export class ApiError extends Error {
  constructor(public status: number, public detail: ErrorBody = {}, fallback = '请求失败，请稍后重试') {
    super(detail.message || (status === 401 ? '登录已过期，请重新登录' : fallback))
  }
}

const cookies = new Map<string, string>()
const loginPath = '/api/auth/login'

// #ifndef H5
// Only the server-protected login ticket survives an app restart. Scope it to
// this server and mirror the cookie's path without persisting the session.
const loginKey = 'lesdesk.mobile.remembered-login:' + apiBase
const loginPair = /^LexDesk\.RememberedLogin(?:C\d+)?=[\w.%~+/=-]+$/
const ticketLifetime = 30 * 24 * 60 * 60 * 1000

function loginCookie(): string {
  try {
    const ticket = uni.getStorageSync(loginKey)
    if (!ticket) return ''
    if (Number.isFinite(ticket.expires) && ticket.expires > Date.now() &&
        Array.isArray(ticket.pairs) && ticket.pairs.every((p: unknown) => typeof p === 'string' && loginPair.test(p))) {
      return ticket.pairs.join('; ')
    }
    uni.removeStorageSync(loginKey)
  } catch { /* Storage can be unavailable. Manual login still works. */ }
  return ''
}

function saveLogin(entries: string[]) {
  const pairs = new Map<string, string>()
  const now = Date.now()
  // Some WeChat runtimes expose just name=value. The server still enforces
  // the ticket's original deadline, even when the cookie attributes are absent.
  let expires = now + ticketLifetime
  for (const entry of entries) {
    const pair = entry.split(';')[0].trim()
    if (!loginPair.test(pair)) continue
    const maxAge = /;\s*max-age=(-?\d+)/i.exec(entry)?.[1]
    const until = /;\s*expires=([^;]+)/i.exec(entry)?.[1]
    if (maxAge) expires = Math.min(expires, now + Number(maxAge) * 1000)
    else if (until) expires = Math.min(expires, Date.parse(until))
    pairs.set(pair.slice(0, pair.indexOf('=')), pair)
  }
  if (!pairs.has('LexDesk.RememberedLogin') || !Number.isFinite(expires) || expires <= now) {
    clearLogin()
    return
  }
  try {
    uni.setStorageSync(loginKey, { pairs: [...pairs.values()], expires })
  } catch { clearLogin() }
}
// #endif

function clearLogin() {
  // #ifndef H5
  try { uni.removeStorageSync(loginKey) } catch { /* Server revocation still applies. */ }
  // #endif
}

// The browser manages HttpOnly cookies itself. Mini Program requests need an
// explicit cookie header, and this session is kept in memory only.
function headers(path = '') {
  const result: Record<string, string> = {}
  // #ifndef H5
  const pairs = [...cookies.values()]
  if (path === loginPath || path === loginPath + '/remembered' || path === loginPath + '/forget') {
    const ticket = loginCookie()
    if (ticket) pairs.push(ticket)
  }
  if (pairs.length) result.Cookie = pairs.join('; ')
  // #endif
  return result
}

// #ifndef H5
function captureCookies(values: string[] = [], responseHeaders: Record<string, unknown> = {}) {
  const fallback = Object.entries(responseHeaders ?? {}).find(([name]) => name.toLowerCase() === 'set-cookie')?.[1]
  // Some clients expose only name/value pairs in cookies and expiry in the
  // response header. A comma in an Expires date is not a cookie separator.
  const entries = [...(values ?? []), ...(Array.isArray(fallback) ? fallback : [fallback])]
    .flatMap(value => typeof value === 'string' ? value.split(/,(?=\s*[^,;=\s]+=)/) : [])
  for (const entry of entries) {
    const pair = entry.split(';')[0].trim()
    const equals = pair.indexOf('=')
    const name = pair.slice(0, equals)
    if (equals < 1 || !/^LexDesk\.(Session|Csrf)(C\d+)?$/.test(name)) continue
    if (pair.length === equals + 1 || /;\s*max-age=0\b/i.test(entry)) cookies.delete(name)
    else cookies.set(name, pair)
  }
  return entries
}
// #endif

export function clearSession() {
  cookies.clear()
}

function request<T>(path: string, method: 'GET' | 'POST' = 'GET', data?: object, token?: string) {
  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: apiBase + path,
      method,
      data,
      timeout: path.endsWith('/stamp') || path.endsWith('/opinions/preview') || path.endsWith('/approval/commands') ? 90000 : 20000,
      header: { ...headers(path), ...(token ? { 'X-CSRF-TOKEN': token } : {}) },
      success(response) {
        const ok = response.statusCode >= 200 && response.statusCode < 300
        // #ifndef H5
        const entries = captureCookies(response.cookies, response.header)
        if (ok && path === loginPath) {
          const options = data as { rememberPassword: boolean; useRememberedPassword: boolean }
          if (!options.useRememberedPassword) saveLogin(options.rememberPassword ? entries : [])
        }
        // #endif
        if (ok) resolve(response.data as T)
        else reject(new ApiError(response.statusCode, response.data && typeof response.data === 'object' ? response.data as ErrorBody : {}))
      },
      fail() { reject(new Error('无法连接服务，请确认网络后重试')) },
    })
  })
}

async function csrf() {
  return (await request<{ token: string }>('/api/auth/csrf')).token
}

async function post<T>(path: string, data: object) {
  return request<T>(path, 'POST', data, await csrf())
}

export const profile = () => request<Profile>('/api/auth/me')
export interface SigningSeal {id:string;name:string;revision:number;enabled:boolean}
export const signingSeals=(id:string)=>request<SigningSeal[]>('/api/oa/letters/seal-library?record='+encodeURIComponent(id))
export const signDocument=(id:string,seal:SigningSeal,position:{page:number;left:number;top:number;width:number})=>
  post<{key:string}>('/api/oa/letters/seals/'+encodeURIComponent(id)+'/stamp',{sealId:seal.id,revision:seal.revision,position})
export function signingImage(record:string,page:number,seal?:SigningSeal){
  const id=encodeURIComponent(record)
  const path=seal?'seal-library/'+encodeURIComponent(seal.id)+'/image?revision='+seal.revision+'&record='+id:'seals/'+id+'/preview?page='+page
  return new Promise<{url:string;pages:number}>((resolve,reject)=>uni.request({
    url:apiBase+'/api/oa/letters/'+path,method:'GET',responseType:'arraybuffer',header:headers(),timeout:90000,
    success(res){
      const entries=Object.entries(res.header||{})
      const header=(name:string)=>String(entries.find(([k])=>k.toLowerCase()===name)?.[1]||'')
      if(res.statusCode!==200||!res.data){reject(new Error('预览失败，请刷新并检查文书与印章权限'));return}
      const type=header('content-type').includes('jpeg')?'image/jpeg':'image/png'
      resolve({url:'data:'+type+';base64,'+uni.arrayBufferToBase64(res.data as ArrayBuffer),pages:Number(header('x-page-count'))||1})
    },fail(){reject(new Error('无法获取预览，请检查网络'))}
  }))
}
export const previewOpinion = (source:string,page:number,record?:string) =>
  post<OpinionPreview>('/api/oa/letters/opinions/preview',{source,page,record})
export async function changePassword(currentPassword:string,newPassword:string) {
  await post('/api/auth/password',{currentPassword,newPassword})
  clearLogin()
  clearSession()
}
export const reminderChannels = () => request<{wechatTemplate:string;app:boolean}>('/api/mobile/reminders')
export async function subscribeReminder(entryId:string, day:string, template:string) {
  // #ifdef MP-WEIXIN
  const accepted = await new Promise<boolean>((resolve, reject) => {
    uni.requestSubscribeMessage({
      tmplIds: [template],
      success: result => resolve(Reflect.get(result, template) === 'accept'),
      fail: reject,
    })
  })
  if (!accepted) throw new Error('未获得微信订阅许可')
  const login = await uni.login({provider:'weixin'})
  await post('/api/mobile/reminders',{entryId,day,channel:'wechat',credential:login.code})
  // #endif
  // #ifdef APP
  const client = await uni.getPushClientId()
  await post('/api/mobile/reminders',{entryId,day,channel:'app',credential:client.cid})
  // #endif
}
export const saveProfile = (displayName: string, phone: string, revision: number) =>
  post<void>('/api/auth/me', { displayName, phone, revision })
export const saveTheme = (accountId: string, mode: string) => post<void>('/api/auth/appearance', { accountId, mode })
export const workspace = () => request<Workspace>('/api/oa/workspace')
export const approvalProgress = (instance:string) =>
  request<ApprovalTrace>('/api/oa/approval/instances/'+encodeURIComponent(instance)+'/progress')
export const depositBalances = (fund:string) => request<{fundBalances:Record<string,{ held:number; paid:number; reserved:number; available:number }>}>(
  '/api/oa/finance/pages/deposits/list?pageSize=1&fund='+encodeURIComponent(fund))
export const getPuzzle = (username: string) => post<Puzzle>('/api/auth/puzzle', { username })
export const verifyPuzzle = (username: string, challengeId: string, x: number) =>
  post<{ puzzleTicket: string }>('/api/auth/puzzle/verify', { username, challengeId, x })

export async function rememberedLogin(): Promise<string> {
  // #ifndef H5
  const ticket = loginCookie()
  if (!ticket) return ''
  // #endif
  const saved = await request<{ username?: string | null }>(loginPath + '/remembered')
  // #ifndef H5
  if (ticket !== loginCookie()) return ''
  if (!saved.username) clearLogin()
  // #endif
  return saved.username ?? ''
}

export async function forgetLogin() {
  await post(loginPath + '/forget', {})
  clearLogin()
}

export async function login(username: string, password: string, puzzleTicket?: string,
  rememberPassword = false, useRememberedPassword = false) {
  try {
    await post(loginPath, {
      username, ...(useRememberedPassword ? {} : { password }), puzzleTicket, rememberPassword, useRememberedPassword,
    })
  } catch (cause) {
    if (cause instanceof ApiError && cause.detail.code === 'remembered_expired') clearLogin()
    throw cause
  }
}

export async function logout(allDevices=false) {
  await post(allDevices?'/api/auth/logout?allDevices=true':'/api/auth/logout', {})
  if (allDevices) clearLogin()
  clearSession()
}

export function command(module: string, requestId: string, command: Command) {
  return post<CommandProgress|undefined>('/api/oa/' + module + '/commands', { requestId, command })
}
export function commandProgress(module:string,id:string) {
  return request<CommandProgress>('/api/oa/'+module+'/commands/'+encodeURIComponent(id))
}

export interface PickedFile {
  path: string
  name: string
  size?: number
  // #ifdef H5
  browserFile?: File
  // #endif
}

export function pickFile(source: 'camera' | 'album' | 'file') {
  return new Promise<PickedFile | null>((resolve, reject) => {
    const fail = (error: { errMsg: string }) => {
      if (error.errMsg.includes('cancel')) resolve(null)
      else reject(new Error('无法选取文件，请确认权限后重试'))
    }
    if (source !== 'file') {
      uni.chooseImage({
        sourceType: [source],
        count: 1,
        success(result) {
          const file = Array.isArray(result.tempFiles) ? result.tempFiles[0] : result.tempFiles
          const path = Array.isArray(result.tempFilePaths) ? result.tempFilePaths[0] : result.tempFilePaths
          // #ifdef H5
          if (file instanceof File) { resolve({ path, name: file.name, size: file.size, browserFile: file }); return }
          // #endif
          const ext = path.match(/\.[a-z0-9]+$/i)?.[0]
          if (ext) resolve({ path, name: '照片' + ext, size: file?.size })
          else uni.getImageInfo({ src: path, success: info => resolve({ path, name: '照片' + (info.type ? '.' + info.type : ''), size: file?.size }),
            fail: () => resolve({ path, name: '照片', size: file?.size }) })
        },
        fail,
      })
      return
    }
    // #ifdef MP-WEIXIN
    uni.chooseMessageFile({
      count: 1,
      type: 'file',
      success(result) {
        const file = result.tempFiles[0]
        resolve({ path: file.path, name: file.name, size: file.size })
      },
      fail,
    })
    // #endif
    // #ifndef MP-WEIXIN
    uni.chooseFile({
      count: 1,
      success(result) {
        const file = Array.isArray(result.tempFiles) ? result.tempFiles[0] : result.tempFiles
        const paths = result.tempFilePaths
        const path = 'path' in file ? file.path : Array.isArray(paths) ? paths[0] : paths
        const name = 'name' in file && typeof file.name === 'string' ? file.name : path.split('/').pop() || '附件'
        resolve({ path, name, size: file.size,
          // #ifdef H5
          browserFile: file instanceof File ? file : undefined,
          // #endif
        })
      },
      fail,
    })
    // #endif
  })
}

export async function upload(file: PickedFile, progress: (percent: number) => void, uploadName?: string) {
  if (file.size && file.size > 512 * 1024 * 1024) throw new Error('附件大小不能超过 512 MB')
  const token = await csrf()
  // #ifdef H5
  let browserFile = file.browserFile
  if (uploadName) {
    const original = browserFile || await (await fetch(file.path)).blob()
    browserFile = new File([original], uploadName, { type: original.type })
  }
  // #endif
  return new Promise<string>((resolve, reject) => {
    const task = uni.uploadFile({
      url: apiBase + '/api/oa/attachments',
      filePath: file.path,
      name: 'file',
      // #ifdef H5
      file: browserFile,
      // #endif
      // WeChat can send a temporary path as the multipart filename.
      // #ifdef MP-WEIXIN
      formData: { originalName: uploadName || file.name },
      // #endif
      header: { ...headers(), 'X-CSRF-TOKEN': token },
      success(result) {
        let data: ErrorBody & { key?: string } = {}
        try { data = JSON.parse(result.data) } catch { /* Non-JSON error response. */ }
        if (result.statusCode >= 200 && result.statusCode < 300 && data.key) {
          if (uploadName && data.key.split('~')[0] !== uploadName) reject(new Error('服务器未保存材料名称，请确认上传服务版本后重试'))
          else resolve(data.key)
        }
        else reject(new ApiError(result.statusCode, data, '上传失败，请重试'))
      },
      fail() { reject(new Error('上传中断，请重试')) },
    })
    task.onProgressUpdate(result => progress(result.progress))
  })
}

export const loanFiles = (loan:string) => request<{attachmentId:string; fileName:string; documentTitle:string}[]>(
  '/api/oa/archives/loans/'+encodeURIComponent(loan)+'/files')

export async function openAttachment(key: string, loan?:string) {
  const separator = key.lastIndexOf('~')
  const name = key.slice(0, separator)
  const id = key.slice(separator + 1)
  if (separator < 1 || !/^[\da-f-]{36}$/i.test(id)) throw new Error('找不到该附件')
  const path = (loan ? '/api/oa/archives/loans/'+encodeURIComponent(loan)+'/files/' : '/api/oa/attachments/') + encodeURIComponent(id)
  // #ifdef H5
  if (import.meta.env.VITE_LESDESK_ANDROID === '1') {
    window.location.href = 'lesdesk://attachment/' + encodeURIComponent(id) + '?name=' + encodeURIComponent(name) + (loan ? '&loan='+encodeURIComponent(loan) : '')
    return
  }
  const mayPreview = /\.(png|jpe?g|gif|webp|bmp|pdf)$/i.test(name)
  const reader = mayPreview ? window.open('', '_blank') : null
  if (reader) reader.opener = null
  try {
    const response = await fetch(path, { credentials: 'same-origin' })
    if (!response.ok) throw new ApiError(response.status, {}, '无法打开附件，请检查下载权限')
    const file = await response.blob()
    // Render only safe preview formats. Other formats download via a blob URL.
    const preview = reader && /^(image\/(png|jpeg|gif|webp|bmp)|application\/pdf)$/.test(file.type)
    const url = URL.createObjectURL(preview ? file : new Blob([file], { type: 'application/octet-stream' }))
    if (reader && preview) reader.location.replace(url)
    else {
      // Closing a popup can cancel a pending download initiated by its document.
      reader?.close()
      const link = document.createElement('a')
      link.href = url
      link.download = name
      document.body.appendChild(link)
      try { link.click() } finally { link.remove() }
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  } catch (error) {
    reader?.close()
    throw error
  }
  // #endif
  // #ifndef H5
  const filePath = await new Promise<string>((resolve, reject) => {
    uni.downloadFile({
      url: apiBase + path,
      header: headers(),
      success(result) {
        if (result.statusCode === 200) resolve(result.tempFilePath)
        else reject(new ApiError(result.statusCode, {}, '无法打开附件，请检查下载权限'))
      },
      fail() { reject(new Error('下载失败，请重试')) },
    })
  })
  if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(name)) {
    uni.previewImage({ urls: [filePath] })
  } else {
    await new Promise<void>((resolve, reject) => {
      uni.openDocument({
        filePath,
        showMenu: false,
        fileType: name.split('.').pop()?.toLowerCase(),
        success() { resolve() },
        fail() { reject(new Error('此文件暂时无法预览，请在网页工作台打开')) },
      })
    })
  }
  // #endif
}
