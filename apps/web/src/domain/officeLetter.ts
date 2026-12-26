import type { Data, Row, Store } from './catalog'

export const civilLetter = '民事一般格式'
export const criminalLetter = '刑事一般格式'
export const aidLetter = '法律帮助固定格式'
export const letterFormats = [civilLetter, criminalLetter, aidLetter]
const civilFields = ['plaintiff','defendingParty','representedParty']
const additionalLawyer = ['secondLawyer','secondPhone']
const templateFields = ['letterFormat','cause','suspect','principal','letterLawyer','lawyerPhone',...civilFields,...additionalLawyer]

export function formatsForLetter(type: string, caseType?: string) {
  if (!['案件公函','代理公函','所函'].includes(type)) return []
  if (caseType === '民事') return [civilLetter]
  if (caseType === '刑事') return [criminalLetter, aidLetter]
  return caseType ? [] : letterFormats
}

export function letterFieldShown(key:string, format:string, upload:boolean, available:boolean) {
  if (key === 'materials') return upload
  if (!templateFields.includes(key)) return true
  if (upload || !available) return false
  if (key === 'letterFormat') return true
  if (!format) return false
  if (civilFields.includes(key)) return format === civilLetter
  if (key === 'suspect') return format !== civilLetter
  if (key === 'principal') return format === criminalLetter
  if (additionalLawyer.includes(key)) return format !== aidLetter
  return true
}

export function requiredLetterField(key:string) {
  return templateFields.includes(key) && !additionalLawyer.includes(key)
}

// The applicant confirms which side is represented. The case itself only records client/opponent.
export function letterDefaults(s:Store, c:Row | undefined):Data {
  const d = c?.data || {}
  const lawyer = s.rows.find(r=>r.kind==='people' && r.id===d.lawyer)
  return {
    party:d.client || '', cause:(d.subject || '').replace(/[\r\n\t]+/g,' '), principal:d.client || '', suspect:d.defendant || '',
    letterLawyer:lawyer?.title || '', lawyerPhone:lawyer?.data.phone || '',
    secondLawyer:'', secondPhone:'', representedParty:'', plaintiff:'', defendingParty:'',
  }
}

export function defaultLetterRecipient(s: Store, values: Data, format = values.letterFormat) {
  if (values.documentMode==='上传原件' || format!==aidLetter || values.recipient?.trim()) return
  if (formatsForLetter(values.type).includes(format)) return s.firmProfile?.aidCourt || undefined
}

// Track the value inserted by this editor separately from the submitted document.
// A different letter may legitimately be addressed to the very same court.
export function letterRecipientState(s:Store, values:Data) {
  const court = s.firmProfile?.aidCourt
  return { automatic: values.documentMode!=='上传原件' && values.letterFormat===aidLetter &&
    formatsForLetter(values.type).includes(aidLetter) && values.recipient===court ? court || '' : '' }
}

export function letterChange(s:Store, values:Data, key:string, recipient={automatic:''}):Data {
  const c=s.rows.find(x=>x.kind==='intake' && x.id===values.caseId)
  const formats=formatsForLetter(values.type,c?.data.type)
  const patch:Data = key==='caseId' ? letterDefaults(s,c) : {}
  if (['caseId','type','documentMode'].includes(key)) {
    patch.letterFormat = key!=='caseId' && formats.includes(values.letterFormat) ? values.letterFormat
      : c ? formats[0] || '' : ''
  }
  const format=patch.letterFormat ?? values.letterFormat
  if (['caseId','type','documentMode','letterFormat'].includes(key)) {
    if (values.recipient!==recipient.automatic) recipient.automatic=''
    const court = defaultLetterRecipient(s, values, format)
    if (court) {
      patch.recipient=court
      recipient.automatic=court
    } else if (recipient.automatic && (format!==aidLetter || values.documentMode==='上传原件')) {
      patch.recipient=''
      recipient.automatic=''
    }
  }
  if (key==='representedParty' && c && ['原告','被告'].includes(values.representedParty)) {
    const plaintiff=values.representedParty==='原告'
    patch.plaintiff=(plaintiff ? c.data.client : c.data.opponent) || ''
    patch.defendingParty=(plaintiff ? c.data.opponent : c.data.client) || ''
  }
  return patch
}

