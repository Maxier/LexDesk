import { needsConflictCheck } from '../../web/src/domain/matterFlow'
import { followCommand, progressText } from '../../web/src/domain/progress'
import { historicalForm, timelineRecord } from '../../web/src/domain/caseTimeline'
import { editBase, editChanges } from '../../web/src/domain/editBase'
import { computed, reactive, ref, shallowRef } from 'vue'
import { list } from '../../web/src/domain/catalog'
import { intakeFiles } from '../../web/src/domain/intakeForm'
import type { Command } from '../../web/src/domain/workspace'
import * as api from './platform/api'
import {
  addAttachment, approvalActions, archiveRequired, attachmentKeys, businessLabel, canCorrect, correctionValues,
  detailFields, formSnapshot, get, issues, label, lookup, messageUnread, moduleFor, permission, removeAttachment,
  roleNames, rowNumber, sourceFor, sourceFields, submittedSource, type Row,
} from './business'

export type Screen = 'home' | 'search' | 'approval' | 'cases' | 'account' | 'messages' | 'detail' | 'correction' | 'office' | 'calendar' | 'hours' | 'settings' | 'theme' | 'security' | 'reminders' | 'caseTimeline'

function requestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
    const digit = Math.floor(Math.random() * 16)
    return (character === 'x' ? digit : (digit & 3) | 8).toString(16)
  })
}

