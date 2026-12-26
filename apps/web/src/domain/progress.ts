export interface CommandProgress {
  status:'pending'|'failed'|'suspended'|'completed'
  requestId:string
  recordId?:string
  message?:string
}

export function progressText(p:CommandProgress) {
  return [p.message || '已受理，审批处理中，请勿重复提交',p.recordId || p.requestId].filter(Boolean).join(' · ')
}

// The POST has committed. Only query its status, even if the connection drops.
export async function followCommand(initial:CommandProgress, read:()=>Promise<CommandProgress>, active:()=>boolean) {
  let current=initial
  for(let n=0; n<12 && current.status==='pending';n++) {
    await new Promise(resolve=>setTimeout(resolve,n<3?1500:4000))
    if(!active()) return
    try { current=await read() } catch { continue }
  }
  return active()?current:undefined
}
