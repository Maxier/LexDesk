import type {Data} from '../../web/src/domain/catalog'
import type {Answers} from '../../web/src/domain/applicationForm'

export interface LocalDraft {id:string;values:Data;extras:Answers;time:string}

export function localDrafts(stored:unknown):LocalDraft[] {
  if (Array.isArray(stored)) return stored.filter(item=>item?.id && item.values)
  const old=stored as Partial<LocalDraft>|null
  return old?.values ? [{id:'previous',values:old.values,extras:old.extras||{},time:old.time||''}] : []
}

export function withoutDraft(records:LocalDraft[],id:string) {
  return records.filter(item=>item.id!==id)
}

export function upsertDraft(records:LocalDraft[],draft:LocalDraft) {
  return [draft,...withoutDraft(records,draft.id)]
}