export function prepareLetter(s:Store, c:Row | undefined, d:Data) {
  const formats=formatsForLetter(d.type,c?.data.type)
  // Older clients omitted the source. Preserve their original attachment if supplied.
  d.documentMode ||= d.materials?.trim() ? '上传原件' : '模板生成'
  const upload=d.documentMode==='上传原件'
  if (formats.length && !upload) {
    const defaults=letterDefaults(s,c)
    d.documentMode='模板生成'
    d.letterFormat ||= c ? formats[0] : ''
    for (const key of ['letterLawyer','lawyerPhone','cause','party','suspect','principal'])
      d[key] ??= defaults[key]
    const court = defaultLetterRecipient(s,d)
    if (court) d.recipient=court
    d.materials=''
  }
  for (const key of templateFields)
    if (!letterFieldShown(key,d.letterFormat,upload,formats.length>0)) delete d[key]
  delete d.letterBody
}

export function confirmLetter(d:Data, caseType?:string) {
  const formats=formatsForLetter(d.type,caseType)
  if (d.documentMode==='上传原件' || !formats.length) return
  if (!formats.includes(d.letterFormat)) throw Error('请选择与案件类型相符的公函格式')
  const text = (key:string,label:string,optional=false) => {
    const value=(d[key] || '').trim()
    if (!value && !optional) throw Error('请填写'+label)
    if (value.length>200 || /[\u0000-\u001f]/.test(value)) throw Error(label+'须为 200 字以内的单行文字')
    return value
  }
  const recipient=text('recipient','收件单位').replace(/[：:]+$/,'').trim()
  if (!recipient) throw Error('请填写收件单位')
  d.recipient=recipient
  // The template appends 律师 after the name list. Keep the original display names in the form.
  const lawyerName=(key:string,label:string,optional=false) => {
    const value=text(key,label,optional)
    const name=value.replace(/律师$/, '').trim()
    if (value && !name) throw Error('请填写'+label+'姓名')
    return name
  }
  const lawyer=lawyerName('letterLawyer','承办律师')
  d.lawyerPhone=text('lawyerPhone','律师电话')
  const second=lawyerName('secondLawyer','第二位律师',true)
  const phone2=text('secondPhone','第二位律师电话',true)
  if (!!second!==!!phone2) throw Error('请同时填写第二位律师姓名和电话')
  if (second===lawyer) throw Error('两位律师不能重复')
  const lawyers=second ? lawyer+'、'+second : lawyer
  const cause=text('cause','案由').replace(/一案[。]?$/,'')
  if (!cause) throw Error('请填写案由')
  if (d.letterFormat===civilLetter) {
    const side=text('representedParty','代理哪一方')
    if (!['原告','被告'].includes(side)) throw Error('请选择代理原告或被告')
    const plaintiff=text('plaintiff','原告'), defendant=text('defendingParty','被告')
    d.letterBody='贵院受理的'+plaintiff+'诉'+defendant+cause+'一案，现'+side+text('party','函件当事人')+'委托本所'+lawyers+'律师担任其诉讼代理人。'
  } else {
    const court=recipient.includes('法院')
    const police=/公安|分局|派出所/.test(recipient)
    if (d.letterFormat===aidLetter && !court) throw Error('法律帮助固定格式的收件单位须为法院')
    if (!court && !police && !recipient.includes('检察院')) throw Error('请填写公安机关、检察院或法院全称')
    const suspect=text('suspect','犯罪嫌疑人／被告人')
    const crime=cause.replace(/^涉嫌/,'').replace(/罪$/,'').trim()
    if (!crime) throw Error('请填写涉嫌罪名')
    const lead=(police?'贵局':'贵院')+'受理的'+(court?'被告人':'犯罪嫌疑人')+suspect+'涉嫌'+crime+'罪一案，'
    if (d.letterFormat===aidLetter)
      d.letterBody=lead+'依据贵院提供法律帮助的通知，现指派本所'+lawyer+'律师担任其辩护人。'
    else {
      const principal=text('principal','委托人')
      d.letterBody=lead+'现'+(principal===suspect?'其本人':'其家属'+principal)+'委托本所'+lawyers+'律师作为其辩护人。'
    }
  }
}
