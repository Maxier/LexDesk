export const opinionTitle = '合同审查意见书'
export const opinionRole = 'opinionReviewer'
export const opinionReviewer = '合同审查意见书审核人'
export const opinionFile = /\.(pdf|docx?)$/i

export interface OpinionPreview {
  image: string
  pageHash: string
  page: number
  pages: number
  sealId: string
  revision: number
  sealName: string
  width: number
  height: number
}
export interface OpinionPosition {
  source: string
  pageHash: string
  sealId: string
  revision: number
  page: number
  left: number
  top: number
  width: number
  height: number
}

export function readPosition(value: string, source: string): OpinionPosition | null {
  try {
    const pos: OpinionPosition = JSON.parse(value)
    if (pos.source !== source || !source || !Number.isInteger(pos.page) || pos.page < 1 || pos.page > 3000 ||
        !Number.isInteger(pos.revision) || pos.revision < 1 || pos.revision > 2147483647 ||
        typeof pos.pageHash !== 'string' || !/^[\da-f]{64}$/i.test(pos.pageHash) ||
        typeof pos.sealId !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(pos.sealId) ||
        ![pos.left,pos.top,pos.width,pos.height].every(Number.isFinite) ||
        pos.left < 0 || pos.top < 0 || pos.width <= 0 || pos.height <= 0 ||
        pos.left + pos.width > 1.0000001 || pos.top + pos.height > 1.0000001) return null
    const {pageHash,sealId,revision,page,left,top,width,height} = pos
    return {source,pageHash,sealId,revision,page,left,top,width,height}
  } catch { return null }
}

export function placeOpinion(source:string, p:OpinionPreview, x=0.75, y=0.8):OpinionPosition {
  const {sealId,revision,page,width,height,pageHash} = p
  return {source,sealId,revision,page,width,height,pageHash,
    left:Math.max(0,Math.min(1-width,x-width/2)),top:Math.max(0,Math.min(1-height,y-height/2))}
}

export function matchesPreview(pos:OpinionPosition | null, p:OpinionPreview):pos is OpinionPosition {
  return !!pos && pos.sealId===p.sealId && pos.revision===p.revision && pos.page===p.page &&
    pos.pageHash===p.pageHash && pos.width===p.width && pos.height===p.height
}

export function opinionPositionStyle(pos:OpinionPosition) {
  return {left:pos.left*100+'%',top:pos.top*100+'%',width:pos.width*100+'%',height:pos.height*100+'%'}
}