export function useWorkspace() {
  const me = shallowRef<api.Profile | null>(null)
  const workspace = shallowRef<api.Workspace | null>(null)
  const store = computed(() => workspace.value?.store)
  const person = computed(() => store.value && me.value ? get(store.value, me.value.id) : undefined)
  const organization = computed(() => workspace.value?.firmName)
  const roles = computed(() => store.value && person.value ? roleNames(store.value, person.value) : [])
  const department = computed(() => {
    const id = person.value?.data.department || person.value?.data.dep
    return store.value && id ? label(store.value, id) : ''
  })
  const screen = ref<Screen>('home')
  const approvalPage = ref('pending')
  const query = ref('')
  const category = ref('')
  const unreadOnly = ref(false)
  const limit = ref(24)
  const selectedId = ref('')
  const selectedPage = ref('')
  const showRecords = ref(false)
  const selectedMessage = shallowRef<Row | null>(null)
  const loading = ref(false)
  const processing = ref(false)
  const startup = ref(true)
  const error = ref('')
  const loginError = ref('')
  const loginStatus = ref('')
  const username = ref('')
  const password = ref('')
  const passwordMode = ref<'manual' | 'save' | 'saved'>('manual')
  const rememberPassword = computed(() => passwordMode.value !== 'manual')
  const savedUsername = ref('')
  const usingSaved = computed(() => passwordMode.value === 'saved' && !!savedUsername.value &&
    username.value.trim() === savedUsername.value && !password.value)
  const puzzle = shallowRef<api.Puzzle | null>(null)
  const puzzleX = ref(0)
  const note = ref('')
  const decision = ref('')
  const archiveTicks = ref<string[]>([])
  const action = ref('')
  const origin = ref<Screen>('home')
  const edit = reactive<Record<string, string>>({})
  const extension = reactive<Record<string, unknown>>({})
  const uploadState = ref<{ field: string; file: api.PickedFile; percent: number; failed: boolean } | null>(null)
  let pending: { payload: string; id: string } | undefined

  const nodeKey = ref('')
  const selected = computed(() => {
    if (selectedPage.value === 'messages') {
      return messages.value.find(message => message.id === selectedId.value) || selectedMessage.value
    }
    const row = store.value ? get(store.value, selectedId.value) : undefined
    return row && selectedPage.value==='caseTimeline' ? timelineRecord(row,nodeKey.value) : row
  })
  const source = computed(() => selected.value && store.value ? sourceFor(store.value, selected.value) : undefined)
  const detailSource = computed(() => {
    if (!selected.value) return
    if (selectedPage.value==='caseTimeline' && selected.value.data.historical==='1') return historicalForm(selected.value)
    return source.value && submittedSource(selected.value, source.value)
  })
  const form = computed(() => formSnapshot(screen.value === 'correction' ? source.value : detailSource.value))
  const currentFields = computed(() => source.value ? sourceFields(source.value) : [])
  const actions = computed(() => origin.value!=='caseTimeline' && store.value && person.value && selected.value
    ? approvalActions(store.value, person.value, selected.value) : [])
  const correctable = computed(() => origin.value!=='caseTimeline' && store.value && person.value && source.value
    ? canCorrect(store.value, person.value, source.value, selected.value) : false)
  const settlement=reactive<Record<string,string>>({})
  const conflictReview = computed(() => action.value === '通过' && source.value && needsConflictCheck(source.value) && store.value
    ? issues(store.value, source.value).length > 0 : false)
  const archiveItems = computed(() => action.value === '通过' && source.value?.kind === 'archives' && !source.value.data.archiveSettlement && store.value
    ? archiveRequired(store.value, source.value.caseId, source.value) : [])
  const fields = computed(() => {
    if (!store.value || !detailSource.value || selectedPage.value === 'messages') return []
    return detailFields(store.value, detailSource.value)
  })
  const attachments = computed(() => store.value && detailSource.value
    ? attachmentKeys(store.value, detailSource.value, selectedPage.value === 'cases') : [])
  const attachmentLabels = computed(() => {
    const labels: Record<string,string> = {}
    if (detailSource.value?.kind === 'intake') {
      const files = intakeFiles(detailSource.value.data)
      for (const key of list(files.contractFiles)) labels[key] = '合同'
      for (const key of list(files.otherFiles)) labels[key] = '其他附件'
    }
    return labels
  })
  const correctionNote = computed(() => [...(selected.value?.history || [])].reverse().find(entry => entry.action === '退补')?.note)
  const related = computed(() => {
    if (!store.value || !selected.value) return undefined
    const id = selected.value.data.source || selected.value.caseId
    return id ? get(store.value, id) : undefined
  })
  const caseApprovals = computed(() => {
    if (!store.value || !selected.value || selectedPage.value !== 'cases') return []
    const id = selected.value.id
    return store.value.rows.filter(row => row.kind === 'tasks' &&
      (row.caseId === id || row.data.source === id || get(store.value!, row.data.source)?.caseId === id))
  })

  function rows(page: string) {
    return store.value && person.value ? lookup(store.value, person.value, page) : []
  }

  const todo = computed(() => rows('pending'))
  const initiated = computed(() => rows('initiated'))
  const cases = computed(() => rows('cases'))
  const messages = computed(() => rows('messages'))
  const corrections = computed(() => initiated.value.filter(row => row.status === '待补正'))
  const unread = computed(() => messages.value.filter(row => isUnread(row)).length)
  const available = computed(() => {
    if (!store.value || !person.value) return new Set<string>()
    return new Set(['messages', 'cases', 'pending', 'initiated', 'handled'].filter(key => permission(store.value!, person.value!, key)))
  })
  const baseList = computed(() => {
    if (screen.value === 'messages') return messages.value
    if (screen.value === 'cases') return cases.value
    return rows(approvalPage.value)
  })
  const filters = computed(() => [...new Set(baseList.value.map(row => screen.value === 'cases' ? row.status : rowType(row)).filter(Boolean))])
  const results = computed(() => {
    const keyword = query.value.trim().toLowerCase()
    return baseList.value.filter(row => {
      const detail = store.value && sourceFor(store.value, row)
      const haystack = [row.title, row.id, rowNumber(row, detail || undefined), detail?.data.caseNo, detail?.data.client, detail?.data.opponent, detail?.data.subject, rowType(row)].join(' ').toLowerCase()
      return (!keyword || haystack.includes(keyword)) &&
        (!category.value || (screen.value === 'cases' ? row.status : rowType(row)) === category.value) &&
        (screen.value !== 'messages' || !unreadOnly.value || isUnread(row))
    })
  })

  function rowType(row: Row) {
    return businessLabel(row, store.value ? sourceFor(store.value, row) : undefined)
  }

  function isUnread(row: Row) {
    return !!person.value && messageUnread(row, person.value)
  }

  function resetLists() {
    query.value = ''
    category.value = ''
    unreadOnly.value = false
    limit.value = 24
  }

  function go(next: Screen, preserveList=false) {
    screen.value = next
    action.value = ''
    error.value = ''
    if (!preserveList && next !== 'detail' && next !== 'correction') resetLists()
  }

  function filterApprovals(page: string) {
    approvalPage.value = page
    resetLists()
  }

  // Keep the review draft while inspecting related records, without sharing notes between tasks.
  const detailStack: { id:string; page:string; message:Row|null; note:string; records:boolean }[] = []
  function openRow(row: Row, page: string, replace = false) {
    if (screen.value === 'detail') {
      if (!replace) detailStack.push({ id:selectedId.value, page:selectedPage.value, message:selectedMessage.value, note:note.value, records:showRecords.value })
    } else {
      detailStack.length = 0
      origin.value = screen.value
    }
    note.value = ''
    selectedId.value = row.id
    showRecords.value = false
    selectedPage.value = page
    selectedMessage.value = page === 'messages' ? row : null
    go('detail')
  }

  function back() {
    if (screen.value === 'correction') go('detail')
    else if (screen.value === 'detail') {
      const previous = detailStack.pop()
      if (!previous) {
        note.value = ''
        go(origin.value,true)
        return
      }
      selectedId.value = previous.id
      selectedPage.value = previous.page
      showRecords.value = previous.records
      selectedMessage.value = previous.message
      note.value = previous.note
      go('detail')
    }
    else go('home')
  }

  async function restoreLogin() {
    // A remembered login still requires the user to tap Login.
    startup.value = true
    savedUsername.value = ''
    passwordMode.value = 'manual'
    password.value = ''
    resetPuzzle()
    try {
      const saved = await api.rememberedLogin()
      if (saved) {
        username.value = savedUsername.value = saved
        passwordMode.value = 'saved'
      }
    } catch {
      // Lookup is optional. Keep manual login available if it fails.
    } finally { startup.value = false }
  }

  function updateUsername(value: string) {
    if (username.value.trim() !== value.trim()) {
      if (passwordMode.value === 'saved') passwordMode.value = 'manual'
      resetPuzzle()
      loginError.value = ''
    }
    username.value = value
  }

  function updatePassword(value: string) {
    if (passwordMode.value === 'saved') passwordMode.value = 'save'
    password.value = value
    loginError.value = ''
  }

  async function toggleRemember() {
    if (processing.value) return
    loginError.value = ''
    if (!rememberPassword.value) {
      passwordMode.value = 'save'
      return
    }
    if (savedUsername.value) {
      processing.value = true
      try {
        await api.forgetLogin()
        savedUsername.value = ''
      } catch {
        loginError.value = '清除已记住的密码失败，请重试。'
        return
      } finally { processing.value = false }
    }
    passwordMode.value = 'manual'
  }

  function endSession() {
    api.clearSession()
    me.value = null
    workspace.value = null
    pending = undefined
    selectedId.value = ''
    selectedMessage.value = null
    showRecords.value = false
    detailStack.length = 0
    note.value = ''
    uploadState.value = null
    go('home')
    username.value = ''
    return restoreLogin()
  }

  async function refresh() {
    workspace.value = await api.workspace()
  }

  // Do not replace a newer manual refresh, an open editor or a different login.
  async function syncFromPush(allowed: () => boolean) {
    const previous = workspace.value
    const actor = me.value?.id
    if (!actor || !previous) return
    try {
      const next = await api.workspace()
      if (allowed() && me.value?.id === actor && workspace.value === previous)
        workspace.value = next
    } catch (cause) {
      if (me.value?.id !== actor) return
      if (cause instanceof api.ApiError && cause.status === 401) showError(cause)
      else throw cause
    }
  }

  async function reload() {
    if (!me.value || loading.value || processing.value) return
    loading.value = true
    error.value = ''
    try {
      const updated = await api.profile()
      if (updated.id !== me.value.id) { endSession(); return }
      me.value = updated
      await refresh()
    } catch (cause) { showError(cause) } finally { loading.value = false }
  }

  async function start() {
    startup.value = true
    try {
      const profile = await api.profile()
      await refresh()
      me.value = profile
    } catch (cause) {
      if (cause instanceof api.ApiError && cause.status === 401) await restoreLogin()
      else loginError.value = (cause as Error).message
    } finally { startup.value = false }
  }

  async function newPuzzle() {
    loginStatus.value = '正在加载拼图…'
    puzzle.value = await api.getPuzzle(username.value.trim())
    puzzleX.value = 0
  }

  function resetPuzzle() {
    puzzle.value = null
    puzzleX.value = 0
  }

  async function reloadPuzzle() {
    if (processing.value) return
    loginError.value = ''
    processing.value = true
    try { await newPuzzle() } catch (cause) { loginError.value = (cause as Error).message }
    finally { loginStatus.value = ''; processing.value = false }
  }

  async function signIn() {
    if (processing.value) return
    loginError.value = ''
    const name = username.value.trim()
    if (!name || (!password.value && !usingSaved.value)) {
      loginError.value = '请输入账号和密码'
      return
    }
    if (puzzle.value && puzzleX.value <= 0) {
      loginError.value = '请先拖动滑块对齐拼图'
      return
    }
    processing.value = true
    try {
      let ticket: string | undefined
      if (puzzle.value) {
        loginStatus.value = '正在验证拼图…'
        ticket = (await api.verifyPuzzle(name, puzzle.value.challengeId, puzzleX.value)).puzzleTicket
        if (!ticket) throw new Error('验证未完成，请重新登录')
      }
      loginStatus.value = ticket ? '验证通过，正在登录…' : '正在登录…'
      await api.login(name, password.value, ticket, rememberPassword.value, usingSaved.value)
      password.value = ''
      resetPuzzle()
      const profile = await api.profile()
      await refresh()
      me.value = profile
    } catch (cause) {
      const expired = cause instanceof api.ApiError && cause.detail.code === 'remembered_expired'
      if (expired) {
        savedUsername.value = ''
        passwordMode.value = 'manual'
        loginError.value = '登录凭据已失效，请重新输入密码。'
        resetPuzzle()
      }
      if (cause instanceof api.ApiError && (cause.detail.code?.startsWith('puzzle_') || cause.detail.puzzleRequired)) {
        if (!expired) loginError.value = cause.status === 401 ? '账号或密码错误，请检查后重新拼图'
          : cause.detail.code === 'puzzle_invalid' ? '拼图未对齐或已过期，请重新拖动' : ''
        try { await newPuzzle() } catch (failure) {
          resetPuzzle()
          loginError.value = (failure as Error).message
        }
      } else if (!expired) {
        if (puzzle.value) resetPuzzle()
        loginError.value = cause instanceof api.ApiError && cause.status === 401
          ? '账号或密码错误' : cause instanceof api.ApiError && cause.status === 429
            ? '操作过于频繁，请稍后再试' : (cause as Error).message
      }
    } finally { loginStatus.value = ''; processing.value = false }
  }

  async function signOut(allDevices=false) {
    if (processing.value) return
    processing.value = true
    try {
      await api.logout(allDevices)
      await endSession()
      loginError.value = ''
    } catch (cause) { showError(cause) } finally { processing.value = false }
  }

  function showError(cause: unknown) {
    if (cause instanceof api.ApiError && cause.status === 401) {
      endSession()
      loginError.value = cause.message
    } else error.value = (cause as Error).message || '操作未完成，请重试'
  }

  async function write(module: string, command: Command, onRejected?: (message: string) => void) {
    if (processing.value || !workspace.value) return false
    error.value = ''
    processing.value = true
    const payload = JSON.stringify({ module, command })
    if (pending?.payload !== payload) {
      pending = { payload, id: requestId() }
    }
    try {
      const id=pending.id, user=me.value?.id
      const result=await api.command(module,id,command)
      pending = undefined
      if(result?.status) {
        uni.showToast({title:progressText(result),icon:'none',duration:4500})
        void followCommand(result,()=>api.commandProgress(module,id),()=>!!user && me.value?.id===user).then(async progress=>{
          if(!progress)return
          if(progress.status!=='completed') error.value=progressText(progress)
          if(!processing.value) await refresh().catch(()=>{})
        })
      }
      try { await refresh() }
      catch (cause) {
        if (cause instanceof api.ApiError && cause.status === 401) showError(cause)
        else error.value = '操作已提交。请下拉刷新查看最新状态。'
      }
      return true
    } catch (cause) {
      if (cause instanceof api.ApiError) {
        if(cause.status===409 && cause.message.includes('审批请求已入队')) {
          error.value=cause.message
          await refresh().catch(()=>{})
          return true
        }
        if(cause.status<500 && cause.status!==408) pending = undefined
        if (cause.status === 409) {
          try { await refresh() } catch (failure) { showError(failure) }
        }
      }
      if (onRejected && cause instanceof api.ApiError && cause.status !== 401) onRejected(cause.message)
      else showError(cause)
      return false
    } finally { processing.value = false }
  }

  function pickAction(value: string) {
    for(const key of Object.keys(settlement))delete settlement[key]
    action.value = value
    decision.value = ''
    archiveTicks.value = []
    error.value = ''
  }

  async function submitAction() {
    if (!selected.value || !actions.value.includes(action.value)) return
    if ((action.value !== '通过' || conflictReview.value) && !note.value.trim()) {
      error.value = '请填写具体办理意见'
      return
    }
    if ((conflictReview.value && !decision.value) || archiveItems.value.some(item => !archiveTicks.value.includes(item))) {
      error.value = '请完成复核后再提交'
      return
    }
    const values = { ...settlement, note: note.value.trim(), disposition: decision.value, check: archiveTicks.value.join('、') }
    if (await write('approval', { type: 'action', id: selected.value.id, action: action.value, values })) {
      action.value = ''
      note.value = ''
      return true
    }
  }

  let openedCorrection:Row|undefined
  function beginCorrection() {
    if (!source.value || !correctable.value) return
    openedCorrection=JSON.parse(JSON.stringify(source.value))
    for (const key of Object.keys(edit)) delete edit[key]
    for (const key of Object.keys(extension)) delete extension[key]
    for (const field of currentFields.value) edit[field.key] = source.value.data[field.key] || ''
    Object.assign(extension, formSnapshot(source.value)?.answers || {})
    edit.$title = source.value.title
    uploadState.value = null
    go('correction')
  }

  async function resubmit() {
    const record = source.value
    if (!record || !correctable.value || uploadState.value || openedCorrection?.id!==record.id) return
    const answers = form.value ? { releaseId: form.value.definition.releaseId, answers: { ...extension } } : undefined
    let result = false
    if (record.kind === 'applications' && answers) {
      result = await write('approval', {
        type: 'launch', kind: answers.releaseId, id: selectedId.value, form: answers,
        values: { $title: edit.$title, $team: record.team },
      })
    } else {
      const module = moduleFor(record.kind)
      if (!module) return
      const { $title, ...values } = edit
      const original=editBase(openedCorrection)
      result = await write(module, {
        type: 'save', kind: record.kind, id: record.id, original,
        values: editChanges(record.kind,correctionValues({ ...openedCorrection, title: $title }, values),original), form: answers, send: true,
      })
    }
    if (result) {
      screen.value = 'detail'
      uni.showToast({ title: '已重新提交', icon: 'success' })
    }
  }

  async function readMessage(row?: Row) {
    if (!row || isUnread(row)) await write('work', { type: 'read', id: row?.id })
  }

  async function preview(key: string) {
    error.value = ''
    try { await api.openAttachment(key) } catch (cause) { showError(cause) }
  }

  async function transfer() {
    if (!uploadState.value || processing.value) return
    const state = uploadState.value
    state.failed = false
    processing.value = true
    error.value = ''
    try {
      const key = await api.upload(state.file, percent => { if (uploadState.value) uploadState.value.percent = percent })
      edit[state.field] = addAttachment(edit[state.field], key)
      uploadState.value = null
    } catch (cause) {
      state.failed = true
      showError(cause)
    } finally { processing.value = false }
  }

  async function attach(field: string, from: 'camera' | 'album' | 'file') {
    if (processing.value || uploadState.value) return
    try {
      const file = await api.pickFile(from)
      if (!file) return
      uploadState.value = { field, file, percent: 0, failed: false }
      await transfer()
    } catch (cause) { showError(cause) }
  }

  function unattach(field: string, key: string) {
    edit[field] = removeAttachment(edit[field], key)
  }

  return {
    me, store, person, write, showError, organization, department, roles, screen, detailOrigin:origin, approvalPage, query, category, unreadOnly, limit, syncFromPush,
    selected, selectedPage, showRecords, nodeKey, source, form, currentFields, actions, correctable, correctionNote, settlement, conflictReview, archiveItems,
    fields, attachments, attachmentLabels, related, caseApprovals, todo, initiated, cases, messages, corrections, unread,
    available, baseList, filters, results, loading, startup, processing, error, loginError, loginStatus, username, password, puzzle,
    rememberPassword, usingSaved, toggleRemember, updateUsername, updatePassword,
    puzzleX, note, decision, archiveTicks, action, edit, extension, uploadState,
    rowType, isUnread, go, filterApprovals, openRow, back, reload, start, reloadPuzzle, signIn,
    signOut, endSession, pickAction, submitAction, beginCorrection, resubmit, readMessage, preview, transfer, attach,
    unattach, list,
  }
}
